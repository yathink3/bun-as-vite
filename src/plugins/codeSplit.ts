import path from 'path';
import fs from 'fs';
import type { BavPlugin, CodeSplitGroup, PluginContext, BuildCompleteContext } from '../types';

export type { CodeSplitGroup };

// ─── Options ──────────────────────────────────────────────────────────────────

export interface CodeSplitAssetInfo {
  names?: string[];
  name?: string;
  [key: string]: any;
}

export interface CodeSplitPluginOptions {
  /**
   * Output directory name for JavaScript chunks.
   * @default 'j'
   */
  jsDir?: string;
  /**
   * Output directory name for CSS chunks.
   * @default 'c'
   */
  cssDir?: string;
  /**
   * Output directory name for static asset files.
   * @default 'a'
   */
  assetDir?: string;
  /**
   * File extensions recognized as static assets to be moved into the asset directory.
   * @default ['png', 'jpg', 'jpeg', 'svg', 'gif', 'webp', 'ico', 'avif', 'ttf', 'woff', 'eot', 'woff2', 'xlsx', 'json']
   */
  safeExtensions?: string[];
  /**
   * Maximum character length for asset chunk names.
   * @default 25
   */
  maxAssetChunkNameLength?: number;
  /**
   * Maximum character length for JS and CSS chunk names.
   * @default 20
   */
  maxJsChunkNameLength?: number;
  /**
   * Custom output name or function for CSS files to bypass default chunk hashing.
   */
  cssFileName?: string | ((assetInfo: CodeSplitAssetInfo) => string);
  /**
   * Code splitting group definitions.
   *
   * NOTE: In Bun.build, true `manualChunks`-style grouping (as in Vite/Rollup) is
   * not available. Bun's code splitter automatically deduplicates shared modules
   * across dynamic import() boundaries. The `groups` array is accepted for config
   * compatibility and forward-compatibility, but does not force named chunk grouping.
   */
  groups?: CodeSplitGroup[];
  /**
   * Optional configuration for inlining small chunks (parity with `vite-plugins-library` / Rolldown `codeSplitting`).
   */
  inlineChunks?: boolean | { maxSize?: number; [key: string]: any };
  /**
   * Additional Vite/Rolldown `codeSplitting` options accepted at the top level.
   */
  [key: string]: any;
}

const DEFAULT_SAFE_EXTS = new Set([
  'png', 'jpg', 'jpeg', 'svg', 'gif', 'webp', 'ico', 'avif',
  'ttf', 'woff', 'eot', 'woff2', 'xlsx', 'json',
]);

function splitNameAndHash(baseName: string): { name: string; hash: string } {
  const match = baseName.match(/^(.*)-([a-zA-Z0-9]{8})$/);
  if (match && match[1]) {
    return { name: match[1], hash: match[2] };
  }
  return { name: baseName, hash: '' };
}

// ─── Plugin ───────────────────────────────────────────────────────────────────

/**
 * Code-splitting plugin for Bun.build with parity to `vite-plugins-library/code-split`.
 *
 * - Enables Bun's native `splitting: true` so dynamic `import()` and `React.lazy()`
 *   produce separate JS chunks.
 * - Matches `vite-plugins-library` structured output directories during production
 *   builds (`jsDir`, `cssDir`, `assetDir`, defaults `'j'`, `'c'`, `'a'`).
 * - Applies `maxJsChunkNameLength` (default `20`), `maxAssetChunkNameLength`
 *   (default `25`), `safeExtensions`, and `cssFileName` to emitted CSS files.
 * - Keeps dev server naming intact (`apply: 'build'` parity with Vite).
 *
 * @param options Top-level codeSplitting options (`jsDir`, `cssDir`, `assetDir`, `groups`, `inlineChunks`, etc.).
 * @returns Bun-as-Vite code splitting plugin.
 *
 * @example
 * ```ts
 * import { defineConfig } from 'bun-as-vite';
 * import { codeSplitPlugin } from 'bun-as-vite/code-split';
 *
 * export default defineConfig({
 *   plugins: [codeSplitPlugin()],
 * });
 * ```
 */
