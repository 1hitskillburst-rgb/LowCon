import React, { useEffect, useMemo, useRef, useState } from 'react';
import katex from 'katex';
import { copyTextToClipboard } from '../../core/clipboard';
import { FileTypeIcon } from './FileTypeIcon';
import hljs from 'highlight.js/lib/common';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  Flame,
  ImageOff,
  Info,
  Lightbulb,
} from 'lucide-react';
import {
  parseInlineTokens,
  parseMarkdownBlocks,
  tokenizeMathSegments,
  type CalloutKind,
  type InlineToken,
  type ListBlock,
  type MarkdownBlock,
  type ParseMarkdownOptions,
} from '../../core/markdown';

interface MarkdownMessageProps {
  content: string;
  compact?: boolean;
  latexEnabled?: boolean;
}

const CALLOUT_STYLES: Record<
  CalloutKind,
  { border: string; bg: string; title: string; icon: React.ReactNode }
> = {
  note: {
    border: 'border-[var(--lc-callout-note)]',
    bg: 'bg-[var(--lc-callout-note)]/10',
    title: 'text-[var(--lc-callout-note)]',
    icon: <Info className="h-3.5 w-3.5 shrink-0" />,
  },
  tip: {
    border: 'border-[var(--lc-callout-tip)]',
    bg: 'bg-[var(--lc-callout-tip)]/10',
    title: 'text-[var(--lc-callout-tip)]',
    icon: <Lightbulb className="h-3.5 w-3.5 shrink-0" />,
  },
  important: {
    border: 'border-[var(--lc-callout-important)]',
    bg: 'bg-[var(--lc-callout-important)]/10',
    title: 'text-[var(--lc-callout-important)]',
    icon: <AlertCircle className="h-3.5 w-3.5 shrink-0" />,
  },
  warning: {
    border: 'border-[var(--lc-callout-warning)]',
    bg: 'bg-[var(--lc-callout-warning)]/10',
    title: 'text-[var(--lc-callout-warning)]',
    icon: <AlertTriangle className="h-3.5 w-3.5 shrink-0" />,
  },
  caution: {
    border: 'border-[var(--lc-callout-caution)]',
    bg: 'bg-[var(--lc-callout-caution)]/10',
    title: 'text-[var(--lc-callout-caution)]',
    icon: <Flame className="h-3.5 w-3.5 shrink-0" />,
  },
};

function renderKatexHtml(expr: string, displayMode: boolean): string {
  return katex.renderToString(expr, {
    displayMode,
    throwOnError: false,
    strict: false,
    trust: false,
    maxExpand: 100,
    maxSize: 50,
    output: 'htmlAndMathml',
  });
}

export function highlightCodeHtml(code: string, lang: string): { html: string; detectedLang: string } {
  const normalizedLang = lang.trim().toLowerCase();
  if (normalizedLang && hljs.getLanguage(normalizedLang)) {
    const result = hljs.highlight(code, { language: normalizedLang, ignoreIllegals: true });
    return { html: result.value, detectedLang: normalizedLang };
  }
  if (!normalizedLang && code.trim().length >= 12) {
    const auto = hljs.highlightAuto(code);
    return { html: auto.value, detectedLang: auto.language ?? 'text' };
  }
  const escaped = code
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return { html: escaped, detectedLang: normalizedLang || 'text' };
}

const CodeBlockView: React.FC<{ lang: string; code: string; closed: boolean; compact?: boolean }> = ({
  lang,
  code,
  closed,
  compact,
}) => {
  const [copied, setCopied] = useState(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { html, detectedLang } = useMemo(() => highlightCodeHtml(code, lang), [code, lang]);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, []);

  const handleCopyCode = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const ok = await copyTextToClipboard(code);
    if (!ok) return;
    setCopied(true);
    if (copiedTimerRef.current) {
      clearTimeout(copiedTimerRef.current);
    }
    copiedTimerRef.current = setTimeout(() => {
      setCopied(false);
      copiedTimerRef.current = null;
    }, 1400);
  };

  return (
    <div className="my-2 overflow-hidden rounded-[8px] border border-[var(--lc-code-border)] bg-[var(--lc-code-bg)] text-[var(--lc-code-text)]">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--lc-code-border)] bg-[var(--lc-code-header)] px-3 py-1.5">
        <div className="flex items-center gap-2">
          <FileTypeIcon language={detectedLang} size={14} />
          <span className="font-mono text-[11.5px] font-semibold tracking-wide text-[var(--lc-code-mute)] uppercase">
            {detectedLang}
          </span>
          {!closed && (
            <span className="rounded bg-[var(--lc-accent)]/15 px-1.5 py-0.5 text-[10px] font-medium text-[var(--lc-accent)]">
              streaming
            </span>
          )}
        </div>
        <button
          type="button"
          data-testid="code-block-copy"
          aria-label="Copy code"
          title="Copy code"
          onClick={(e) => void handleCopyCode(e)}
          className="inline-flex items-center gap-1 rounded-[5px] px-2 py-0.5 text-[11.5px] text-[var(--lc-code-mute)] transition-colors hover:bg-[var(--lc-hover)] hover:text-[var(--lc-code-text)]"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-[var(--lc-success)]" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre
        className={`overflow-x-auto px-3.5 py-3 font-mono leading-relaxed ${
          compact
            ? 'text-[length:calc(12px*var(--lc-font-scale,1))]'
            : 'text-[length:calc(13px*var(--lc-font-scale,1))]'
        }`}
      >
        <code className="hljs" dangerouslySetInnerHTML={{ __html: html }} />
      </pre>
    </div>
  );
};

