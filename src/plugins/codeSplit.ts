import path from 'path';
import fs from 'fs';
import type { BavPlugin, CodeSplitGroup, PluginContext, BuildCompleteContext } from '../types';

export type { CodeSplitGroup };

// ─── Options ──────────────────────────────────────────────────────────────────

export interface CodeSplitPluginOptions {
  /**
   * Code splitting group definitions.
   *
   * NOTE: In Bun.build, true `manualChunks`-style grouping (as in Vite/Rollup) is
   * not available. Bun's code splitter automatically deduplicates shared modules
   * across dynamic import() boundaries. The `groups` array is accepted for config
   * compatibility and forward-compatibility, but does not force named chunk grouping.
   *
   * Use React.lazy() / dynamic import() in your app code to create code-split points.
   * Bun will automatically bundle each split point into a separate chunk.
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

// ─── Plugin ───────────────────────────────────────────────────────────────────

/**
 * Code-splitting plugin for Bun.build.
 *
 * Enables Bun's native `splitting: true` so that dynamic `import()` calls and
 * React.lazy() produce separate JS chunks, reducing initial bundle size.
 *
 * ### Chunk import URLs
 *
 * Bun generates chunk import URLs as:
 *   `publicPath + chunkRelativePath`
 * Because chunk filenames already include the `assets/` subdirectory prefix
 * (e.g. 'assets/chunk-[name]-[hash].[ext]'), `publicPath` defaults to `/` (or `base`).
 * This ensures chunk URLs correctly resolve to `/assets/chunk-...` without duplicate prefixes.
 *
 * ### Why no manualChunks / virtual entries?
 *
 * Bun's code splitter does not have a `manualChunks` equivalent. A previous
 * approach created virtual re-export entry files (.bun-chunks/) to mimic
 * Vite's manualChunks, but this caused Bun to generate incorrect export
 * bindings in shared chunks ("Export '$X' is not defined in module") under
 * minification due to how Bun handles namespace imports across multiple
 *
 * @param options Top-level codeSplitting options (`groups`, `inlineChunks`, etc.).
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
  const { groups = [] } = options;

  return {
    name: 'bav:code-split',

    configBun(ctx: PluginContext) {
      ctx.config.splitting = true;

      // Store groups on config for informational use (e.g. entry-point selection)
      // even though they are not enforced as named chunks in Bun.
      ctx.config.codeSplitGroups = groups;
    },

    buildComplete(_result: any, ctx: BuildCompleteContext) {
      // Clean up any leftover .bun-chunks directory from older plugin versions
      const legacyChunkDir = path.resolve(
        ctx.outDir ? path.dirname(ctx.outDir) : process.cwd(),
        '.bun-chunks',
      );
      if (fs.existsSync(legacyChunkDir)) {
        try { fs.rmSync(legacyChunkDir, { recursive: true, force: true }); } catch {}
      }
    },
  };
}

export default codeSplitPlugin;
