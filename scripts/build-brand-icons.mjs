import fs from 'node:fs';
import path from 'node:path';

/**
 * Generates `src/components/chat/brandIconCatalog.generated.ts` directly from
 * the installed `@lobehub/icons-static-svg` npm package so every AI provider
 * logo comes verbatim from an official brand SVG source (never hand-drawn).
 */
const SOURCE_DIR = path.resolve('node_modules/@lobehub/icons-static-svg/icons');
const OUTPUT_FILE = path.resolve('src/components/chat/brandIconCatalog.generated.ts');

const PROVIDER_ICON_FILES = {
  google: 'google-color.svg',
  gemma: 'gemma-color.svg',
  qwen: 'qwen-color.svg',
  openai: 'openai.svg',
  anthropic: 'claude-color.svg',
  meta: 'meta-color.svg',
  mistral: 'mistral-color.svg',
  deepseek: 'deepseek-color.svg',
  nvidia: 'nvidia-color.svg',
  kimi: 'kimi-color.svg',
  xai: 'xai.svg',
  grok: 'grok.svg',
  microsoft: 'microsoft-color.svg',
  cohere: 'cohere-color.svg',
  huggingface: 'huggingface-color.svg',
  perplexity: 'perplexity-color.svg',
  zhipu: 'zai.svg',
  minimax: 'minimax-color.svg',
  ibm: 'ibm.svg',
  yi: 'yi-color.svg',
  ollama: 'ollama.svg',
  lmstudio: 'lmstudio.svg',
  apple: 'apple.svg',
  amazon: 'aws-color.svg',
  groq: 'groq.svg',
  liquid: 'liquid.svg',
};

const REACT_SVG_ATTR_MAP = {
  'clip-rule': 'clipRule',
  'fill-opacity': 'fillOpacity',
  'fill-rule': 'fillRule',
  'stop-color': 'stopColor',
  'stop-opacity': 'stopOpacity',
  'stroke-linecap': 'strokeLinecap',
  'stroke-linejoin': 'strokeLinejoin',
  'stroke-width': 'strokeWidth',
  'stroke-opacity': 'strokeOpacity',
};

function parseAttributes(attrText) {
  const attrs = {};
  const attrRegex = /([a-zA-Z0-9:-]+)="([^"]*)"/g;
  let match;
  while ((match = attrRegex.exec(attrText)) !== null) {
    const rawName = match[1];
    const value = match[2];
    if (rawName === 'xmlns' || rawName === 'style' || rawName === 'width' || rawName === 'height') {
      continue;
    }
    const reactName = REACT_SVG_ATTR_MAP[rawName] ?? rawName;
    attrs[reactName] = value;
  }
  return attrs;
}

function parseSvg(svgText) {
  const tokenRegex = /<(\/?)([a-zA-Z0-9:-]+)([^>]*?)(\/?)>/g;
  const stack = [];
  let root = null;
  let match;

  while ((match = tokenRegex.exec(svgText)) !== null) {
    const isClosing = match[1] === '/';
    const tag = match[2];
    const attrText = match[3];
    const isSelfClosing = match[4] === '/';

    if (isClosing) {
      if (stack.length > 0) {
        stack.pop();
      }
      continue;
    }

    if (tag === 'title') {
      // Skip inner <title> element; ModelOriginIcon injects its own localized <title>
      const closeIdx = svgText.indexOf('</title>', tokenRegex.lastIndex);
      if (closeIdx !== -1) {
        tokenRegex.lastIndex = closeIdx + '</title>'.length;
      }
      continue;
    }

    const node = {
      tag,
      attrs: parseAttributes(attrText),
      children: [],
    };

    if (!root) {
      root = node;
    } else if (stack.length > 0) {
      stack[stack.length - 1].children.push(node);
    }

    if (!isSelfClosing) {
      stack.push(node);
    }
  }

  if (!root || root.tag !== 'svg') {
    throw new Error('Expected root <svg> element');
  }

  return {
    viewBox: root.attrs.viewBox || '0 0 24 24',
    svgAttrs: Object.fromEntries(
      Object.entries(root.attrs).filter(([k]) => k !== 'viewBox'),
    ),
    children: root.children,
  };
}

const catalog = {};
for (const [origin, fileName] of Object.entries(PROVIDER_ICON_FILES)) {
  const fullPath = path.join(SOURCE_DIR, fileName);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Missing source icon: ${fullPath}`);
  }
  const svgText = fs.readFileSync(fullPath, 'utf8');
  catalog[origin] = parseSvg(svgText);
}

const banner = `// AUTO-GENERATED from @lobehub/icons-static-svg by scripts/build-brand-icons.mjs
// Do not hand-edit paths; run \`node scripts/build-brand-icons.mjs\` to sync from the package.

export interface BrandSvgNode {
  tag: string;
  attrs: Record<string, string>;
  children: BrandSvgNode[];
}

export interface BrandSvgSpec {
  viewBox: string;
  svgAttrs: Record<string, string>;
  children: BrandSvgNode[];
}

export const BRAND_ICON_CATALOG: Record<string, BrandSvgSpec> = ${JSON.stringify(catalog, null, 2)};
`;

fs.writeFileSync(OUTPUT_FILE, banner, 'utf8');
console.log(`Generated ${OUTPUT_FILE} with ${Object.keys(catalog).length} official brand SVGs from @lobehub/icons-static-svg`);
