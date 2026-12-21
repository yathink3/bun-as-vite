import { resolve } from 'path';
import { logBox } from '../utils/logger';
import type { BavPlugin, BuildCompleteContext } from '../types';

/**
 * Configuration options for the publicCssManage plugin.
 */
export interface PublicCssManageOptions {
  /**
   * List of folder names inside the public directory containing CSS assets to manage and optimize.
   * @default ['css']
   */
  folders?: string[];
  /**
   * Whether to minify public CSS assets during production builds.
   * @default true
   */
  minifyInProduction?: boolean;
  /**
   * Target HTML file name relative to output directory for public CSS optimization.
   * @default 'index.html'
   */
  targetHtml?: string;
}

const keepCssUrlsExternalPlugin = {
  name: 'bav:public-css-keep-external',
  setup(build: any) {
    build.onResolve({ filter: /.*/ }, (args: any) => {
      if (args.kind === 'url-token' || (!args.path.endsWith('.css') && args.kind !== 'entry-point')) {
        return { path: args.path, external: true };
      }
    });
  },
};

/**
 * Public CSS management plugin for Bun-as-Vite.
 * Rewrites `public/<folder>/...` references and minifies unminified public CSS
 * files referenced from the built HTML during production builds using `Bun.build`.
 *
 * @param options Plugin configuration options object or an array of public folder names.
 * @returns Bun-as-Vite public CSS management plugin.
 *
 * @example
 * ```ts
 * import { defineConfig } from 'bun-as-vite';
 * import { publicCssManagePlugin } from 'bun-as-vite/public-css-manage';
 *
 * export default defineConfig({
 *   plugins: [publicCssManagePlugin()],
 * });
 * ```
 */
export function publicCssManagePlugin(options: PublicCssManageOptions | string[] = {}): BavPlugin {
  const folders = Array.isArray(options) ? options : options.folders || ['css'];
  const minifyInProduction = Array.isArray(options) ? true : options.minifyInProduction !== false;
  const targetHtml = Array.isArray(options) ? 'index.html' : options.targetHtml || 'index.html';

  if (!Array.isArray(folders) || folders.some((f) => typeof f !== 'string')) {
    throw new Error('The "folders" option must be an array of strings.');
  }

  const escapedFolders = folders.map((f) => f.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&')).join('|');
  const cssLinkRegex = new RegExp(`(href|src)="\\/(${escapedFolders})\\/(?![^"]+\\.min\\.css)([^"]+)"`, 'g');
  const publicPrefixRegex = new RegExp(`(href|src)="(?:/)?public\\/(${escapedFolders})\\/([^"]+)"`, 'g');
  const relPathRegex = new RegExp(`(${escapedFolders})\\/[^"]+`);

  return {
    name: 'bav:public-css-manage',
    async buildComplete(_result: any, ctx: BuildCompleteContext) {
      if (ctx.mode !== 'production' || !minifyInProduction || !ctx.outDir) return;

      const htmlPath = resolve(ctx.outDir, targetHtml);
      const htmlFile = Bun.file(htmlPath);
      if (!(await htmlFile.exists())) return;

      try {
        let html = await htmlFile.text();
        const rewrittenHtml = html.replace(publicPrefixRegex, '$1="/$2/$3"');
        if (rewrittenHtml !== html) {
          html = rewrittenHtml;
          await Bun.write(htmlPath, html);
        }

        const matches = html.match(cssLinkRegex);
        if (!matches) return;

        const cssFiles = [
          ...new Set(
            matches
              .map((m) => {
                const found = m.match(relPathRegex);
                return found ? found[0] : null;
              })
              .filter((rel): rel is string => Boolean(rel && rel.endsWith('.css')))
          ),
        ];

        await Promise.all(
          cssFiles.map(async (rel) => {
            const fullPath = resolve(ctx.outDir!, rel);
            try {
              if (!(await Bun.file(fullPath).exists())) return;
              const buildRes = await Bun.build({
                entrypoints: [fullPath],
                minify: true,
                plugins: [keepCssUrlsExternalPlugin],
              });
              if (buildRes.success && buildRes.outputs?.[0]) {
                const minified = await buildRes.outputs[0].text();
                if (minified) {
                  await Bun.write(fullPath, minified);
                  logBox(`[public-css] Optimized public CSS: ${ctx.outDir}/${rel}`, 'success');
                }
              } else {
                const msg = (buildRes.logs || []).map((l) => l.message).join('; ') || 'Unknown build error';
                logBox(`[public-css] Could not optimize ${ctx.outDir}/${rel}: ${msg}`, 'warn');
              }
            } catch (err: any) {
              logBox(`[public-css] Could not optimize ${ctx.outDir}/${rel}: ${err.message}`, 'warn');
            }
          })
        );
      } catch (err: any) {
        logBox(`[public-css] Error parsing ${targetHtml} for CSS optimization: ${err.message}`, 'error');
      }
    },
  };
}

export default publicCssManagePlugin;
