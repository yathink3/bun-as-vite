# bun-as-vite ⚡

Run **legacy `react-scripts` (CRA)** and **modern Vite** web applications natively on **[Bun](https://bun.sh)** — with zero app-code rewrite.

`bun-as-vite` is a drop-in replacement for Vite's `defineConfig`. It drives **`Bun.build`** and **`Bun.serve`** under the hood so you can keep your existing app code untouched — even when a sudden Node.js upgrade breaks older toolchains.

## Why `bun-as-vite`?

- **Stop fighting Node upgrades**: Many legacy builds that break after a Node.js upgrade just work on Bun.
- **Zero code changes**: Run legacy `react-scripts` apps or the latest Vite apps directly on Bun without rewriting your app code.
- **⚡ Up to 20x faster for `react-scripts`**: Replace slow Webpack cold starts, heavy RAM usage, and minutes-long builds with near-instant dev startups and fast production builds.
- **🚀 Up to 2x faster for Vite**: Faster production builds, snappier rebuilds, and lower memory overhead while keeping the Vite workflow you already love.

---

## Features

- ⚡ **Zero-Rewrite `defineConfig`**: Use familiar Vite options (`root`, `base`, `server.proxy`, `resolve.alias`, `build`, `define`, `plugins`).
- 🕰️ **Legacy `react-scripts` / CRA Support**: Works out of the box with existing Create React App projects.
- 🔄 **Native Bun Dev Server**: Fast local development with hot reload, SPA routing, and proxy support.
- 🎨 **Production CSS Optimization**: Minifies and optimizes both app and public stylesheets during production builds.
- 📦 **Structured Build Output**: Organizes JS, CSS, and static assets cleanly via `codeSplitPlugin`.
- ⚛️ **Universal React Support**: Works with React 16, 17, 18, and 19, including React Compiler support.
- 🧰 **Plugin System**: Ready-to-use plugin suite for styling, PWA, proxies, env loading, assets, and build reporting.

---

## Installation

```bash
bun add -d bun-as-vite
# or
npm install -D bun-as-vite
```

> Requires [Bun](https://bun.sh) installed locally (or `BUN_VERSION` configured in CI/Netlify).

---

## Quick Start

### 1. Create `bun.config.js` (Minimal Example)

```javascript
/**
 * bun.config.js
 *
 * Run directly:
 *   bun bun.config.js --dev
 *   bun bun.config.js --build
 *   bun bun.config.js --preview
 *
 */
import { defineConfig } from "bun-as-vite";
import { proxyRedirectsPlugin, buildScorerPlugin } from "bun-as-vite/plugins";

const config = defineConfig(() => ({
  plugins: [
    proxyRedirectsPlugin({ templateFile: "public/_redirects", ignoreBuild: true }),
    buildScorerPlugin(),
  ],
}));

export default config;

await config.run();
```

### 2. Add Scripts to `package.json`

```json
{
  "scripts": {
    "dev:bun": "bun bun.config.js --dev --host --port 4545",
    "build:bun": "bun bun.config.js --build",
    "serve:bun": "bun bun.config.js --preview --host --port 4545"
  }
}
```

Or run via the CLI binary:

```bash
bun-as-vite dev
bun-as-vite build
bun-as-vite preview
```

---

## Full Example (Vite + React + Tailwind + PWA)

```javascript
import { defineConfig } from "bun-as-vite";
import {
  publicCssManagePlugin,
  customConfigPlugin,
  tailwindcss,
  viteAssetsPlugin,
  pwaWorkboxPlugin,
  codeSplitPlugin,
  proxyRedirectsPlugin,
  envLoaderPlugin,
  buildScorerPlugin,
  buildLogModifierPlugin,
} from "bun-as-vite/plugins";
import tailwindConfig from "./tailwind.config.js";

const config = defineConfig(() => ({
  build: {
    outDir: "build",
    modulePreload: false,
  },
  bunBuild: {
    reactCompiler: { target: "18" },
    reactCompilerOutputMode: "client",
  },
  plugins: [
    publicCssManagePlugin(),
    customConfigPlugin({ alias: { "@": "src" } }),
    tailwindcss({ config: tailwindConfig }),
    viteAssetsPlugin(),
    pwaWorkboxPlugin({
      strategies: "injectManifest",
      srcDir: "src",
      filename: "xsw.js",
      injectManifest: {
        globPatterns: ["**/*.{css,ico,woff2}"],
        maximumFileSizeToCacheInBytes: 20 * 1024 * 1024,
      },
    }),
    codeSplitPlugin({
      jsDir: "j",
      cssDir: "c",
      assetDir: "a",
    }),
    proxyRedirectsPlugin(),
    envLoaderPlugin({ prefixes: ["VITE_", "BASE_"], processEnv: true }),
    buildScorerPlugin(),
    buildLogModifierPlugin({ ignoredCodes: ["MODULE_LEVEL_DIRECTIVE"] }),
  ],
}));

export default config;

await config.run();
```

---

## Included Plugins

All plugins are exported from `bun-as-vite/plugins` as well as individual subpath entrypoints (e.g. `bun-as-vite/code-split`).

| Plugin                                    | Subpath                          | Description                                                                                                                                                                                                                                             |
| ----------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `codeSplitPlugin(options)`                | `bun-as-vite/code-split`         | Enables `splitting: true` and restructures production output into `j/` (JS), `c/` (CSS), and `a/` (assets) with `safeExtensions`, `maxJsChunkNameLength`, `maxAssetChunkNameLength`, and `cssFileName` (build-only parity with `vite-plugins-library`). |
| `publicCssManagePlugin(options)`          | `bun-as-vite/public-css-manage`  | Rewrites `public/<folder>/...` references and minifies unminified public CSS files referenced from built HTML in place using `Bun.build` and Bun file built-ins. Accepts `{ folders, minifyInProduction, targetHtml }` or `string[]`.                   |
| `proxyRedirectsPlugin(options)`           | `bun-as-vite/proxy-redirects`    | Loads proxy/redirect rules from `redirects.template`, `public/_redirects`, inline `templateString`, or `proxy` object. Set `ignoreBuild: true` to preserve an existing `public/_redirects`.                                                             |
| `pwaWorkboxPlugin(options)`               | `bun-as-vite/pwa-workbox`        | Compiles a Workbox `injectManifest` service worker natively with `Bun.Glob`, `Bun.CryptoHasher`, and `Bun.build` (no `vite-plugin-pwa` or `workbox-build` required).                                                                                    |
| `tailwindcss(options)`                    | `bun-as-vite/tailwindcss`        | Tailwind CSS v3/v4 compilation hook in the CSS transform pipeline.                                                                                                                                                                                      |
| `customConfigPlugin(options)`             | `bun-as-vite/custom-config`      | Path aliases and directory mapping.                                                                                                                                                                                                                     |
| `envLoaderPlugin(options)`                | `bun-as-vite/env-loader`         | Exposes custom env prefixes (e.g. `VITE_`, `REACT_APP_`, `BASE_`) via `import.meta.env` and optionally `process.env`.                                                                                                                                   |
| `viteAssetsPlugin(options)`               | `bun-as-vite/vite-assets`        | Handles Vite asset query imports (`?inline`, `?url`, `?raw`).                                                                                                                                                                                           |
| `cssToCdnPlugin(options)`                 | `bun-as-vite/css-to-cdn`         | Rewrites stylesheet URLs for CDN hosting builds.                                                                                                                                                                                                        |
| `postcssShadowDomTailwindPlugin(options)` | `bun-as-vite/postcss-shadow-dom` | PostCSS transform for Shadow DOM Tailwind styles.                                                                                                                                                                                                       |
| `buildScorerPlugin(options)`              | `bun-as-vite/build-scorer`       | Terminal bundle size audit, build time summary, and oversized chunk warnings.                                                                                                                                                                           |
| `buildLogModifierPlugin(options)`         | `bun-as-vite/build-log-modifier` | Filters noisy build warnings by code or plugin name.                                                                                                                                                                                                    |
| `legacyConfigPlugin()`                    | `bun-as-vite/legacy-config`      | Legacy Vite/CRA config compatibility placeholder.                                                                                                                                                                                                       |
| `wrapPlugin(plugin)`                      | `bun-as-vite/plugins`            | Wraps third-party plugins to forward BAV lifecycle hooks safely.                                                                                                                                                                                        |

> **Note on `codeSplitPlugin` & `groups`:** `Bun.build` does not support Rollup/Rolldown `manualChunks`-style forced grouping. `groups` and `inlineChunks` are accepted for config compatibility; dynamic `import()` / `React.lazy()` create split chunks automatically.

---

## Extra `Bun.build` Options

Any extra properties not recognized as Vite core options are forwarded directly to `Bun.build`:

```javascript
export default defineConfig(() => ({
  // Top-level Bun.build options:
  packages: "bundle",
  format: "esm",
  external: ["some-external-package"],

  // Inside build:
  build: {
    outDir: "build",
    drop: ["console", "debugger"],
  },

  // Or explicitly inside bunBuild:
  bunBuild: {
    banner: "/* Generated by bun-as-vite */",
  },
}));
```

---

## Universal React Compiler Support

`bun-as-vite` automatically resolves React Compiler runtimes across versions:

- **React 19**: Resolves `react/compiler-runtime` to React's native runtime.
- **React 17 & 18**: Resolves to `react-compiler-runtime`.
- **Fallback**: Injects an in-memory shim when neither package is present.

---

## Deploying to Netlify

Netlify supports Bun when a `bun.lock` / `bun.lockb` is committed **or** when `BUN_VERSION` is explicitly configured in `netlify.toml`:

```toml
[build]
command = "npm run build:bun"
publish = "build"

[build.environment]
NPM_FLAGS = "--legacy-peer-deps"
BUN_VERSION = "1.5.1"
```

---

## License

MIT © [Yathin](https://github.com/yathink3)
