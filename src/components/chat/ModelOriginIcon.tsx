import React from 'react';
import { Bot, Cpu, Sparkles } from 'lucide-react';
import type { ModelOrigin } from '../../core/modelNames';

interface ModelOriginIconProps {
  origin: ModelOrigin;
  size?: number;
  className?: string;
}

const ORIGIN_TITLES: Record<ModelOrigin, string> = {
  google: 'Google / Gemma',
  qwen: 'Qwen',
  meta: 'Meta / Llama',
  mistral: 'Mistral',
  deepseek: 'DeepSeek',
  openai: 'ChatGPT / OpenAI',
  microsoft: 'Microsoft / Phi',
  anthropic: 'Claude',
  nvidia: 'NVIDIA / Nemotron',
  kimi: 'Kimi / Moonshot AI',
  xai: 'xAI / Grok',
  cohere: 'Cohere',
  huggingface: 'Hugging Face',
  perplexity: 'Perplexity',
  zhipu: 'Zhipu AI / GLM',
  minimax: 'MiniMax',
  ibm: 'IBM / Granite',
  yi: '01.AI / Yi',
  allenai: 'AllenAI / OLMo',
  nous: 'Nous Research / Hermes',
  ollama: 'Ollama',
  apple: 'Apple / MLX',
  amazon: 'Amazon / Nova',
  inkling: 'Thinking Machines / Inkling',
  generic_spark: 'Generic AI Spark',
  generic_bot: 'Generic AI Bot',
  default: 'Generic Local Chip',
};

const CLAUDE_RAYS: Array<[number, number]> = [
  [21.4, 14.0],
  [17.8, 17.2],
  [15.0, 21.1],
  [10.4, 19.6],
  [5.6, 19.1],
  [4.6, 14.4],
  [2.6, 10.0],
  [6.2, 6.8],
  [9.0, 2.9],
  [13.6, 4.4],
  [18.4, 4.9],
  [19.4, 9.6],
];

const QWEN_ROTATIONS = [0, 60, 120, 180, 240, 300];