const MATH_BLOCK_CLASS =
  'my-2 block overflow-x-auto rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3.5 py-2.5 text-center text-[var(--lc-surf-ink)]';

function renderInlineTokens(
  tokens: InlineToken[],
  keyPrefix: string,
  options?: ParseMarkdownOptions,
): React.ReactNode[] {
  return tokens.map((token, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (token.type) {
      case 'text':
        return <React.Fragment key={key}>{token.text}</React.Fragment>;
      case 'br':
        return <br key={key} />;
      case 'code':
        return (
          <code
            key={key}
            className="rounded-[4px] border border-[var(--lc-line)] bg-[var(--lc-inline-code-bg)] px-1.5 py-[1px] font-mono text-[0.88em] text-[var(--lc-ink)]"
          >
            {token.code}
          </code>
        );
      case 'math':
        return token.display ? (
          <span
            key={key}
            data-testid="math-block"
            className={MATH_BLOCK_CLASS}
            dangerouslySetInnerHTML={{ __html: renderKatexHtml(token.expr, true) }}
          />
        ) : (
          <span
            key={key}
            className="align-baseline"
            dangerouslySetInnerHTML={{ __html: renderKatexHtml(token.expr, false) }}
          />
        );
      case 'bold':
        return (
          <strong key={key} className="font-semibold text-[var(--lc-ink)]">
            {renderInlineTokens(token.children, key, options)}
          </strong>
        );
      case 'italic':
        return (
          <em key={key} className="italic">
            {renderInlineTokens(token.children, key, options)}
          </em>
        );
      case 'bold_italic':
        return (
          <strong key={key} className="font-semibold italic text-[var(--lc-ink)]">
            {renderInlineTokens(token.children, key, options)}
          </strong>
        );
      case 'strike':
        return (
          <del key={key} className="text-[var(--lc-mute)] line-through">
            {renderInlineTokens(token.children, key, options)}
          </del>
        );
      case 'kbd':
        return (
          <kbd
            key={key}
            className="rounded-[4px] border border-[var(--lc-line)] bg-[var(--lc-bg)] px-1.5 py-0.5 font-mono text-[0.82em] font-semibold text-[var(--lc-ink)] shadow-[0_1px_0_var(--lc-line)]"
          >
            {token.text}
          </kbd>
        );
      case 'link':
        return (
          <a
            key={key}
            href={token.href}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-[var(--lc-accent)] underline decoration-[var(--lc-accent)]/40 underline-offset-2 hover:decoration-[var(--lc-accent)]"
          >
            {renderInlineTokens(token.label, key, options)}
          </a>
        );
      case 'image':
        if (token.isInlineSafe) {
          return (
            <img
              key={key}
              src={token.src}
              alt={token.alt}
              className="my-1.5 inline-block max-h-80 max-w-full rounded-[6px] border border-[var(--lc-line)]"
            />
          );
        }
        return (
          <a
            key={key}
            href={token.src}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="blocked-remote-image"
            title={`External image blocked to protect local privacy: ${token.src}`}
            className="my-0.5 inline-flex items-center gap-1.5 rounded-[5px] border border-[var(--lc-line)] bg-[var(--lc-panel)] px-2 py-0.5 text-[12px] font-medium text-[var(--lc-panel-ink2)] hover:border-[var(--lc-accent)] hover:text-[var(--lc-panel-ink)]"
          >
            <ImageOff className="h-3 w-3 shrink-0 text-[var(--lc-panel-mute)]" />
            <span>External image blocked{token.alt ? `: ${token.alt}` : ''}</span>
            <ExternalLink className="h-3 w-3 shrink-0 text-[var(--lc-panel-mute)]" />
          </a>
        );
    }
  });
}

