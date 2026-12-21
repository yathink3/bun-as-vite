import path from 'path';
import { createRequire } from 'module';
import { logBox } from '../utils/logger';
import type { BavPlugin, PluginContext } from '../types';

const DARK_WHERE_RE = /:where\(\s*\.dark\s*,\s*\.dark\s+\*\s*\)/;
const DARK_WHERE_GLOBAL_RE = /:where\(\s*\.dark\s*,\s*\.dark\s+\*\s*\)/g;
const ROOT_DARK_WHERE_RE = /^:root:where\(\s*\.dark\s*,\s*\.dark\s+\*\s*\)$/;
const ROOT_MODIFIERS_RE = /^:root((?:\.[A-Za-z0-9_-]+|\[[^\]]+\])+)$/;
const SHADOW_DARK_WHERE =
  ":where(.dark, .dark *, :host(.dark) *, :host(.theme-dark) *, :host([data-dark='true']) *)";

const escapeRegExp = (str: string): string => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const expandShadowSelector = (
  selector: string,
  {
    themePrefix,
    shouldConvertRoot,
    shouldConvertDark,
    themeWhereRe,
    themeHeadRestRe,
    themeCompoundRe,
  }: {
    themePrefix: string;
    shouldConvertRoot: boolean;
    shouldConvertDark: boolean;
    themeWhereRe: RegExp;
    themeHeadRestRe: RegExp;
    themeCompoundRe: RegExp;
  }
): string[] => {
  const trimmed = selector.trim();
  if (!trimmed) return [trimmed];

  if (shouldConvertRoot && trimmed.includes(':root')) {
    if (shouldConvertDark && ROOT_DARK_WHERE_RE.test(trimmed)) {
      return [':host(.dark)', ':host(.theme-dark)', ":host([data-dark='true'])", '.dark'];
    }
    const rootModMatch = trimmed.match(ROOT_MODIFIERS_RE);
    if (rootModMatch) {
      const modifiers = rootModMatch[1];
      return [`:host(${modifiers})`, modifiers];
    }
    return [trimmed.replaceAll(':root', ':host')];
  }

  if (trimmed.startsWith(themePrefix)) {
    const themeDarkMatch = shouldConvertDark ? trimmed.match(themeWhereRe) : null;
    if (themeDarkMatch) {
      const themeClass = themeDarkMatch[1];
      return [
        `:host(${themeClass}.dark)`,
        `:host(${themeClass}.theme-dark)`,
        `:host(${themeClass}[data-dark='true'])`,
        `:host(${themeClass}) .dark`,
        `.dark ${themeClass}`,
        `${themeClass}.dark`,
      ];
    }

    if (themeCompoundRe.test(trimmed)) {
      return [`:host(${trimmed})`];
    }

    const headRestMatch = trimmed.match(themeHeadRestRe);
    if (headRestMatch) {
      const [, themeHead, rest] = headRestMatch;
      const convertedRest = shouldConvertDark
        ? rest.replace(DARK_WHERE_GLOBAL_RE, SHADOW_DARK_WHERE)
        : rest;
      return [`:host(${themeHead})${convertedRest}`];
    }

    return [`:host(${trimmed})`];
  }

  if (shouldConvertDark && DARK_WHERE_RE.test(trimmed)) {
    return [trimmed.replace(DARK_WHERE_GLOBAL_RE, SHADOW_DARK_WHERE)];
  }

  return [trimmed];
};

/**
 * Options for the postcssShadowDomTailwindPlugin.
 */
export interface PostcssShadowDomOptions {
  /**
   * Class prefix used for scoping theme classes inside `:host(...)`.
   * @default '.theme-'
   */
  themePrefix?: string;
  /**
   * Whether to convert `:root` selectors to `:host` for Web Component scoping.
   * @default true
   */
  convertRootToHost?: boolean;
  /**
   * Whether to expand `.dark` / `:where(.dark, .dark *)` selectors for Shadow DOM hosts and portals.
   * @default true
   */
  convertDarkToHost?: boolean;
  /**
   * Whether to remove existing CSS comments.
   * @default true
   */
  removeComments?: boolean;
  /**
   * Custom header comment string prepended to compiled output CSS. Set to `null` or `''` to omit.
   * @default '! tailwindcss v4+ shadow-dom'
   */
  headerComment?: string | null;
}