export const ModelOriginIcon: React.FC<ModelOriginIconProps> = ({
  origin,
  size = 14,
  className = '',
}) => {
  const title = ORIGIN_TITLES[origin];
  const baseProps = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    className: `shrink-0 ${className}`.trim(),
    'aria-hidden': true as const,
    'data-origin': origin,
    'data-testid': `model-origin-icon-${origin}`,
  };

  switch (origin) {
    case 'google':
      return (
        <svg {...baseProps} fill="none">
          <title>{title}</title>
          <path
            d="M21.8 12.23c0-.71-.06-1.4-.18-2.05H12v3.88h5.5a4.7 4.7 0 0 1-2.04 3.08v2.56h3.3c1.93-1.78 3.04-4.4 3.04-7.47Z"
            fill="#4285F4"
          />
          <path
            d="M12 22c2.75 0 5.06-.91 6.75-2.47l-3.3-2.56c-.91.61-2.08.98-3.45.98-2.65 0-4.9-1.79-5.7-4.2H2.9v2.64A10 10 0 0 0 12 22Z"
            fill="#34A853"
          />
          <path
            d="M6.3 13.75a5.98 5.98 0 0 1 0-3.5V7.61H2.9a10.01 10.01 0 0 0 0 8.78l3.4-2.64Z"
            fill="#FBBC05"
          />
          <path
            d="M12 6.05c1.5 0 2.84.52 3.9 1.53l2.92-2.92C17.05 3.01 14.74 2 12 2A10 10 0 0 0 2.9 7.61l3.4 2.64c.8-2.41 3.05-4.2 5.7-4.2Z"
            fill="#EA4335"
          />
        </svg>
      );

    case 'qwen':
      return (
        <svg {...baseProps} fill="none">
          <title>{title}</title>
          <g fill="#615CED">
            {QWEN_ROTATIONS.map((deg) => (
              <path
                key={deg}
                d="M10.7 8.8 L13.8 8.8 L17.0 4.8 L13.4 2.5 L10.7 5.8 Z"
                transform={`rotate(${deg} 12 12)`}
              />
            ))}
          </g>
        </svg>
      );

    case 'meta':
      return (
        <svg {...baseProps} fill="none">
          <title>{title}</title>
          <path
            d="M6.9 6.2c-2.6 0-4.4 2.4-4.4 5.8 0 3.2 1.6 5.8 4 5.8 1.9 0 3.2-1.4 4.7-3.9l.8-1.4.8 1.4c1.5 2.5 2.8 3.9 4.7 3.9 2.4 0 4-2.6 4-5.8 0-3.4-1.8-5.8-4.4-5.8-1.9 0-3.4 1.3-5.1 4-1.7-2.7-3.2-4-5.1-4Z"
            stroke="#0081FB"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case 'mistral':
      return (
        <svg {...baseProps} fill="none">
          <title>{title}</title>
          <rect x="3" y="4" width="4" height="4" fill="#F7D046" />
          <rect x="17" y="4" width="4" height="4" fill="#F7D046" />
          <rect x="3" y="8" width="7.5" height="4" fill="#F2A73B" />
          <rect x="13.5" y="8" width="7.5" height="4" fill="#F2A73B" />
          <rect x="3" y="12" width="18" height="4" fill="#EE792F" />
          <rect x="3" y="16" width="4" height="4" fill="#EB5829" />
          <rect x="10" y="16" width="4" height="4" fill="#EB5829" />
          <rect x="17" y="16" width="4" height="4" fill="#EB5829" />
        </svg>
      );

    case 'deepseek':
      return (
        <svg {...baseProps} fill="none">
          <title>{title}</title>
          <path
            d="M2.8 13.8C2.4 8.8 5.8 5.4 10.4 5.6c3.4.2 5.2 3 6 6.2 1.1-1.2 2.4-4 5-5.4.3 2.4-.8 4.5-2.3 5.6 1.5.5 2.5 1.8 2.3 3.8-2.2.2-3.8-.6-4.8-1.5-1.7 3.5-5.2 5.1-9 4.5-3-.5-4.6-2.4-4.8-5Z"
            fill="#4D6BFE"
          />
          <path
            d="M4.1 14.7Q7.4 16.4 11.2 15.0"
            stroke="#FFFFFF"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
          <circle cx="7.3" cy="10.8" r="1.3" fill="#FFFFFF" />
        </svg>
      );

    case 'microsoft':
      return (
        <svg {...baseProps} fill="none">
          <title>{title}</title>
          <rect x="3" y="3" width="8.5" height="8.5" rx="1" fill="#F25022" />
          <rect x="12.5" y="3" width="8.5" height="8.5" rx="1" fill="#7FBA00" />
          <rect x="3" y="12.5" width="8.5" height="8.5" rx="1" fill="#00A4EF" />
          <rect x="12.5" y="12.5" width="8.5" height="8.5" rx="1" fill="#FFB900" />
        </svg>
      );

    case 'openai':
      return (
        <svg {...baseProps} viewBox="-0.75 -0.75 25.5 25.5" fill="currentColor">
          <title>{title}</title>
          <path d="M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.7757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.7757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z" />
        </svg>
      );

    case 'anthropic':
      return (
        <svg {...baseProps} fill="none">
          <title>{title}</title>
          <g stroke="#D97757" strokeWidth="1.9" strokeLinecap="round">
            {CLAUDE_RAYS.map(([x2, y2], idx) => (
              <line key={idx} x1="12" y1="12" x2={x2} y2={y2} />
            ))}
          </g>
          <circle cx="12" cy="12" r="2.2" fill="#D97757" />
        </svg>
      );

    case 'nvidia':
      return (
        <svg {...baseProps} fill="none">
          <title>{title}</title>
          <path
            d="M2.6 12.4C5.2 6.8 15.8 5.2 21.4 11.8c-3.6 6.4-13.2 7.2-16 1.6 2.2-3.8 9-4.4 11.8-1.2-2 3-6.6 3.2-8 .4"
            stroke="#76B900"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="12.6" cy="12.1" r="1.5" fill="#76B900" />
        </svg>
      );

    case 'kimi':
      return (
        <svg {...baseProps} fill="none">
          <title>{title}</title>
          <path
            d="M15.0 5.1A8.2 8.2 0 1 0 17.8 17.8A7.0 7.0 0 0 1 15.0 5.1Z"
            fill="#3B82F6"
          />
          <path
            d="M17.4 5.2L18.3 7.7L20.8 8.6L18.3 9.5L17.4 12.0L16.5 9.5L14.0 8.6L16.5 7.7Z"
            fill="#60A5FA"
          />
        </svg>
      );

    case 'xai':
      return (
        <svg {...baseProps} fill="currentColor">
          <title>{title}</title>
          <path d="M4.2 19.5L16.8 4.5h3.4L7.6 19.5H4.2Z" />
          <path d="M4.2 4.5h3.9l3.5 4.8-2 2.3-5.4-7.1Z" />
          <path d="M14.2 12.6l2-2.3 3.6 9.2h-3.9l-1.7-6.9Z" />
        </svg>
      );

    case 'cohere':
      return (
        <svg {...baseProps} fill="none">
          <title>{title}</title>
          <rect x="3.2" y="4.2" width="14.8" height="6.4" rx="3.2" fill="#45B08C" />
          <rect x="3.2" y="12.6" width="7.4" height="7.2" rx="3.6" fill="#FF7759" />
          <rect x="12.4" y="12.6" width="8.4" height="7.2" rx="3.6" fill="#C88AE6" />
        </svg>
      );

    case 'huggingface':
      return (
        <svg {...baseProps} fill="none">
          <title>{title}</title>
          <circle cx="12" cy="11.4" r="8.2" fill="#FFD21E" />
          <circle cx="9.2" cy="10.0" r="1.15" fill="#1F2937" />
          <circle cx="14.8" cy="10.0" r="1.15" fill="#1F2937" />
          <circle cx="7.0" cy="12.1" r="1.1" fill="#F97316" fillOpacity="0.65" />
          <circle cx="17.0" cy="12.1" r="1.1" fill="#F97316" fillOpacity="0.65" />
          <path
            d="M8.6 13.3C9.6 15.5 14.4 15.5 15.4 13.3"
            stroke="#1F2937"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <path
            d="M3.9 16.0c-.7-1.7 1.2-2.7 2.8-1.5l1.4 1.5c.7.9 0 2.6-1.4 2.8-1.5.2-2.4-1.2-2.8-2.8Z"
            fill="#FFD21E"
            stroke="#B45309"
            strokeWidth="0.95"
          />
          <path
            d="M20.1 16.0c.7-1.7-1.2-2.7-2.8-1.5l-1.4 1.5c-.7.9 0 2.6 1.4 2.8 1.5.2 2.4-1.2 2.8-2.8Z"
            fill="#FFD21E"
            stroke="#B45309"
            strokeWidth="0.95"
          />
        </svg>
      );

    case 'perplexity':
      return (
        <svg {...baseProps} fill="none">
          <title>{title}</title>
          <path
            d="M12 3v18M6.5 4.2L12 9.5l5.5-5.3M6.5 4.2v5.3H4.5v6h2v4.3L12 14.5l5.5 5.3v-4.3h2v-6h-2V4.2M4.5 9.5h15"
            stroke="#22B8CF"
            strokeWidth="1.65"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case 'zhipu':
      return (
        <svg {...baseProps} fill="none">
          <title>{title}</title>
          <path
            d="M4.5 5.2h15v3.6L9.8 15.4h9.7v3.4h-15v-3.6l9.7-6.6H4.5V5.2Z"
            fill="#3B66F5"
          />
        </svg>
      );

    case 'minimax':
      return (
        <svg {...baseProps} fill="none">
          <title>{title}</title>
          <rect x="3.2" y="8.5" width="2.4" height="7" rx="1.2" fill="#FF6B57" />
          <rect x="7.0" y="5.0" width="2.4" height="14" rx="1.2" fill="#F23F5D" />
          <rect x="10.8" y="7.2" width="2.4" height="9.6" rx="1.2" fill="#E11D48" />
          <rect x="14.6" y="5.0" width="2.4" height="14" rx="1.2" fill="#F23F5D" />
          <rect x="18.4" y="8.5" width="2.4" height="7" rx="1.2" fill="#FF6B57" />
        </svg>
      );

    case 'ibm':
      return (
        <svg {...baseProps} fill="none">
          <title>{title}</title>
          <rect x="8.5" y="4.2" width="7.0" height="2.2" rx="1" fill="#3B82F6" />
          <rect x="5.2" y="7.6" width="13.6" height="2.2" rx="1" fill="#3B82F6" />
          <rect x="3.5" y="11.0" width="17.0" height="2.2" rx="1" fill="#2563EB" />
          <rect x="5.2" y="14.4" width="13.6" height="2.2" rx="1" fill="#3B82F6" />
          <rect x="8.5" y="17.8" width="7.0" height="2.2" rx="1" fill="#3B82F6" />
        </svg>
      );

    case 'yi':
      return (
        <svg {...baseProps} fill="none">
          <title>{title}</title>
          <rect
            x="3.6"
            y="5.5"
            width="8.4"
            height="13"
            rx="4.2"
            stroke="#10B981"
            strokeWidth="2.4"
          />
          <path
            d="M15.8 7.8L18.2 5.5v13"
            stroke="#10B981"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case 'allenai':
      return (
        <svg {...baseProps} fill="none">
          <title>{title}</title>
          <path
            d="M12 3.8L20.2 19.2h-3.8l-1.8-3.6H9.4l-1.8 3.6H3.8L12 3.8Zm0 5.6-1.6 3.4h3.2L12 9.4Z"
            fill="#F0529C"
            fillRule="evenodd"
          />
        </svg>
      );

    case 'nous':
      return (
        <svg {...baseProps} fill="none">
          <title>{title}</title>
          <path d="M12 3.5L15.2 12L12 20.5L8.8 12Z" fill="#EAB308" />
          <path d="M8.2 11.2L2.8 7.5L4.4 12.2L2.8 15.5L8.2 13.2Z" fill="#FACC15" />
          <path d="M15.8 11.2L21.2 7.5L19.6 12.2L21.2 15.5L15.8 13.2Z" fill="#FACC15" />
        </svg>
      );

    case 'ollama':
      return (
        <svg {...baseProps} fill="none">
          <title>{title}</title>
          <path
            d="M7.5 10.2V5.4c0-1.4 2.1-1.4 2.3.2l.5 2.6h3.4l.5-2.6c.2-1.6 2.3-1.6 2.3-.2v4.8c1.7 1 2.5 2.8 2.1 5-.5 2.6-3.2 4.4-6.6 4.4s-6.1-1.8-6.6-4.4c-.4-2.2.4-4 2.1-5Z"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="9.6" cy="13.2" r="1.05" fill="currentColor" />
          <circle cx="14.4" cy="13.2" r="1.05" fill="currentColor" />
          <path
            d="M11.1 15.6Q12 16.5 12.9 15.6"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </svg>
      );

    case 'apple':
      return (
        <svg {...baseProps} fill="currentColor">
          <title>{title}</title>
          <path d="M12.4 6.2c.1-1.9 1.6-3.3 3.4-3.4.1 1.9-1.5 3.4-3.4 3.4Z" />
          <path d="M16.8 12.5c0-2 1.6-3 1.7-3.1-1-1.4-2.5-1.6-3.1-1.6-1.3-.1-2.5.8-3.2.8-.7 0-1.7-.8-2.8-.8-1.5 0-3 .9-3.8 2.3-1.6 2.8-.4 7 1.1 9.2.8 1.1 1.7 2.3 2.9 2.2 1.1 0 1.6-.7 2.9-.7 1.3 0 1.7.7 2.9.7 1.3 0 2.1-1.1 2.8-2.2.9-1.3 1.3-2.5 1.3-2.6 0-.1-2.7-1.1-2.7-4.2Z" />
        </svg>
      );

    case 'amazon':
      return (
        <svg {...baseProps} fill="none">
          <title>{title}</title>
          <path
            d="M12 4.2L13.1 6.9L15.8 8.0L13.1 9.1L12 11.8L10.9 9.1L8.2 8.0L10.9 6.9Z"
            fill="#FF9900"
          />
          <path
            d="M4.2 14.4c4.2 3.8 10.8 4 15 .6"
            stroke="#FF9900"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
          <path
            d="M16.8 13.9l3.4.3-1.3 3.2"
            stroke="#FF9900"
            strokeWidth="2.0"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case 'inkling':
      return (
        <svg {...baseProps} fill="none">
          <title>{title}</title>
          <path
            d="M12 2.5C8.5 6.8 6 10.1 6 13.7A6 6 0 0 0 12 19.7a6 6 0 0 0 6-6c0-3.6-2.5-6.9-6-11.2Z"
            fill="#14B8A6"
          />
          <path
            d="M9.5 13.5c.8-1.5 1.8-2.3 2.5-2.3.7 0 1.7.8 2.5 2.3a2.8 2.8 0 0 1-5 0Z"
            fill="#FFFFFF"
            fillOpacity="0.88"
          />
        </svg>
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