function renderInline(
  text: string,
  keyPrefix: string,
  options?: ParseMarkdownOptions,
): React.ReactNode {
  return renderInlineTokens(parseInlineTokens(text, options), keyPrefix, options);
}

const HEADING_CLASSES: Record<1 | 2 | 3 | 4 | 5 | 6, string> = {
  1: 'mt-3 mb-1.5 text-[length:calc(21px*var(--lc-font-scale,1))] font-bold tracking-tight text-[var(--lc-ink)]',
  2: 'mt-3 mb-1.5 text-[length:calc(18px*var(--lc-font-scale,1))] font-bold tracking-tight text-[var(--lc-ink)]',
  3: 'mt-2.5 mb-1 text-[length:calc(16px*var(--lc-font-scale,1))] font-semibold text-[var(--lc-ink)]',
  4: 'mt-2 mb-1 text-[length:calc(15px*var(--lc-font-scale,1))] font-semibold text-[var(--lc-ink)]',
  5: 'mt-2 mb-1 text-[length:calc(14px*var(--lc-font-scale,1))] font-semibold text-[var(--lc-ink2)]',
  6: 'mt-2 mb-1 text-[length:calc(13px*var(--lc-font-scale,1))] font-semibold uppercase tracking-wide text-[var(--lc-ink2)]',
};

const ALIGN_CLASS: Record<'left' | 'center' | 'right', string> = {
  left: 'text-left',
  center: 'text-center',
  right: 'text-right',
};

function renderList(
  list: ListBlock,
  keyPrefix: string,
  options?: ParseMarkdownOptions,
): React.ReactNode {
  const Tag = list.ordered ? 'ol' : 'ul';
  const listClass = list.ordered
    ? 'list-decimal space-y-1 pl-6'
    : 'list-disc space-y-1 pl-5';

  return (
    <Tag key={keyPrefix} start={list.ordered ? list.start : undefined} className={listClass}>
      {list.items.map((item, idx) => {
        const itemKey = `${keyPrefix}-li-${idx}`;
        const hasCheckbox = typeof item.checked === 'boolean';
        return (
          <li key={itemKey} className={hasCheckbox ? 'list-none -ml-4 flex items-start gap-2' : ''}>
            {hasCheckbox && (
              <input
                type="checkbox"
                checked={item.checked}
                readOnly
                aria-label={item.checked ? 'Completed item' : 'Incomplete item'}
                className="mt-1 h-3.5 w-3.5 shrink-0 rounded border-[var(--lc-line)] accent-[var(--lc-accent)]"
              />
            )}
            <div className="min-w-0 flex-1 space-y-1">
              <div>{renderInline(item.text, itemKey, options)}</div>
              {item.children?.map((child, childIdx) =>
                renderList(child, `${itemKey}-child-${childIdx}`, options),
              )}
            </div>
          </li>
        );
      })}
    </Tag>
  );
}