function loadPostcss(projectRoot: string): any | null {
  try {
    const req = createRequire(path.join(projectRoot, 'package.json'));
    const mod = req('postcss');
    return mod.default || mod;
  } catch (err: any) {
    logBox(`[bav:postcss-shadow-dom] Could not load postcss from ${projectRoot}: ${err.message}`, 'warn');
    return null;
  }
}

/**
 * Bun-as-Vite plugin that adapts Tailwind CSS v4+ & global styles for Web Components / Shadow DOM
 * by converting `:root` to `:host`, scoping theme prefixes, and expanding `.dark` selectors.
 *
 * @param options Configuration options for theme prefix scoping, root-to-host conversion, and comment options.
 * @returns Bun-as-Vite plugin instance.
 */
export function postcssShadowDomTailwindPlugin(options: PostcssShadowDomOptions = {}): BavPlugin {
  const themePrefix = options.themePrefix || '.theme-';
  const shouldConvertRoot = options.convertRootToHost !== false;
  const shouldConvertDark = options.convertDarkToHost !== false;
  const shouldRemoveComments = options.removeComments !== false;
  const headerComment =
    options.headerComment !== undefined ? options.headerComment : '! tailwindcss v4+ shadow-dom';
  const escapedPrefix = escapeRegExp(themePrefix);
  const themeWhereRe = new RegExp(
    `^(${escapedPrefix}[\\w-]+):where\\(\\s*\\.dark\\s*,\\s*\\.dark\\s+\\*\\s*\\)$`
  );
  const themeHeadRestRe = new RegExp(
    `^(${escapedPrefix}[\\w-]+(?:\\.[\\w-]+|\\[[^\\]]+\\])*)(\\s+.*)$`
  );
  const themeCompoundRe = new RegExp(`^${escapedPrefix}[\\w-]+(?:\\.[\\w-]+|\\[[^\\]]+\\])*$`);

  return {
    name: 'bav:postcss-shadow-dom',

    configBun(ctx: PluginContext) {
      const postcss = loadPostcss(ctx.root);
      if (!postcss) return;

      const shadowPlugin = {
        postcssPlugin: 'postcss-shadow-dom-tailwind-fix',
        Once(root: any) {
          const cssContent = root.source?.input?.css || '';
          const hasLayerProps = cssContent.includes('properties');
          const hasRoot = cssContent.includes(':root');
          const hasTheme = cssContent.includes(themePrefix);
          const hasDark = cssContent.includes('.dark');

          if (hasLayerProps) {
            root.walkAtRules('layer', (layerAtRule: any) => {
              if (layerAtRule.params === 'properties') {
                layerAtRule.walkAtRules('supports', (supportsAtRule: any) => {
                  if (supportsAtRule.params.includes('-webkit-hyphens:none')) {
                    supportsAtRule.walkRules((rule: any) => {
                      if (rule.selector.includes('*,:before,:after')) {
                        const cleanHostRule = postcss.rule({ selector: ':host' });
                        rule.nodes.forEach((node: any) => cleanHostRule.append(node.clone()));
                        layerAtRule.parent?.insertBefore(layerAtRule, cleanHostRule);
                        layerAtRule.remove();
                      }
                    });
                  }
                });
              }
            });
          }

          if (hasRoot || hasTheme || (shouldConvertDark && hasDark)) {
            root.walkRules((rule: any) => {
              const expanded = rule.selectors.flatMap((sel: string) =>
                expandShadowSelector(sel, {
                  themePrefix,
                  shouldConvertRoot,
                  shouldConvertDark,
                  themeWhereRe,
                  themeHeadRestRe,
                  themeCompoundRe,
                })
              );
              rule.selectors = Array.from(
                new Set(expanded.map((s: string) => s.trim()).filter(Boolean))
              );
            });
          }

          if (shouldRemoveComments) {
            root.walkComments((comment: any) => {
              comment.remove();
            });
          }

          if (headerComment) {
            root.prepend(
              postcss.comment({
                text: headerComment,
                raws: { left: '', right: ' ' },
              })
            );
          }
        },
      };

      ctx.config.cssTransformChain.push(async (rawCss: string, filePath: string) => {
        try {
          const result = await postcss([shadowPlugin]).process(rawCss, { from: filePath });
          return result.css;
        } catch (err: any) {
          logBox(`[bav:postcss-shadow-dom] Transform error (${filePath}): ${err.message}`, 'error');
          return rawCss;
        }
      });
    },
  };
}

export default postcssShadowDomTailwindPlugin;
