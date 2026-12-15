import React from 'react';

export type FileTypeKind =
  | 'python'
  | 'rust'
  | 'typescript'
  | 'react'
  | 'javascript'
  | 'html'
  | 'css'
  | 'scss'
  | 'json'
  | 'markdown'
  | 'shell'
  | 'go'
  | 'c'
  | 'cpp'
  | 'java'
  | 'sql'
  | 'docker'
  | 'git'
  | 'config'
  | 'svg'
  | 'csv'
  | 'pdf'
  | 'word'
  | 'excel'
  | 'slides'
  | 'epub'
  | 'xml'
  | 'archive'
  | 'image'
  | 'text';

const EXT_TO_KIND: Record<string, FileTypeKind> = {
  py: 'python',
  pyw: 'python',
  pyi: 'python',
  ipynb: 'python',
  rs: 'rust',
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'react',
  jsx: 'react',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  html: 'html',
  htm: 'html',
  vue: 'html',
  svelte: 'html',
  astro: 'html',
  xml: 'xml',
  plist: 'xml',
  css: 'css',
  scss: 'scss',
  sass: 'scss',
  less: 'css',
  json: 'json',
  jsonc: 'json',
  jsonl: 'json',
  ndjson: 'json',
  md: 'markdown',
  markdown: 'markdown',
  mdx: 'markdown',
  rst: 'markdown',
  adoc: 'markdown',
  org: 'markdown',
  tex: 'markdown',
  bib: 'markdown',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  fish: 'shell',
  ps1: 'shell',
  psm1: 'shell',
  bat: 'shell',
  cmd: 'shell',
  go: 'go',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  hh: 'cpp',
  java: 'java',
  kt: 'java',
  kts: 'java',
  scala: 'java',
  sql: 'sql',
  sqlite: 'sql',
  db: 'sql',
  prisma: 'sql',
  yaml: 'config',
  yml: 'config',
  toml: 'config',
  ini: 'config',
  conf: 'config',
  cfg: 'config',
  env: 'config',
  properties: 'config',
  editorconfig: 'config',
  tf: 'config',
  hcl: 'config',
  graphql: 'json',
  gql: 'json',
  proto: 'config',
  svg: 'svg',
  csv: 'csv',
  tsv: 'csv',
  pdf: 'pdf',
  docx: 'word',
  docm: 'word',
  dotx: 'word',
  dotm: 'word',
  doc: 'word',
  odt: 'word',
  fodt: 'word',
  rtf: 'word',
  xlsx: 'excel',
  xlsm: 'excel',
  xltx: 'excel',
  xltm: 'excel',
  xls: 'excel',
  ods: 'excel',
  fods: 'excel',
  pptx: 'slides',
  pptm: 'slides',
  potx: 'slides',
  ppsx: 'slides',
  ppt: 'slides',
  odp: 'slides',
  fodp: 'slides',
  epub: 'epub',
  zip: 'archive',
  tar: 'archive',
  gz: 'archive',
  tgz: 'archive',
  jar: 'archive',
  war: 'archive',
  whl: 'archive',
  vsix: 'archive',
  crx: 'archive',
  cbz: 'archive',
  xpi: 'archive',
  kmz: 'archive',
  eml: 'text',
  mht: 'html',
  mhtml: 'html',
  xhtml: 'html',
  rss: 'xml',
  atom: 'xml',
  opml: 'xml',
  ics: 'text',
  vcf: 'text',
  diff: 'git',
  patch: 'git',
  srt: 'text',
  vtt: 'text',
  ass: 'text',
  ssa: 'text',
  lrc: 'text',
  png: 'image',
  jpg: 'image',
  jpeg: 'image',
  jfif: 'image',
  webp: 'image',
  gif: 'image',
  bmp: 'image',
  avif: 'image',
  apng: 'image',
  ico: 'image',
  tif: 'image',
  tiff: 'image',
};

