import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { logBox } from '../utils/logger';
import type { BavPlugin, PluginContext } from '../types';

/**
 * Configuration options for the Tailwind CSS compilation plugin (supports both v4 and v3).
 */
export interface TailwindcssPluginOptions {
  /**
   * Additional glob patterns for scanning source files for Tailwind candidate classes (v4).
   * By default, scans `${srcDir}/**\/*.{jsx,js,tsx,ts,html}` and root `index.html`.
   */
  sources?: string[];
  /**
   * Optional Tailwind v3 configuration object or path to `tailwind.config.js`.
   * When provided (or when v4 packages are not installed), Tailwind v3 via PostCSS is used.
   */
  config?: Record<string, any> | string;
  /**
   * Force a specific Tailwind compiler version (`'v3'`, `'v4'`, or `'auto'`).
   * @default 'auto'
   */
  version?: 'auto' | 'v3' | 'v4';
  /**
   * Custom filter predicate to determine if a CSS file should be transformed by Tailwind CSS.
   *
   * @param filePath Absolute path of the CSS file.
   * @param rawCss The raw CSS file content.
   * @returns `true` if the file should be compiled by Tailwind, `false` otherwise.
   */
  filter?: (filePath: string, rawCss: string) => boolean;
  /**
   * Arbitrary additional options forwarded to the Tailwind compiler.
   */
  [key: string]: any;
}

/**
 * Resolves @tailwindcss/node and @tailwindcss/oxide from the project root or bun-as-vite.
 */
async function loadTailwindV4Modules(projectRoot: string) {
  try {
    const [m1, m2] = await Promise.all([
      // @ts-ignore
      import('@tailwindcss/node'),
      // @ts-ignore
      import('@tailwindcss/oxide'),
    ]);
    return { compile: (m1 as any).compile, Scanner: (m2 as any).Scanner };
  } catch {}

  try {
    const req = createRequire(path.join(projectRoot, 'package.json'));
    const nodePath = req.resolve('@tailwindcss/node');
    const oxidePath = req.resolve('@tailwindcss/oxide');
    const [m1, m2] = await Promise.all([
      import(nodePath),
      import(oxidePath),
    ]);
    return { compile: (m1 as any).compile, Scanner: (m2 as any).Scanner };
  } catch {
    return null;
  }
}

/**
 * Resolves postcss, tailwindcss (v3), and optional autoprefixer from the project root.
 */
async function loadTailwindV3Modules(projectRoot: string, configOpt?: Record<string, any> | string) {
  try {
    const req = createRequire(path.join(projectRoot, 'package.json'));
    const postcssMod = req('postcss');
    const tailwindMod = req('tailwindcss');
    let autoprefixerMod: any = null;
    try {
      autoprefixerMod = req('autoprefixer');
    } catch {}

    let resolvedConfig: any = configOpt;
    if (typeof configOpt === 'string') {
      const absPath = path.resolve(projectRoot, configOpt);
      if (fs.existsSync(absPath)) {
        const loaded = await import(absPath);
        resolvedConfig = loaded.default || loaded;
      }
    } else if (!resolvedConfig) {
      for (const candidate of ['tailwind.config.js', 'tailwind.config.cjs', 'tailwind.config.mjs', 'tailwind.config.ts']) {
        const absPath = path.join(projectRoot, candidate);
        if (fs.existsSync(absPath)) {
          try {
            const loaded = await import(absPath);
            resolvedConfig = loaded.default || loaded;
          } catch {
            resolvedConfig = absPath;
          }
          break;
        }
      }
    }

    const postcss = postcssMod.default || postcssMod;
    const tailwind = tailwindMod.default || tailwindMod;
    const autoprefixer = autoprefixerMod ? autoprefixerMod.default || autoprefixerMod : null;

    return { postcss, tailwind, autoprefixer, config: resolvedConfig };
  } catch (err: any) {
    logBox(`Could not load Tailwind v3 (postcss/tailwindcss) from ${projectRoot}: ${err.message}`, 'warn');
    return null;
  }
}