function renderBlocks(
  blocks: MarkdownBlock[],
  keyPrefix: string,
  compact?: boolean,
  options?: ParseMarkdownOptions,
): React.ReactNode {
  return blocks.map((block, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (block.type) {
      case 'heading': {
        const HeadingTag = `h${block.depth}` as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
        return (
          <HeadingTag key={key} className={HEADING_CLASSES[block.depth]}>
            {renderInline(block.text, key, options)}
          </HeadingTag>
        );
      }
      case 'code':
        return (
          <CodeBlockView
            key={key}
            lang={block.lang}
            code={block.code}
            closed={block.closed}
            compact={compact}
          />
        );
      case 'math':
        return (
          <div
            key={key}
            data-testid="math-block"
            className={MATH_BLOCK_CLASS}
            dangerouslySetInnerHTML={{ __html: renderKatexHtml(block.expr, true) }}
          />
        );
      case 'hr':
        return <hr key={key} className="my-3 border-t border-[var(--lc-line)]" />;
      case 'blockquote':
        return (
          <blockquote
            key={key}
            className="my-2 space-y-1.5 border-l-[3px] border-[var(--lc-line)] pl-3.5 text-[var(--lc-ink2)]"
          >
            {renderBlocks(block.blocks, key, compact, options)}
          </blockquote>
        );
      case 'callout': {
        const style = CALLOUT_STYLES[block.kind];
        return (
          <div
            key={key}
            className={`my-2 rounded-[8px] border-l-[3px] ${style.border} ${style.bg} px-3.5 py-2.5`}
          >
            <div className={`mb-1 flex items-center gap-1.5 text-[12.5px] font-semibold ${style.title}`}>
              {style.icon}
              <span>{block.title}</span>
            </div>
            <div className="space-y-1.5 text-[length:calc(14px*var(--lc-font-scale,1))] text-[var(--lc-ink)]">
              {renderBlocks(block.blocks, key, compact, options)}
            </div>
          </div>
        );
      }
      case 'table':
        return (
          <div key={key} className="my-2 overflow-x-auto rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)]">
            <table className="w-full border-collapse text-left text-[length:calc(13.5px*var(--lc-font-scale,1))]">
              <thead className="border-b border-[var(--lc-surf-line)] bg-[var(--lc-panel)]">
                <tr>
                  {block.headers.map((header, hIdx) => {
                    const align = block.alignments[hIdx];
                    return (
                      <th
                        key={`${key}-th-${hIdx}`}
                        className={`px-3 py-2 font-semibold text-[var(--lc-panel-ink)] ${
                          align ? ALIGN_CLASS[align] : 'text-left'
                        }`}
                      >
                        {renderInline(header, `${key}-th-${hIdx}`, options)}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--lc-surf-line)]">
                {block.rows.map((row, rIdx) => (
                  <tr key={`${key}-tr-${rIdx}`} className="hover:bg-[var(--lc-surf-hover)]/45">
                    {row.map((cell, cIdx) => {
                      const align = block.alignments[cIdx];
                      return (
                        <td
                          key={`${key}-td-${rIdx}-${cIdx}`}
                          className={`px-3 py-2 text-[var(--lc-surf-ink)] ${
                            align ? ALIGN_CLASS[align] : 'text-left'
                          }`}
                        >
                          {renderInline(cell, `${key}-td-${rIdx}-${cIdx}`, options)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      case 'list':
        return renderList(block, key, options);
      case 'details':
        return (
          <details
            key={key}
            className="my-2 rounded-[8px] border border-[var(--lc-surf-line)] bg-[var(--lc-surface)] px-3.5 py-2 text-[var(--lc-surf-ink)]"
          >
            <summary className="cursor-pointer text-[13.5px] font-semibold text-[var(--lc-surf-ink)]">
              {renderInline(block.summary, `${key}-summary`, options)}
            </summary>
            <div className="mt-2 space-y-2 border-t border-[var(--lc-surf-line)] pt-2 text-[length:calc(14px*var(--lc-font-scale,1))]">
              {renderBlocks(block.blocks, `${key}-body`, compact, options)}
            </div>
          </details>
        );
      case 'paragraph':
        return (
          <p key={key} className="leading-relaxed">
            {renderInline(block.text, key, options)}
          </p>
        );
    }
  });
}

export const PromptMathText: React.FC<{ content: string; latexEnabled?: boolean }> = React.memo(({
  content,
  latexEnabled = true,
}) => {
  const segments = useMemo(
    () => (latexEnabled ? tokenizeMathSegments(content) : null),
    [content, latexEnabled],
  );

  if (!segments || segments.every((seg) => seg.type === 'text')) {
    return <>{content}</>;
  }

  return (
    <>
      {segments.map((seg, idx) => {
        if (seg.type === 'text') {
          return <React.Fragment key={idx}>{seg.text}</React.Fragment>;
        }
        return seg.display ? (
          <span
            key={idx}
            data-testid="math-block"
            className={MATH_BLOCK_CLASS}
            dangerouslySetInnerHTML={{ __html: renderKatexHtml(seg.expr, true) }}
          />
        ) : (
          <span
            key={idx}
            className="align-baseline"
            dangerouslySetInnerHTML={{ __html: renderKatexHtml(seg.expr, false) }}
          />
        );
      })}
    </>
  );
});

export const MarkdownMessage: React.FC<MarkdownMessageProps> = React.memo(({
  content,
  compact,
  latexEnabled = true,
}) => {
  const parseOptions = useMemo<ParseMarkdownOptions>(
    () => ({ latex: latexEnabled }),
    [latexEnabled],
  );
  const blocks = useMemo(() => parseMarkdownBlocks(content, parseOptions), [content, parseOptions]);

  return (
    <div
      data-testid={compact ? 'markdown-compact' : 'markdown-message'}
      className={
        compact
          ? 'space-y-2 text-[length:calc(12.5px*var(--lc-font-scale,1))] leading-relaxed break-words text-[var(--lc-ink2)]'
          : 'space-y-2.5 text-[length:calc(15.5px*var(--lc-font-scale,1))] leading-relaxed break-words text-[var(--lc-ink)]'
      }
    >
      {renderBlocks(blocks, 'md', compact, parseOptions)}
    </div>
  );
});