const LANG_TO_KIND: Record<string, FileTypeKind> = {
  python: 'python',
  py: 'python',
  rust: 'rust',
  rs: 'rust',
  typescript: 'typescript',
  ts: 'typescript',
  tsx: 'react',
  jsx: 'react',
  react: 'react',
  javascript: 'javascript',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  html: 'html',
  xml: 'html',
  css: 'css',
  scss: 'scss',
  sass: 'scss',
  json: 'json',
  jsonc: 'json',
  markdown: 'markdown',
  md: 'markdown',
  bash: 'shell',
  sh: 'shell',
  shell: 'shell',
  zsh: 'shell',
  powershell: 'shell',
  ps1: 'shell',
  bat: 'shell',
  go: 'go',
  golang: 'go',
  c: 'c',
  cpp: 'cpp',
  'c++': 'cpp',
  java: 'java',
  sql: 'sql',
  sqlite: 'sql',
  dockerfile: 'docker',
  docker: 'docker',
  yaml: 'config',
  yml: 'config',
  toml: 'config',
  ini: 'config',
  svg: 'svg',
  csv: 'csv',
  tsv: 'csv',
};

/** Maps a filename, extension, or fenced language tag to a visual file-type logo kind. */
export function resolveFileTypeKind(params: {
  filename?: string;
  extension?: string;
  language?: string;
}): FileTypeKind {
  const baseName = (params.filename ?? '').trim().split(/[\\/]/).pop()?.toLowerCase() ?? '';
  if (baseName) {
    if (baseName === 'dockerfile' || baseName.endsWith('.dockerfile')) return 'docker';
    if (baseName === 'cargo.toml' || baseName === 'cargo.lock') return 'rust';
    if (baseName === 'go.mod' || baseName === 'go.sum') return 'go';
    if (baseName.startsWith('.git')) return 'git';
    if (baseName === '.env' || baseName.startsWith('.env.')) return 'config';
    const dotIdx = baseName.lastIndexOf('.');
    if (dotIdx > 0 && dotIdx < baseName.length - 1) {
      const ext = baseName.slice(dotIdx + 1);
      if (EXT_TO_KIND[ext]) return EXT_TO_KIND[ext];
    }
  }

  const explicitExt = (params.extension ?? '').trim().replace(/^\./, '').toLowerCase();
  if (explicitExt && EXT_TO_KIND[explicitExt]) {
    return EXT_TO_KIND[explicitExt];
  }

  const lang = (params.language ?? '').trim().toLowerCase();
  if (lang && LANG_TO_KIND[lang]) {
    return LANG_TO_KIND[lang];
  }

  return 'text';
}

interface FileTypeIconProps {
  filename?: string;
  extension?: string;
  language?: string;
  size?: number;
  className?: string;
}

