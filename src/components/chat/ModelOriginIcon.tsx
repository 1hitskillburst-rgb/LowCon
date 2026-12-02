import React, { useId } from 'react';
import { Bot, Cpu, Droplet, Sparkles } from 'lucide-react';
import type { ModelOrigin } from '../../core/modelNames';
import { LowConLogoMark } from '../layout/LowConBrand';
import { BRAND_ICON_CATALOG, type BrandSvgNode } from './brandIconCatalog.generated';

interface ModelOriginIconProps {
  origin: ModelOrigin;
  size?: number;
  className?: string;
}

const ORIGIN_TITLES: Record<ModelOrigin, string> = {
  lowcon: 'LowCon',
  google: 'Google',
  gemma: 'Gemma',
  qwen: 'Qwen',
  meta: 'Meta / Llama',
  mistral: 'Mistral',
  deepseek: 'DeepSeek',
  openai: 'ChatGPT / OpenAI',
  microsoft: 'Microsoft / Phi',
  anthropic: 'Claude',
  nvidia: 'NVIDIA / Nemotron',
  kimi: 'Kimi / Moonshot AI',
  xai: 'xAI',
  grok: 'Grok',
  cohere: 'Cohere',
  huggingface: 'Hugging Face',
  perplexity: 'Perplexity',
  zhipu: 'Z.ai / Zhipu GLM',
  minimax: 'MiniMax',
  ibm: 'IBM / Granite',
  yi: '01.AI / Yi',
  ollama: 'Ollama',
  lmstudio: 'LM Studio',
  apple: 'Apple / MLX',
  amazon: 'Amazon / AWS',
  groq: 'Groq',
  liquid: 'Liquid AI',
  inkling: 'Thinking Machines / Inkling',
  generic_spark: 'Generic AI Spark',
  generic_bot: 'Generic AI Bot',
  default: 'Generic Local Chip',
};

function scopeSvgAttrs(attrs: Record<string, string>, idPrefix: string): Record<string, string> {
  let changed = false;
  const scoped: Record<string, string> = {};
  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'id') {
      scoped[key] = `${idPrefix}-${value}`;
      changed = true;
    } else if (value.includes('url(#')) {
      scoped[key] = value.replace(/url\(#([^)]+)\)/g, `url(#${idPrefix}-$1)`);
      changed = true;
    } else {
      scoped[key] = value;
    }
  }
  return changed ? scoped : attrs;
}

function renderBrandNode(
  node: BrandSvgNode,
  idPrefix: string,
  key: number,
): React.ReactElement {
  const attrs = scopeSvgAttrs(node.attrs, idPrefix);
  const children = node.children.map((child, idx) => renderBrandNode(child, idPrefix, idx));
  return React.createElement(node.tag, { ...attrs, key }, ...children);
}

export const ModelOriginIcon: React.FC<ModelOriginIconProps> = ({
  origin,
  size = 14,
  className = '',
}) => {
  const rawId = useId();
  const idPrefix = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const title = ORIGIN_TITLES[origin];

  const brandSpec = BRAND_ICON_CATALOG[origin];
  if (brandSpec) {
    return (
      <svg
        width={size}
        height={size}
        viewBox={brandSpec.viewBox}
        fill="none"
        {...brandSpec.svgAttrs}
        className={`shrink-0 ${className}`.trim()}
        aria-hidden="true"
        data-origin={origin}
        data-testid={`model-origin-icon-${origin}`}
      >
        <title>{title}</title>
        {brandSpec.children.map((child, idx) => renderBrandNode(child, idPrefix, idx))}
      </svg>
    );
  }

  switch (origin) {
    case 'lowcon':
      return (
        <LowConLogoMark
          size={size}
          className={className}
          data-origin="lowcon"
          data-testid="model-origin-icon-lowcon"
        />
      );

    case 'inkling':
      return (
        <Droplet
          size={size}
          aria-hidden="true"
          data-origin="inkling"
          data-testid="model-origin-icon-inkling"
          className={`shrink-0 fill-[#14B8A6] text-[#14B8A6] ${className}`.trim()}
        />
      );

    case 'generic_spark':
      return (
        <Sparkles
          size={size}
          aria-hidden="true"
          data-origin="generic_spark"
          data-testid="model-origin-icon-generic_spark"
          className={`shrink-0 text-[var(--lc-accent)] ${className}`.trim()}
        />
      );

    case 'generic_bot':
      return (
        <Bot
          size={size}
          aria-hidden="true"
          data-origin="generic_bot"
          data-testid="model-origin-icon-generic_bot"
          className={`shrink-0 text-[var(--lc-surf-ink2)] ${className}`.trim()}
        />
      );

    case 'default':
    default:
      return (
        <Cpu
          size={size}
          aria-hidden="true"
          data-origin="default"
          data-testid="model-origin-icon-default"
          className={`shrink-0 text-[var(--lc-surf-mute)] ${className}`.trim()}
        />
      );
  }
};
