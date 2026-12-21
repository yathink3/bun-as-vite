import path from 'path';
import { logBox } from '../utils/logger';
import type { BavPlugin, BuildCompleteContext, PluginContext } from '../types';

/**
 * Manifest injection options for `pwaWorkboxPlugin`.
 */
export interface PwaInjectManifestOptions {
  /**
   * Glob patterns relative to `outDir` to include in the precache manifest.
   * @default ['**\/*.{js,css,html,ico,woff2}']
   */
  globPatterns?: string[];
  /**
   * Glob patterns relative to `outDir` to exclude from the precache manifest.
   * @default []
   */
  globIgnores?: string[];
  /**
   * Maximum size (in bytes) of an individual file to include in the precache manifest.
   * @default 5 * 1024 * 1024 (5 MB)
   */
  maximumFileSizeToCacheInBytes?: number;
  /**
   * Global identifier replaced with the generated precache manifest array.
   * @default 'self.__WB_MANIFEST'
   */
  injectionPoint?: string;
}

/**
 * Configuration options for `pwaWorkboxPlugin`.
 * Mirrors the `vite-plugin-pwa` `injectManifest` shape for easy migration.
 */
export interface PwaWorkboxPluginOptions {
  /**
   * Service worker strategy. Currently supports `'injectManifest'`.
   * @default 'injectManifest'
   */
  strategies?: 'injectManifest';
  /**
   * Source directory containing the service worker entry file (relative to project root).
   * @default 'src'
   */
  srcDir?: string;
  /**
   * Service worker filename inside `srcDir` and emitted to `outDir`.
   * @default 'xsw.js'
   */
  filename?: string;
  /**
   * Whether to minify the compiled service worker bundle.
   * @default true
   */
  minify?: boolean;
  /**
   * Options controlling which build outputs are injected into the precache manifest.
   */
  injectManifest?: PwaInjectManifestOptions;
}

interface ManifestEntry {
  url: string;
  revision: string;
}

async function generateManifest(
  outDir: string,
  swFilename: string,
  options: PwaInjectManifestOptions
): Promise<ManifestEntry[]> {
  const globPatterns = options.globPatterns?.length
    ? options.globPatterns
    : ['**/*.{js,css,html,ico,woff2}'];
  const globIgnores = options.globIgnores || [];
  const maxBytes = options.maximumFileSizeToCacheInBytes ?? 5 * 1024 * 1024;
  const ignoreMatchers = globIgnores.map((pattern) => new Bun.Glob(pattern));

  const matchedRelPaths = new Set<string>();
  for (const pattern of globPatterns) {
    const glob = new Bun.Glob(pattern);
    for await (const rel of glob.scan({ cwd: outDir, onlyFiles: true })) {
      const normalized = rel.replace(/\\/g, '/');
      if (normalized === swFilename) continue;
      if (ignoreMatchers.some((m) => m.match(normalized))) continue;
      matchedRelPaths.add(normalized);
    }
  }

  const sorted = Array.from(matchedRelPaths).sort();
  const entries = await Promise.all(
    sorted.map(async (rel): Promise<ManifestEntry | null> => {
      const fullPath = path.join(outDir, rel);
      try {
        const file = Bun.file(fullPath);
        if (file.size > maxBytes) return null;
        const bytes = await file.bytes();
        const revision = new Bun.CryptoHasher('md5').update(bytes).digest('hex');
        return { url: rel, revision };
      } catch {
        return null;
      }
    })
  );

  return entries.filter((e): e is ManifestEntry => e !== null);
}

/**
 * Bun-as-Vite plugin that compiles a Workbox `injectManifest` service worker
 * natively using `Bun.Glob`, `Bun.CryptoHasher`, `Bun.file`, `Bun.build`, and `Bun.write`.
 *
 * No dependency on `vite-plugin-pwa` or `workbox-build` is required — only the
 * `workbox-*` packages imported by your service worker entry file.
 *
 * @param options Configuration mirroring `vite-plugin-pwa` `injectManifest` options.
 * @returns Bun-as-Vite plugin instance.
 */
export function pwaWorkboxPlugin(options: PwaWorkboxPluginOptions = {}): BavPlugin {
  const srcDir = options.srcDir || 'src';
  const filename = options.filename || 'xsw.js';
  const minify = options.minify ?? true;
  const injectOptions = options.injectManifest || {};
  const injectionPoint = injectOptions.injectionPoint || 'self.__WB_MANIFEST';
  let projectRoot = process.cwd();

  return {
    name: 'bav:pwa-workbox',

    configBun(ctx: PluginContext) {
      projectRoot = ctx.root;
    },

    async buildComplete(_result: any, ctx: BuildCompleteContext) {
      if (ctx.mode !== 'production' || !ctx.outDir) return;

      const swSrcPath = path.resolve(projectRoot, srcDir, filename);
      if (!(await Bun.file(swSrcPath).exists())) {
        logBox(`[bav:pwa-workbox] Service worker source not found: ${swSrcPath}`, 'warn');
        return;
      }

      const manifest = await generateManifest(ctx.outDir, filename, injectOptions);

      const swResult = await (Bun as any).build({
        entrypoints: [swSrcPath],
        target: 'browser',
        format: 'iife',
        minify,
        define: {
          [injectionPoint]: JSON.stringify(manifest),
          'process.env.NODE_ENV': JSON.stringify('production'),
        },
      });

      if (!swResult.success) {
        logBox(`[bav:pwa-workbox] Failed to build service worker ${filename}`, 'error');
        for (const log of swResult.logs || []) console.error(log);
        return;
      }

      const output = swResult.outputs?.[0];
      if (!output) return;

      const swOutPath = path.join(ctx.outDir, filename);
      await Bun.write(swOutPath, output);

      const sizeKb = (output.size / 1024).toFixed(2);
      logBox(
        `[bav:pwa-workbox] Generated ${filename} (${sizeKb} kB) with ${manifest.length} precached entries`,
        'success'
      );
    },
  };
}

export default pwaWorkboxPlugin;