export const FileTypeIcon: React.FC<FileTypeIconProps> = ({
  filename,
  extension,
  language,
  size = 16,
  className = '',
}) => {
  const kind = resolveFileTypeKind({ filename, extension, language });
  const sharedProps = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    'aria-hidden': true as const,
    'data-testid': `file-type-icon-${kind}`,
    className: `shrink-0 ${className}`.trim(),
  };

  switch (kind) {
    case 'python':
      return (
        <svg {...sharedProps}>
          {/* Blue upper snake */}
          <path
            d="M11.9 2.2c-4.7 0-4.4 2-4.4 2v2.1h4.5v.7H5.7s-3-.3-3 4.4 2.6 4.5 2.6 4.5h1.6v-2.2s-.1-2.6 2.5-2.6h4.4s2.4 0 2.4-2.3V4.6s.4-2.4-4.3-2.4z"
            fill="#3776AB"
          />
          <circle cx="9.6" cy="4.4" r="0.85" fill="#FFFFFF" />
          {/* Yellow lower snake */}
          <path
            d="M12.1 21.8c4.7 0 4.4-2 4.4-2v-2.1H12v-.7h6.3s3 .3 3-4.4-2.6-4.5-2.6-4.5h-1.6v2.2s.1 2.6-2.5 2.6h-4.4s-2.4 0-2.4 2.3v4.2s-.4 2.4 4.3 2.4z"
            fill="#FFD43B"
          />
          <circle cx="14.4" cy="19.6" r="0.85" fill="#FFFFFF" />
        </svg>
      );

    case 'rust':
      return (
        <svg {...sharedProps}>
          {/* Rust cogwheel ring */}
          <path
            d="M12 2.4l1.3 1.7 2-.5.6 2 2 .3-.1 2.1 1.7 1.1-.9 1.9 1.1 1.7-1.6 1.3.3 2.1-2 .6-.4 2.1-2.1-.2-1.1 1.7-1.9-.9-1.9.9-1.1-1.7-2.1.2-.4-2.1-2-.6.3-2.1-1.6-1.3 1.1-1.7-.9-1.9 1.7-1.1-.1-2.1 2-.3.6-2 2 .5L12 2.4z"
            fill="#CE422B"
          />
          <circle cx="12" cy="12" r="5.9" fill="#FFFFFF" fillOpacity="0.16" />
          {/* Crisp R emblem */}
          <path
            d="M8.6 16.5V7.5h4.1c1.7 0 2.8.9 2.8 2.4 0 1.1-.6 1.9-1.6 2.2l1.9 4.4h-2.1l-1.7-4h-1.5v4H8.6zm1.9-5.6h2c.7 0 1.2-.4 1.2-1s-.5-1-1.2-1h-2v2z"
            fill="#FFFFFF"
          />
        </svg>
      );

    case 'typescript':
      return (
        <svg {...sharedProps}>
          <rect x="2.2" y="2.2" width="19.6" height="19.6" rx="3.2" fill="#3178C6" />
          <path
            d="M11.6 11.7H9.3v6.8H7.4v-6.8H5.1V10h6.5v1.7zm6.7 4.7c0 1.4-1.1 2.3-2.9 2.3-1.2 0-2.3-.4-3-.9l.7-1.5c.6.4 1.4.8 2.2.8.7 0 1.1-.2 1.1-.6 0-.4-.3-.6-1.2-.9-1.4-.5-2.5-1.1-2.5-2.5 0-1.4 1.1-2.4 2.9-2.4 1.1 0 2 .3 2.6.7l-.7 1.4c-.5-.3-1.2-.6-1.9-.6-.6 0-1 .2-1 .6 0 .4.4.6 1.3.9 1.5.5 2.4 1.1 2.4 2.7z"
            fill="#FFFFFF"
          />
        </svg>
      );

    case 'react':
      return (
        <svg {...sharedProps}>
          <circle cx="12" cy="12" r="2.1" fill="#0EA5E9" />
          <ellipse cx="12" cy="12" rx="9.2" ry="3.7" stroke="#0EA5E9" strokeWidth="1.5" />
          <ellipse
            cx="12"
            cy="12"
            rx="9.2"
            ry="3.7"
            transform="rotate(60 12 12)"
            stroke="#0EA5E9"
            strokeWidth="1.5"
          />
          <ellipse
            cx="12"
            cy="12"
            rx="9.2"
            ry="3.7"
            transform="rotate(120 12 12)"
            stroke="#0EA5E9"
            strokeWidth="1.5"
          />
        </svg>
      );

    case 'javascript':
      return (
        <svg {...sharedProps}>
          <rect x="2.2" y="2.2" width="19.6" height="19.6" rx="3.2" fill="#F7DF1E" />
          <path
            d="M11.1 15.8c0 1.9-1.1 2.9-2.8 2.9-1 0-1.9-.4-2.4-1.1l1.3-1c.3.4.6.6 1 .6.5 0 .8-.3.8-1V10h2.1v5.8zm7.2.6c0 1.5-1.2 2.3-3 2.3-1.4 0-2.4-.5-3.1-1.3l1.2-1.2c.5.6 1.1.9 1.9.9.7 0 1.1-.3 1.1-.7 0-.5-.4-.7-1.4-1-1.4-.4-2.5-1-2.5-2.5 0-1.4 1.1-2.4 2.8-2.4 1.2 0 2.1.4 2.8 1.1l-1.1 1.2c-.4-.4-1-.7-1.6-.7-.6 0-1 .2-1 .6 0 .4.4.6 1.4.9 1.5.5 2.5 1.1 2.5 2.8z"
            fill="#1E293B"
          />
        </svg>
      );

    case 'html':
      return (
        <svg {...sharedProps}>
          <path d="M3.5 3l1.5 16.5L12 21.5l7-2L20.5 3h-17z" fill="#E34F26" />
          <path d="M12 4.4v15.6l5.6-1.6L18.9 4.4H12z" fill="#EF652A" />
          <path
            d="M7.3 7.3h9.4l-.2 2.1H9.5l.2 2.1h6.6l-.5 5.4-3.8 1.1-3.8-1.1-.3-2.9h2.1l.1 1.4 1.9.5 1.9-.5.2-2.2H7.9L7.3 7.3z"
            fill="#FFFFFF"
          />
        </svg>
      );

    case 'css':
    case 'scss':
      return (
        <svg {...sharedProps}>
          <path
            d="M3.5 3l1.5 16.5L12 21.5l7-2L20.5 3h-17z"
            fill={kind === 'scss' ? '#DB2777' : '#2563EB'}
          />
          <path
            d="M12 4.4v15.6l5.6-1.6L18.9 4.4H12z"
            fill={kind === 'scss' ? '#EC4899' : '#3B82F6'}
          />
          <path
            d="M7.5 7.4h9l-.3 2.1H9.6l.2 2h6.1l-.5 5.3-3.4 1-3.4-1-.2-2.5h2l.1 1.1 1.5.4 1.5-.4.2-1.9H8l-.5-6.1z"
            fill="#FFFFFF"
          />
        </svg>
      );

    case 'json':
      return (
        <svg {...sharedProps}>
          <path
            d="M8.5 4.2c-1.7 0-2.5.9-2.5 2.4v3c0 .9-.5 1.6-1.5 1.9v1c1 .3 1.5 1 1.5 1.9v3c0 1.5.8 2.4 2.5 2.4"
            stroke="#EAB308"
            strokeWidth="2.1"
            strokeLinecap="round"
          />
          <path
            d="M15.5 4.2c1.7 0 2.5.9 2.5 2.4v3c0 .9.5 1.6 1.5 1.9v1c-1 .3-1.5 1-1.5 1.9v3c0 1.5-.8 2.4-2.5 2.4"
            stroke="#EAB308"
            strokeWidth="2.1"
            strokeLinecap="round"
          />
          <circle cx="10.2" cy="12" r="1" fill="#EAB308" />
          <circle cx="13.8" cy="12" r="1" fill="#EAB308" />
        </svg>
      );

    case 'markdown':
      return (
        <svg {...sharedProps}>
          <rect
            x="2.2"
            y="4.8"
            width="19.6"
            height="14.4"
            rx="2.6"
            stroke="#64748B"
            strokeWidth="1.9"
          />
          <path
            d="M5.5 15V9l2.4 3 2.4-3v6h-1.5v-3.2l-.9 1.2-.9-1.2V15H5.5zm10.4 0l-2.6-3h1.6V9h2v3h1.6l-2.6 3z"
            fill="#64748B"
          />
        </svg>
      );

    case 'shell':
      return (
        <svg {...sharedProps}>
          <rect x="2.2" y="3.5" width="19.6" height="17" rx="3" fill="#1E293B" />
          <path
            d="M6.3 8.8l3.6 3.2-3.6 3.2"
            stroke="#4ADE80"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M12 15.2h5.6" stroke="#4ADE80" strokeWidth="2.1" strokeLinecap="round" />
        </svg>
      );

    case 'go':
      return (
        <svg {...sharedProps}>
          <rect x="2" y="5" width="20" height="14" rx="4" fill="#00ADD8" />
          <path
            d="M9.6 11.4H7.8v1.2h1.6c-.2.9-.8 1.4-1.7 1.4-1.1 0-1.8-.8-1.8-2s.7-2 1.8-2c.7 0 1.2.3 1.5.8l1.2-.8c-.5-.9-1.4-1.4-2.7-1.4-2 0-3.3 1.4-3.3 3.4s1.3 3.4 3.3 3.4c2 0 3.2-1.3 3.2-3.3v-.7zm5.9-2.8c-2 0-3.3 1.4-3.3 3.4s1.3 3.4 3.3 3.4 3.3-1.4 3.3-3.4-1.3-3.4-3.3-3.4zm0 5.4c-1.1 0-1.7-.8-1.7-2s.7-2 1.7-2 1.7.8 1.7 2-.6 2-1.7 2z"
            fill="#FFFFFF"
          />
        </svg>
      );

    case 'c':
    case 'cpp':
      return (
        <svg {...sharedProps}>
          <path
            d="M12 2.2l8.5 4.9v9.8L12 21.8l-8.5-4.9V7.1L12 2.2z"
            fill={kind === 'cpp' ? '#00599C' : '#2563EB'}
          />
          <path
            d="M12.2 15.5c-2.1 0-3.6-1.5-3.6-3.5s1.5-3.5 3.6-3.5c1.1 0 2 .4 2.6 1.2l-1.3 1.1c-.3-.4-.8-.6-1.3-.6-1 0-1.8.8-1.8 1.8s.8 1.8 1.8 1.8c.6 0 1-.2 1.4-.6l1.3 1.1c-.7.8-1.6 1.2-2.7 1.2z"
            fill="#FFFFFF"
          />
          {kind === 'cpp' && (
            <path
              d="M16.1 11.4v1.2h-.6v.6h-.6v-.6h-.6v-.6h.6v-.6h.6v.6h.6v-.6zm2.6 0v1.2h-.6v.6h-.6v-.6h-.6v-.6h.6v-.6h.6v.6h.6v-.6z"
              fill="#FFFFFF"
            />
          )}
        </svg>
      );

    case 'java':
      return (
        <svg {...sharedProps}>
          <path
            d="M9.5 3.5c1.2 1.3-.8 2.3.4 3.5M13.5 3c1.2 1.3-.8 2.3.4 3.5"
            stroke="#EA580C"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
          <path
            d="M6.2 9.5h9.5v5a4.7 4.7 0 01-9.5 0v-5z"
            fill="#EA580C"
            fillOpacity="0.16"
            stroke="#3B82F6"
            strokeWidth="1.8"
          />
          <path
            d="M15.7 10.7h1.4a1.7 1.7 0 010 3.4h-1.4"
            stroke="#3B82F6"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
          <path d="M5 19.6h12.2" stroke="#EA580C" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      );

    case 'sql':
      return (
        <svg {...sharedProps}>
          <ellipse cx="12" cy="6.2" rx="7" ry="2.6" fill="#8B5CF6" />
          <path
            d="M5 6.2v11.6c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6V6.2"
            stroke="#8B5CF6"
            strokeWidth="1.8"
          />
          <path
            d="M5 10.4c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6M5 14.3c0 1.4 3.1 2.6 7 2.6s7-1.2 7-2.6"
            stroke="#8B5CF6"
            strokeWidth="1.6"
          />
        </svg>
      );

    case 'docker':
      return (
        <svg {...sharedProps}>
          <rect x="4.5" y="9" width="3" height="2.6" rx="0.4" fill="#2496ED" />
          <rect x="8.2" y="9" width="3" height="2.6" rx="0.4" fill="#2496ED" />
          <rect x="11.9" y="9" width="3" height="2.6" rx="0.4" fill="#2496ED" />
          <rect x="8.2" y="5.7" width="3" height="2.6" rx="0.4" fill="#2496ED" />
          <path
            d="M2.5 13h14.4c1.6 0 2.6-.7 3.4-1.7.8.4 1.3 1.2 1.1 2.1-.6 3.7-4 6.1-8.8 6.1-5.6 0-9.6-2.5-10.1-6.5z"
            fill="#2496ED"
          />
        </svg>
      );

    case 'git':
      return (
        <svg {...sharedProps}>
          <rect
            x="12"
            y="2.5"
            width="13.4"
            height="13.4"
            rx="2.2"
            transform="rotate(45 12 2.5)"
            fill="#F05032"
          />
          <path d="M9.5 7.5l5 5M12 10v5" stroke="#FFFFFF" strokeWidth="1.7" strokeLinecap="round" />
          <circle cx="12" cy="10" r="1.4" fill="#FFFFFF" />
          <circle cx="14.6" cy="12.6" r="1.4" fill="#FFFFFF" />
          <circle cx="12" cy="15.3" r="1.4" fill="#FFFFFF" />
        </svg>
      );

    case 'config':
      return (
        <svg {...sharedProps}>
          <path
            d="M4.5 7h15M4.5 12h15M4.5 17h15"
            stroke="#EC4899"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
          <circle cx="9" cy="7" r="2.1" fill="#FFFFFF" stroke="#EC4899" strokeWidth="1.8" />
          <circle cx="15" cy="12" r="2.1" fill="#FFFFFF" stroke="#EC4899" strokeWidth="1.8" />
          <circle cx="10.5" cy="17" r="2.1" fill="#FFFFFF" stroke="#EC4899" strokeWidth="1.8" />
        </svg>
      );

    case 'svg':
      return (
        <svg {...sharedProps}>
          <path d="M5 17.5L12 4.5l7 13H5z" stroke="#F59E0B" strokeWidth="1.9" strokeLinejoin="round" />
          <circle cx="12" cy="4.5" r="1.8" fill="#F59E0B" />
          <circle cx="5" cy="17.5" r="1.8" fill="#F59E0B" />
          <circle cx="19" cy="17.5" r="1.8" fill="#F59E0B" />
        </svg>
      );

    case 'csv':
      return (
        <svg {...sharedProps}>
          <rect x="3" y="4" width="18" height="16" rx="2.4" stroke="#10B981" strokeWidth="1.8" />
          <path d="M3 9.5h18M3 14.5h18M9.5 4v16M15 4v16" stroke="#10B981" strokeWidth="1.5" />
        </svg>
      );

    case 'pdf':
      return (
        <svg {...sharedProps}>
          <path
            d="M5.5 2.5h8.8L18.5 6.7V20a1.5 1.5 0 01-1.5 1.5H5.5A1.5 1.5 0 014 20V4a1.5 1.5 0 011.5-1.5z"
            fill="#DC2626"
          />
          <path d="M14.3 2.5v4.2h4.2" fill="#FCA5A5" />
          <path
            d="M6.4 16.7v-4.8h1.9c1 0 1.6.6 1.6 1.5s-.6 1.5-1.6 1.5H7.6v1.8H6.4zm1.2-2.7h.6c.4 0 .6-.2.6-.6s-.2-.6-.6-.6h-.6v1.2zm3 2.7v-4.8h1.7c1.4 0 2.3.9 2.3 2.4s-.9 2.4-2.3 2.4h-1.7zm1.2-1h.5c.7 0 1.1-.5 1.1-1.4s-.4-1.4-1.1-1.4h-.5v2.8zm3.4 1v-4.8h3.1v1h-1.9v.9h1.6v1h-1.6v1.9h-1.2z"
            fill="#FFFFFF"
          />
        </svg>
      );

    case 'word':
      return (
        <svg {...sharedProps}>
          <rect x="2.5" y="2.5" width="19" height="19" rx="3" fill="#2563EB" />
          <path
            d="M6 7.5l2 9h1.6l1.7-5.8L13 16.5h1.6l2-9h-1.6l-1.2 5.9-1.7-5.9h-1.5l-1.7 5.9-1.2-5.9H6z"
            fill="#FFFFFF"
          />
        </svg>
      );

    case 'excel':
      return (
        <svg {...sharedProps}>
          <rect x="2.5" y="2.5" width="19" height="19" rx="3" fill="#16A34A" />
          <path
            d="M7.5 7.5l3.2 4.5-3.4 4.5h2l2.3-3.2 2.3 3.2h2l-3.4-4.5 3.2-4.5h-2l-2.1 3-2.1-3h-2z"
            fill="#FFFFFF"
          />
        </svg>
      );

    case 'slides':
      return (
        <svg {...sharedProps}>
          <rect x="2.5" y="2.5" width="19" height="19" rx="3" fill="#EA580C" />
          <path
            d="M7.5 16.5v-9h4.6c1.9 0 3.2 1.1 3.2 2.9 0 1.8-1.3 2.9-3.2 2.9H9.5v3.2h-2zm2-4.8h2.4c.9 0 1.4-.5 1.4-1.3 0-.8-.5-1.3-1.4-1.3H9.5v2.6z"
            fill="#FFFFFF"
          />
        </svg>
      );

    case 'epub':
      return (
        <svg {...sharedProps}>
          <path
            d="M4.5 5.2c0-1.2 1-2.2 2.2-2.2H12v17H6.7c-1.2 0-2.2-.9-2.2-2V5.2zM19.5 5.2c0-1.2-1-2.2-2.2-2.2H12v17h5.3c1.2 0 2.2-.9 2.2-2V5.2z"
            stroke="#84CC16"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <path d="M12 3v17" stroke="#84CC16" strokeWidth="1.6" />
        </svg>
      );

    case 'xml':
      return (
        <svg {...sharedProps}>
          <path
            d="M8.5 7.5L4 12l4.5 4.5M15.5 7.5L20 12l-4.5 4.5M13.5 5.5l-3 13"
            stroke="#F97316"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case 'archive':
      return (
        <svg {...sharedProps}>
          <rect x="3.5" y="4" width="17" height="16" rx="2.6" stroke="#A855F7" strokeWidth="1.8" />
          <path
            d="M10.5 4.5h3v2.4h-3V4.5zm0 3.6h3v2.4h-3V8.1zm-.7 4.2h4.4v3.4c0 .8-.7 1.5-1.5 1.5h-1.4c-.8 0-1.5-.7-1.5-1.5v-3.4z"
            fill="#A855F7"
          />
        </svg>
      );

    case 'image':
      return (
        <svg {...sharedProps}>
          <rect x="3" y="4" width="18" height="16" rx="2.6" stroke="#14B8A6" strokeWidth="1.8" />
          <circle cx="8.5" cy="9" r="1.5" fill="#14B8A6" />
          <path
            d="M4.5 17.5l4.8-4.8 3.2 3 2.5-2.3 4.5 4.1"
            stroke="#14B8A6"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case 'text':
    default:
      return (
        <svg {...sharedProps}>
          <path
            d="M6.5 3h7.8L18.5 7.2V19.5a1.5 1.5 0 01-1.5 1.5H6.5A1.5 1.5 0 015 19.5v-15A1.5 1.5 0 016.5 3z"
            stroke="#94A3B8"
            strokeWidth="1.8"
            strokeLinejoin="round"
          />
          <path d="M14 3v4.5h4.5M8.5 12h7M8.5 15.5h5" stroke="#94A3B8" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
  }
};