export function codeSplitPlugin(options: CodeSplitPluginOptions = {}): BavPlugin {
  const {
    jsDir: rawJsDir = 'j',
    cssDir: rawCssDir = 'c',
    assetDir: rawAssetDir = 'a',
    safeExtensions,
    maxAssetChunkNameLength,
    maxJsChunkNameLength,
    cssFileName,
    groups = [],
  } = options;

  const jsDir = rawJsDir.replace(/\/+$/, '');
  const cssDir = rawCssDir.replace(/\/+$/, '');
  const assetDir = rawAssetDir.replace(/\/+$/, '');
  const safeExts = safeExtensions ? new Set(safeExtensions) : DEFAULT_SAFE_EXTS;
  const maxAssetLen = maxAssetChunkNameLength ?? 25;
  const maxJsLen = maxJsChunkNameLength ?? 20;

  return {
    name: 'bav:code-split',

    configBun(ctx: PluginContext) {
      ctx.config.splitting = true;
      ctx.config.codeSplitGroups = groups;

      // Mirror `apply: 'build'` from vite-plugins-library: only restructure into j/c/a in build mode
      if (ctx.command === 'build' || ctx.mode === 'production') {
        ctx.config.naming = {
          entry: `${jsDir}/[name]-[hash].[ext]`,
          chunk: `${jsDir}/[name]-[hash].[ext]`,
          asset: `${assetDir}/[name].[ext]`,
        };
      }
    },

    async buildComplete(_result: any, ctx: BuildCompleteContext) {
      // Clean up any leftover .bun-chunks directory from older plugin versions
      const legacyChunkDir = path.resolve(
        ctx.outDir ? path.dirname(ctx.outDir) : process.cwd(),
        '.bun-chunks',
      );
      if (fs.existsSync(legacyChunkDir)) {
        try { fs.rmSync(legacyChunkDir, { recursive: true, force: true }); } catch {}
      }

      if (ctx.mode !== 'production' || !ctx.outDir) return;

      const outDir = ctx.outDir;
      const assetsDir = path.join(outDir, 'assets');
      if (!fs.existsSync(assetsDir)) return;

      // Reorganize emitted CSS files from assets/ into cssDir/ (matching vite-plugins-library naming)
      const replacements = new Map<string, string>();
      const entries = fs.readdirSync(assetsDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || !entry.name.endsWith('.css')) continue;
        const base = entry.name.slice(0, -4);
        const { name, hash } = splitNameAndHash(base);

        let targetRel: string;
        if (cssFileName) {
          const info: CodeSplitAssetInfo = { names: [entry.name], name: entry.name };
          targetRel = typeof cssFileName === 'function' ? cssFileName(info) : cssFileName;
        } else if (!name) {
          targetRel = `${cssDir}/${hash || base}.css`;
        } else {
          const chunkName = name.slice(0, maxJsLen).toLowerCase();
          targetRel = hash ? `${cssDir}/${chunkName}-${hash}.css` : `${cssDir}/${chunkName}.css`;
        }

        const srcPath = path.join(assetsDir, entry.name);
        const destPath = path.join(outDir, targetRel);
        fs.mkdirSync(path.dirname(destPath), { recursive: true });
        if (srcPath !== destPath) {
          fs.renameSync(srcPath, destPath);
          replacements.set(`/assets/${entry.name}`, `/${targetRel.replace(/\\/g, '/')}`);
        }
      }

      // Apply safeExtensions / maxAssetChunkNameLength to any leftover non-CSS assets in assets/
      for (const entry of fs.readdirSync(assetsDir, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const dotIdx = entry.name.lastIndexOf('.');
        const ext = dotIdx !== -1 ? entry.name.slice(dotIdx + 1).toLowerCase() : '';
        if (ext === 'css' || ext === 'js') continue;
        const rawBase = dotIdx !== -1 ? entry.name.slice(0, dotIdx) : entry.name;
        const { name, hash } = splitNameAndHash(rawBase);

        let targetRel: string;
        if (safeExts.has(ext) && name) {
          const chunkName = name.slice(0, maxAssetLen).toLowerCase();
          targetRel = `${assetDir}/${chunkName}.${ext}`;
        } else {
          targetRel = `${assetDir}/${hash || rawBase}${ext ? `.${ext}` : ''}`;
        }

        const srcPath = path.join(assetsDir, entry.name);
        const destPath = path.join(outDir, targetRel);
        fs.mkdirSync(path.dirname(destPath), { recursive: true });
        if (srcPath !== destPath) {
          fs.renameSync(srcPath, destPath);
          replacements.set(`/assets/${entry.name}`, `/${targetRel.replace(/\\/g, '/')}`);
        }
      }

      // Remove empty assets/ directory if everything was moved out
      try {
        if (fs.existsSync(assetsDir) && fs.readdirSync(assetsDir).length === 0) {
          fs.rmdirSync(assetsDir);
        }
      } catch {}

      // Update references to moved CSS/asset files inside build/index.html
      if (replacements.size > 0) {
        const htmlPath = path.join(outDir, 'index.html');
        const htmlFile = Bun.file(htmlPath);
        if (await htmlFile.exists()) {
          let html = await htmlFile.text();
          let changed = false;
          for (const [oldHref, newHref] of replacements) {
            if (html.includes(oldHref)) {
              html = html.replaceAll(oldHref, newHref);
              changed = true;
            }
          }
          if (changed) {
            await Bun.write(htmlPath, html);
          }
        }
      }
    },
  };
}

export default codeSplitPlugin;