/**
 * Checks whether a given CSS file / content should be processed by Tailwind CSS.
 */
function isTailwindCss(filePath: string, rawCss: string): boolean {
  if (
    filePath.endsWith('globals.css') ||
    filePath.endsWith('global.css') ||
    filePath.endsWith('tailwind.css') ||
    filePath.endsWith(`${path.sep}main.css`)
  ) {
    return true;
  }
  return (
    rawCss.includes('tailwindcss') ||
    rawCss.includes('@theme') ||
    rawCss.includes('@utility') ||
    rawCss.includes('@custom-variant') ||
    rawCss.includes('@tailwind') ||
    rawCss.includes('@apply')
  );
}

/**
 * Tailwind CSS compilation plugin for Bun-as-Vite.
 *
 * Automatically supports both:
 * - **Tailwind CSS v4** via `@tailwindcss/node` and `@tailwindcss/oxide`
 * - **Tailwind CSS v3** via `postcss`, `tailwindcss`, and `autoprefixer`
 *
 * @param options Optional configuration for source scanning, v3 config, version, and file filtering.
 * @returns Bun-as-Vite plugin instance.
 */
export function tailwindcss(options: TailwindcssPluginOptions = {}): BavPlugin {
  let _compile: any = null;
  let _Scanner: any = null;
  let _compiler: any = null;
  let _lastRawCss = '';
  let _scanner: any = null;
  let _v3: { postcss: any; tailwind: any; autoprefixer: any; config: any } | null = null;

  return {
    name: 'bav:tailwindcss',

    async configBun(ctx: PluginContext) {
      const preferredVersion = options.version || (options.config ? 'v3' : 'auto');

      if (preferredVersion !== 'v3') {
        const v4Modules = await loadTailwindV4Modules(ctx.root);
        if (v4Modules) {
          _compile = v4Modules.compile;
          _Scanner = v4Modules.Scanner;

          const { srcDir, root } = ctx;
          _scanner = new _Scanner({
            sources: [
              { base: srcDir, pattern: '**/*.{jsx,js,tsx,ts,html}', negated: false },
              { base: root, pattern: 'index.html', negated: false },
              ...(options.sources || []).map((s) => ({ base: root, pattern: s, negated: false })),
            ],
          });

          ctx.config.cssTransformChain.push(async (rawCss: string, filePath: string) => {
            const matches = options.filter
              ? options.filter(filePath, rawCss)
              : isTailwindCss(filePath, rawCss);
            if (!matches) return null;

            try {
              const base = path.dirname(filePath);
              if (!_compiler || _lastRawCss !== rawCss) {
                _compiler = await _compile(rawCss, { base, onDependency: () => {} });
                _lastRawCss = rawCss;
              }
              const candidates = _scanner ? _scanner.scan() : [];
              return _compiler.build(candidates);
            } catch (err: any) {
              logBox(`[bav:tailwindcss] v4 compile error (${filePath}): ${err.message}`, 'error');
              return rawCss;
            }
          });
          return;
        }
      }

      if (preferredVersion !== 'v4') {
        _v3 = await loadTailwindV3Modules(ctx.root, options.config);
        if (_v3) {
          ctx.config.cssTransformChain.push(async (rawCss: string, filePath: string) => {
            const matches = options.filter
              ? options.filter(filePath, rawCss)
              : isTailwindCss(filePath, rawCss);
            if (!matches) return null;

            try {
              const plugins = [_v3!.tailwind(_v3!.config)];
              if (_v3!.autoprefixer) plugins.push(_v3!.autoprefixer());
              const processor = _v3!.postcss(plugins);
              const result = await processor.process(rawCss, { from: filePath });
              return result.css;
            } catch (err: any) {
              logBox(`[bav:tailwindcss] v3 PostCSS error (${filePath}): ${err.message}`, 'error');
              return rawCss;
            }
          });
          return;
        }
      }

      logBox(`Could not load Tailwind CSS (v4 or v3) from ${ctx.root}.`, 'warn');
    },
  };
}

export default tailwindcss;
