import path from 'path';
import type { BavPlugin, PluginContext } from '../types';

/**
 * Options for the cssToCdnPlugin.
 */
export interface CssToCdnOptions {
  /**
   * Static CDN base URL to prepend to stylesheet paths (e.g. `'https://cdn.example.com'`).
   */
  cdnUrl?: string;
  /**
   * Environment variable name to read the CDN base URL from if `cdnUrl` is not provided.
   * @default 'BASE_CDN_URL'
   */
  envKey?: string;
  /**
   * Output subdirectory path prefix on the CDN.
   * @default 'cdn'
   */
  cdnDir?: string;
  /**
   * Custom stylesheet output filename (with or without `.css` extension).
   * @default 'main'
   */
  stylesFileName?: string;
  /**
   * Pattern or substring to filter files that should be transformed.
   * @default /\.(jsx?|tsx?)$/
   */
  include?: RegExp | string;
}

const INLINE_CSS_IMPORT_REGEX = /import\s+([a-zA-Z0-9_$]+)\s+from\s+['"]([^'"]+?\.css)\?inline['"];?/g;

async function readEnvValue(root: string, mode: string, key: string): Promise<string> {
  if (process.env[key] !== undefined) return process.env[key] || '';

  const envFiles = [
    path.join(root, `.env.${mode}.local`),
    path.join(root, `.env.${mode}`),
    path.join(root, '.env.local'),
    path.join(root, '.env'),
  ];

  for (const file of envFiles) {
    const envFile = Bun.file(file);
    if (!(await envFile.exists())) continue;
    const text = await envFile.text();
    for (const line of text.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx === -1) continue;
      const k = trimmed.slice(0, eqIdx).trim();
      if (k === key) {
        return trimmed
          .slice(eqIdx + 1)
          .trim()
          .replace(/^['"]|['"]$/g, '');
      }
    }
  }
  return '';
}

function getLoader(filePath: string): 'js' | 'jsx' | 'ts' | 'tsx' {
  if (filePath.endsWith('.tsx')) return 'tsx';
  if (filePath.endsWith('.ts')) return 'ts';
  if (filePath.endsWith('.jsx')) return 'jsx';
  return 'js';
}

/**
 * Bun-as-Vite plugin to handle CSS for CDN builds:
 * - When a CDN URL is present (via `cdnUrl` option or `envKey` env var), rewrites
 *   `?inline` CSS imports to a normal CSS import + constant CDN stylesheet URL.
 * - When absent, leaves `?inline` imports untouched so styles remain inline.
 *
 * @param options Configuration options for CDN base URL, environment key, and stylesheet naming.
 * @returns Bun-as-Vite plugin instance.
 */
export function cssToCdnPlugin(options: CssToCdnOptions = {}): BavPlugin {
  const envKey = options.envKey || 'BASE_CDN_URL';
  const cdnDir = (options.cdnDir ?? 'cdn').replace(/^\/+|\/+$/g, '');
  const includePattern = options.include || /\.(jsx?|tsx?)$/;
  const baseStylesFileName = (options.stylesFileName || 'main').replace(/\.css$/, '');
  const resolvedStylesFileName = `${baseStylesFileName}.css`;

  return {
    name: 'bav:css-to-cdn',

    async configBun(ctx: PluginContext) {
      let resolvedCdnUrl = options.cdnUrl ?? (await readEnvValue(ctx.root, ctx.mode, envKey));
      if (!resolvedCdnUrl) return;
      if (!resolvedCdnUrl.endsWith('/')) resolvedCdnUrl = `${resolvedCdnUrl}/`;

      const cdnCssUrl = `${resolvedCdnUrl}${cdnDir ? `${cdnDir}/` : ''}${resolvedStylesFileName}`;

      ctx.config.bunPlugins.push({
        name: 'bav:css-to-cdn-transform',
        setup(build) {
          build.onLoad({ filter: /\.(jsx?|tsx?)$/ }, async (args) => {
            if (args.path.includes('node_modules')) return undefined;
            if (
              typeof includePattern === 'string'
                ? !args.path.includes(includePattern)
                : !includePattern.test(args.path)
            ) {
              return undefined;
            }

            const code = await Bun.file(args.path).text();
            if (!code.includes('?inline') || !code.includes('.css')) return undefined;

            let hasMatch = false;
            const transformed = code.replace(INLINE_CSS_IMPORT_REGEX, (_, varName, cssPath) => {
              hasMatch = true;
              return `import '${cssPath}';\nconst ${varName} = ${JSON.stringify(cdnCssUrl)};`;
            });

            if (!hasMatch) return undefined;
            return { contents: transformed, loader: getLoader(args.path) };
          });
        },
      });
    },
  };
}

export { cssToCdnPlugin as csstoCdn };
export default cssToCdnPlugin;
