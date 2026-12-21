import fs from 'fs';
import path from 'path';
import type { BavPlugin, PluginContext } from '../types';

/**
 * Configuration options for the Vite asset query imports plugin (`?url` and `?inline`).
 */
export interface ViteAssetsPluginOptions {
  /**
   * Optional transformer applied to `?url` asset contents before emitting.
   * Return modified Buffer/Uint8Array/string, or null/undefined to keep original bytes.
   */
  transformUrl?: (
    contents: Buffer,
    filePath: string,
    ctx: PluginContext
  ) => Promise<Buffer | Uint8Array | string | null | undefined> | Buffer | Uint8Array | string | null | undefined;
  /**
   * Optional transformer applied to `?inline` asset text contents before exporting as a JS string.
   * Return modified string, or null/undefined to keep original text.
   */
  transformInline?: (
    contents: string,
    filePath: string,
    ctx: PluginContext
  ) => Promise<string | null | undefined> | string | null | undefined;
  /**
   * Whether to run the project's CSS transform pipeline on `.css?inline` imports.
   * @default true
   */
  transformInlineCss?: boolean;
}

/**
 * Supports Vite-style `?url` and `?inline` asset import queries in Bun builds.
 *
 * - `import assetUrl from './file.json?url'` emits the file and exports its URL string.
 * - `import rawCss from './styles.css?inline'` runs the configured CSS transforms (e.g. Tailwind)
 *   and exports the result as a default string.
 *
 * @param options Optional callbacks for transforming `?url` or `?inline` asset contents.
 * @returns Bun-as-Vite plugin instance.
 */
export function viteAssetsPlugin(options: ViteAssetsPluginOptions = {}): BavPlugin {
  const transformInlineCss = options.transformInlineCss ?? true;

  return {
    name: 'bav:vite-assets',

    configBun(ctx: PluginContext) {
      ctx.config.bunPlugins.push({
        name: 'bav:vite-asset-queries',
        setup(build) {
          build.onResolve({ filter: /\?url$/ }, (args) => {
            const cleanSpecifier = args.path.replace(/\?url$/, '');
            const baseDir = args.importer ? path.dirname(args.importer) : ctx.root;
            const resolved = path.resolve(baseDir, cleanSpecifier);
            if (fs.existsSync(resolved)) {
              return { path: resolved, namespace: 'bav-url-asset' };
            }
            return undefined;
          });

          build.onLoad({ filter: /.*/, namespace: 'bav-url-asset' }, async (args) => {
            let contents: any = await Bun.file(args.path).bytes();
            if (typeof options.transformUrl === 'function') {
              const transformed = await options.transformUrl(Buffer.from(contents), args.path, ctx);
              if (transformed !== null && transformed !== undefined) {
                contents = typeof transformed === 'string' ? Buffer.from(transformed, 'utf8') : transformed;
              }
            }
            return { contents, loader: 'file' };
          });

          build.onResolve({ filter: /\?inline$/ }, (args) => {
            const cleanSpecifier = args.path.replace(/\?inline$/, '');
            const baseDir = args.importer ? path.dirname(args.importer) : ctx.root;
            const resolved = path.resolve(baseDir, cleanSpecifier);
            if (fs.existsSync(resolved)) {
              return { path: resolved, namespace: 'bav-inline-asset' };
            }
            return undefined;
          });

          build.onLoad({ filter: /.*/, namespace: 'bav-inline-asset' }, async (args) => {
            let text = await Bun.file(args.path).text();
            if (transformInlineCss && args.path.endsWith('.css')) {
              if (typeof ctx.config.cssTransform === 'function') {
                const transformed = await ctx.config.cssTransform(text, args.path);
                if (typeof transformed === 'string') text = transformed;
              } else if (ctx.config.cssTransformChain.length > 0) {
                for (const fn of ctx.config.cssTransformChain) {
                  const transformed = await fn(text, args.path, ctx.root);
                  if (typeof transformed === 'string') text = transformed;
                }
              }
            }
            if (typeof options.transformInline === 'function') {
              const transformed = await options.transformInline(text, args.path, ctx);
              if (typeof transformed === 'string') text = transformed;
            }
            return {
              contents: `export default ${JSON.stringify(text)};`,
              loader: 'js',
            };
          });
        },
      });
    },
  };
}

export default viteAssetsPlugin;
