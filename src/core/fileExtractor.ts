import { gunzipSync, unzipSync } from 'fflate';
import { IMAGE_FILE_UPLOAD_ACCEPT } from './imageAttachments';

export const MAX_BINARY_DOCUMENT_UPLOAD_BYTES = 20 * 1024 * 1024;
export const MAX_EXTRACTED_TEXT_ATTACHMENT_BYTES = 256 * 1024;
export const MAX_ATTACHED_FILES_PER_MESSAGE = 10;

export interface UploadableFileLike {
  name: string;
  size: number;
  type?: string;
  arrayBuffer: () => Promise<ArrayBuffer>;
}

export type ExtractUploadedFileResult =
  | {
      ok: true;
      filename: string;
      content: string;
      extractedFrom?: string;
    }
  | {
      ok: false;
      error: string;
    };

export const DOCUMENT_AND_CODE_EXTENSIONS = [
  // Rich documents, Office suites, ebooks, notebooks, email, web archives, PIM
  'pdf',
  'docx',
  'docm',
  'dotx',
  'dotm',
  'xlsx',
  'xlsm',
  'xltx',
  'xltm',
  'pptx',
  'pptm',
  'potx',
  'ppsx',
  'odt',
  'ods',
  'odp',
  'fodt',
  'fods',
  'fodp',
  'epub',
  'rtf',
  'ipynb',
  'eml',
  'mht',
  'mhtml',
  'ics',
  'vcf',
  'opml',
  'rss',
  'atom',
  'plist',
  'har',
  // Archives & package bundles
  'zip',
  'tar',
  'gz',
  'tgz',
  'jar',
  'war',
  'whl',
  'vsix',
  'crx',
  'cbz',
  'xpi',
  'kmz',
  // Prose, documentation, subtitles, patches, logs
  'txt',
  'md',
  'markdown',
  'mdx',
  'qmd',
  'rst',
  'adoc',
  'org',
  'typ',
  'tex',
  'bib',
  'cls',
  'sty',
  'srt',
  'vtt',
  'ass',
  'ssa',
  'lrc',
  'diff',
  'patch',
  'log',
  'nfo',
  // Structured data & config
  'json',
  'jsonl',
  'ndjson',
  'jsonc',
  'json5',
  'hjson',
  'csv',
  'tsv',
  'xml',
  'xhtml',
  'svg',
  'html',
  'htm',
  'yaml',
  'yml',
  'toml',
  'kdl',
  'ron',
  'cue',
  'dhall',
  'pkl',
  'nix',
  'ini',
  'conf',
  'cnf',
  'cfg',
  'inf',
  'reg',
  'env',
  'properties',
  'editorconfig',
  'gitignore',
  'gitattributes',
  'dockerignore',
  'npmrc',
  'nvmrc',
  'htaccess',
  'service',
  'desktop',
  'prisma',
  'graphql',
  'gql',
  'proto',
  'lock',
  // Code, shaders, hardware, templates & scripts
  'rs',
  'ts',
  'mts',
  'cts',
  'tsx',
  'js',
  'mjs',
  'cjs',
  'jsx',
  'py',
  'pyw',
  'pyi',
  'mojo',
  'go',
  'mod',
  'sum',
  'c',
  'h',
  'cpp',
  'cc',
  'cxx',
  'hpp',
  'hh',
  'inl',
  'm',
  'mm',
  'java',
  'kt',
  'kts',
  'groovy',
  'gradle',
  'swift',
  'rb',
  'php',
  'lua',
  'r',
  'rmd',
  'jl',
  'scala',
  'dart',
  'ex',
  'exs',
  'erl',
  'hrl',
  'hs',
  'lhs',
  'ml',
  'mli',
  'elm',
  'clj',
  'cljs',
  'cljc',
  'edn',
  'lisp',
  'scm',
  'rkt',
  'zig',
  'nim',
  'odin',
  'gleam',
  'cr',
  'd',
  'pas',
  'f90',
  'f95',
  'for',
  'cs',
  'fs',
  'vb',
  'csproj',
  'fsproj',
  'vbproj',
  'sln',
  'props',
  'targets',
  'css',
  'scss',
  'sass',
  'less',
  'styl',
  'pcss',
  'postcss',
  'sql',
  'tf',
  'tfvars',
  'hcl',
  'nomad',
  'cmake',
  'mk',
  'mak',
  'ninja',
  'bazel',
  'bzl',
  'star',
  'vue',
  'svelte',
  'astro',
  'pug',
  'ejs',
  'hbs',
  'mustache',
  'twig',
  'liquid',
  'njk',
  'jinja',
  'jinja2',
  'j2',
  'wgsl',
  'glsl',
  'vert',
  'frag',
  'hlsl',
  'metal',
  'cu',
  'cuh',
  'cl',
  'wat',
  'wast',
  'v',
  'sv',
  'vhd',
  'vhdl',
  'asm',
  's',
  'sol',
  'move',
  'cairo',
  'vy',
  'pl',
  'pm',
  'awk',
  'sed',
  'tcl',
  'sh',
  'bash',
  'zsh',
  'fish',
  'ps1',
  'psm1',
  'bat',
  'cmd',
  'dockerfile',
] as const;

const BINARY_MIME_ACCEPT = [
  'text/*',
  'application/json',
  'application/xml',
  'application/javascript',
  'application/typescript',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-word.document.macroEnabled.12',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.template',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel.sheet.macroEnabled.12',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.template',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.ms-powerpoint.presentation.macroEnabled.12',
  'application/vnd.openxmlformats-officedocument.presentationml.slideshow',
  'application/vnd.oasis.opendocument.text',
  'application/vnd.oasis.opendocument.spreadsheet',
  'application/vnd.oasis.opendocument.presentation',
  'application/epub+zip',
  'application/rtf',
  'text/rtf',
  'text/calendar',
  'text/vcard',
  'application/x-ipynb+json',
  'message/rfc822',
  'multipart/related',
  'application/zip',
  'application/x-zip-compressed',
  'application/x-tar',
  'application/gzip',
  'application/x-gzip',
  'application/java-archive',
];

export const FILES_PANEL_UPLOAD_ACCEPT = [
  ...DOCUMENT_AND_CODE_EXTENSIONS.map((ext) => `.${ext}`),
  ...BINARY_MIME_ACCEPT,
].join(',');

export const CHAT_COMPOSER_UPLOAD_ACCEPT = [
  FILES_PANEL_UPLOAD_ACCEPT,
  IMAGE_FILE_UPLOAD_ACCEPT,
].join(',');

const utf8Decoder = new TextDecoder('utf-8', { fatal: false });

function decodeUtf8(bytes: Uint8Array): string {
  return utf8Decoder.decode(bytes);
}

/**
 * Decodes text files with explicit UTF-8 / UTF-16LE / UTF-16BE byte-order marks (common in
 * Windows PowerShell, Excel CSV, and .reg exports) before binary-null heuristics run.
 */
function decodeTextWithBom(bytes: Uint8Array): string | null {
  if (bytes.byteLength >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return decodeUtf8(bytes.subarray(3));
  }
  if (bytes.byteLength >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    try {
      return new TextDecoder('utf-16le', { fatal: false }).decode(bytes.subarray(2));
    } catch {
      return null;
    }
  }
  if (bytes.byteLength >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    try {
      return new TextDecoder('utf-16be', { fatal: false }).decode(bytes.subarray(2));
    } catch {
      return null;
    }
  }
  return null;
}

function getExtension(filename: string): string {
  const base = filename.trim().split(/[\\/]/).pop()?.toLowerCase() ?? '';
  if (base === 'dockerfile' || base.endsWith('.dockerfile')) return 'dockerfile';
  if (base.endsWith('.tar.gz')) return 'tar.gz';
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx === 0 && base.length > 1) return base.slice(1);
  if (dotIdx < 0 || dotIdx >= base.length - 1) return '';
  return base.slice(dotIdx + 1);
}

function formatKb(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
      const cp = Number.parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const cp = Number.parseInt(dec, 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    })
    .replace(/&nbsp;/g, ' ')
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function normalizeWhitespaceLines(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function clampExtractedText(text: string, maxBytes: number): string {
  const encoder = new TextEncoder();
  if (encoder.encode(text).length <= maxBytes) {
    return text;
  }
  const notice = `\n\n[... Extracted output truncated to ${formatKb(maxBytes)} local workbench limit ...]`;
  const targetChars = Math.max(256, Math.floor((maxBytes - encoder.encode(notice).length) * 0.85));
  let cut = text.slice(0, targetChars);
  const lastNewline = cut.lastIndexOf('\n');
  if (lastNewline > targetChars * 0.6) {
    cut = cut.slice(0, lastNewline);
  }
  return `${cut.trimEnd()}${notice}`;
}

function hasBinaryNullBytes(bytes: Uint8Array): boolean {
  const sampleLen = Math.min(bytes.length, 8192);
  let suspiciousControl = 0;
  for (let i = 0; i < sampleLen; i++) {
    const b = bytes[i];
    if (b === 0) return true;
    if (b < 32 && b !== 9 && b !== 10 && b !== 13 && b !== 12) {
      suspiciousControl += 1;
    }
  }
  return sampleLen > 64 && suspiciousControl / sampleLen > 0.12;
}

function extractXmlTagText(xml: string, tagRegex: RegExp): string {
  const out: string[] = [];
  let match: RegExpExecArray | null;
  const re = new RegExp(tagRegex.source, tagRegex.flags.includes('g') ? tagRegex.flags : `${tagRegex.flags}g`);
  while ((match = re.exec(xml)) !== null) {
    out.push(decodeXmlEntities(match[1] ?? ''));
  }
  return out.join('');
}

function extractDocxFromZip(entries: Record<string, Uint8Array>): string {
  const docBytes = entries['word/document.xml'];
  if (!docBytes) {
    throw new Error('Missing word/document.xml inside DOCX archive.');
  }

  const parts: string[] = [];
  const docXml = decodeUtf8(docBytes);
  const blockLines = extractWordprocessingXml(docXml);
  if (blockLines) parts.push(blockLines);

  const extraNames = Object.keys(entries)
    .filter((name) => /^word\/(?:header|footer|footnotes)\d*\.xml$/i.test(name))
    .sort();
  for (const name of extraNames) {
    const extraText = extractWordprocessingXml(decodeUtf8(entries[name]));
    if (extraText) {
      parts.push(`[${name.replace(/^word\/|\.xml$/gi, '')}]\n${extraText}`);
    }
  }

  return normalizeWhitespaceLines(parts.join('\n\n'));
}

function extractWordprocessingXml(xml: string): string {
  // Handle tables cleanly as pipe-delimited rows, and paragraphs outside/inside cells.
  const withoutTables = xml.replace(/<w:tbl\b[\s\S]*?<\/w:tbl>/g, (tblXml) => {
    const rows: string[] = [];
    const rowRe = /<w:tr\b[\s\S]*?<\/w:tr>/g;
    let rMatch: RegExpExecArray | null;
    while ((rMatch = rowRe.exec(tblXml)) !== null) {
      const cells: string[] = [];
      const cellRe = /<w:tc\b[\s\S]*?<\/w:tc>/g;
      let cMatch: RegExpExecArray | null;
      while ((cMatch = cellRe.exec(rMatch[0])) !== null) {
        const cellPara = extractWordParagraphs(cMatch[0]).replace(/\n+/g, ' ').trim();
        cells.push(cellPara);
      }
      if (cells.some(Boolean)) {
        rows.push(`| ${cells.join(' | ')} |`);
      }
    }
    return rows.length > 0 ? `<w:p><w:t>${escapeXmlBasic(`\n${rows.join('\n')}\n`)}</w:t></w:p>` : '';
  });

  return extractWordParagraphs(withoutTables);
}

function escapeXmlBasic(str: string): string {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function extractWordParagraphs(xml: string): string {
  const paragraphs: string[] = [];
  const pRe = /<w:p\b[\s\S]*?<\/w:p>/g;
  let pMatch: RegExpExecArray | null;
  while ((pMatch = pRe.exec(xml)) !== null) {
    const tokenized = pMatch[0]
      .replace(/<w:tab\b[^>]*\/>/g, '\t')
      .replace(/<w:(?:br|cr)\b[^>]*\/>/g, '\n');
    const text = extractXmlTagText(tokenized, /<w:(?:t|delText|instrText)\b[^>]*>([\s\S]*?)<\/w:(?:t|delText|instrText)>/g);
    if (text.trim()) {
      paragraphs.push(text.trimEnd());
    }
  }
  return normalizeWhitespaceLines(paragraphs.join('\n'));
}

function parseNumericSuffix(path: string): number {
  const m = /(\d+)(?:\.[^.]+)?$/.exec(path);
  return m ? Number.parseInt(m[1], 10) : 0;
}

function extractPptxFromZip(entries: Record<string, Uint8Array>): string {
  const slideKeys = Object.keys(entries)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => parseNumericSuffix(a) - parseNumericSuffix(b));

  if (slideKeys.length === 0) {
    throw new Error('No slide XML files found inside PPTX archive.');
  }

  const sections: string[] = [];
  for (const slideKey of slideKeys) {
    const slideNum = parseNumericSuffix(slideKey);
    const slideText = extractDrawingParagraphs(decodeUtf8(entries[slideKey]));
    const notesKey = `ppt/notesSlides/notesSlide${slideNum}.xml`;
    const notesText = entries[notesKey] ? extractDrawingParagraphs(decodeUtf8(entries[notesKey])) : '';
    const blockParts = [`--- Slide ${slideNum} ---`];
    if (slideText) blockParts.push(slideText);
    if (notesText) blockParts.push(`[Speaker Notes]\n${notesText}`);
    if (blockParts.length > 1) {
      sections.push(blockParts.join('\n'));
    }
  }

  return normalizeWhitespaceLines(sections.join('\n\n'));
}

function extractDrawingParagraphs(xml: string): string {
  const paras: string[] = [];
  const pRe = /<a:p\b[\s\S]*?<\/a:p>/g;
  let match: RegExpExecArray | null;
  while ((match = pRe.exec(xml)) !== null) {
    const withBreaks = match[0].replace(/<a:br\b[^>]*\/>/g, '\n');
    const text = extractXmlTagText(withBreaks, /<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g).trim();
    if (text) paras.push(text);
  }
  return normalizeWhitespaceLines(paras.join('\n'));
}

function columnLettersToIndex(ref: string): number {
  const letters = /^([A-Z]+)/i.exec(ref)?.[1]?.toUpperCase() ?? '';
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

function extractXlsxFromZip(entries: Record<string, Uint8Array>): string {
  const sharedStrings: string[] = [];
  if (entries['xl/sharedStrings.xml']) {
    const ssXml = decodeUtf8(entries['xl/sharedStrings.xml']);
    const siRe = /<si\b[\s\S]*?<\/si>/g;
    let siMatch: RegExpExecArray | null;
    while ((siMatch = siRe.exec(ssXml)) !== null) {
      sharedStrings.push(extractXmlTagText(siMatch[0], /<t\b[^>]*>([\s\S]*?)<\/t>/g));
    }
  }

  const sheetNames: string[] = [];
  if (entries['xl/workbook.xml']) {
    const wbXml = decodeUtf8(entries['xl/workbook.xml']);
    const sheetTagRe = /<sheet\b[^>]*\bname="([^"]+)"[^>]*>/g;
    let sMatch: RegExpExecArray | null;
    while ((sMatch = sheetTagRe.exec(wbXml)) !== null) {
      sheetNames.push(decodeXmlEntities(sMatch[1]));
    }
  }

  const sheetKeys = Object.keys(entries)
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name))
    .sort((a, b) => parseNumericSuffix(a) - parseNumericSuffix(b));

  if (sheetKeys.length === 0) {
    throw new Error('No worksheets found inside XLSX archive.');
  }

  const blocks: string[] = [];
  sheetKeys.forEach((key, idx) => {
    const xml = decodeUtf8(entries[key]);
    const sheetTitle = sheetNames[idx] || `Sheet ${idx + 1}`;
    const rows: string[] = [];
    const rowRe = /<row\b[\s\S]*?<\/row>/g;
    let rMatch: RegExpExecArray | null;
    while ((rMatch = rowRe.exec(xml)) !== null) {
      const rowCells: string[] = [];
      const cellRe = /<c\b([^>]*)>([\s\S]*?)<\/c>/g;
      let cMatch: RegExpExecArray | null;
      while ((cMatch = cellRe.exec(rMatch[0])) !== null) {
        const attrs = cMatch[1] || '';
        const body = cMatch[2] || '';
        const refMatch = /\br="([A-Z]+\d+)"/i.exec(attrs);
        const typeMatch = /\bt="([^"]+)"/i.exec(attrs);
        const colIdx = refMatch ? columnLettersToIndex(refMatch[1]) : rowCells.length;
        const cellType = typeMatch?.[1] ?? '';

        let val = '';
        if (cellType === 's') {
          const idxRaw = /<v\b[^>]*>([^<]*)<\/v>/.exec(body)?.[1];
          const ssIdx = idxRaw !== undefined ? Number.parseInt(idxRaw, 10) : -1;
          val = sharedStrings[ssIdx] ?? '';
        } else if (cellType === 'inlineStr') {
          val = extractXmlTagText(body, /<t\b[^>]*>([\s\S]*?)<\/t>/g);
        } else if (cellType === 'b') {
          const bRaw = /<v\b[^>]*>([^<]*)<\/v>/.exec(body)?.[1];
          val = bRaw === '1' ? 'TRUE' : 'FALSE';
        } else {
          val = decodeXmlEntities(/<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? '');
        }

        while (rowCells.length <= colIdx && rowCells.length < 256) {
          rowCells.push('');
        }
        if (colIdx < 256) {
          rowCells[colIdx] = val.replace(/\s+/g, ' ').trim();
        }
      }
      if (rowCells.some(Boolean)) {
        rows.push(rowCells.join('\t'));
      }
    }
    if (rows.length > 0) {
      blocks.push(`### Sheet: ${sheetTitle}\n${rows.join('\n')}`);
    }
  });

  return normalizeWhitespaceLines(blocks.join('\n\n'));
}

function stripXmlTagsPreserveBreaks(xml: string): string {
  const withBreaks = xml
    .replace(/<(?:text:h|text:p|text:list-item|table:table-row|p|div|li|tr|h[1-6]|br)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return normalizeWhitespaceLines(
    decodeXmlEntities(withBreaks)
      .split('\n')
      .map((line) => line.replace(/[ \t]{2,}/g, ' ').trim())
      .filter(Boolean)
      .join('\n'),
  );
}

function extractOpenDocumentFromZip(entries: Record<string, Uint8Array>): string {
  const contentBytes = entries['content.xml'];
  if (!contentBytes) {
    throw new Error('Missing content.xml inside OpenDocument archive.');
  }
  const xml = decodeUtf8(contentBytes);
  return stripXmlTagsPreserveBreaks(xml);
}

function extractEpubFromZip(entries: Record<string, Uint8Array>): string {
  const htmlKeys = Object.keys(entries)
    .filter((name) => /\.(?:xhtml|html|htm)$/i.test(name) && !/^META-INF\//i.test(name))
    .sort();
  if (htmlKeys.length === 0) {
    throw new Error('No chapter XHTML/HTML files found inside EPUB archive.');
  }
  const sections: string[] = [];
  for (const key of htmlKeys) {
    const raw = decodeUtf8(entries[key])
      .replace(/<(?:script|style|head)\b[\s\S]*?<\/(?:script|style|head)>/gi, ' ');
    const text = stripXmlTagsPreserveBreaks(raw);
    if (text) {
      sections.push(`--- ${key} ---\n${text}`);
    }
  }
  return normalizeWhitespaceLines(sections.join('\n\n'));
}

function extractZipBundle(entries: Record<string, Uint8Array>): string {
  const names = Object.keys(entries)
    .filter((n) => !n.endsWith('/'))
    .sort();
  const manifest = names.map((n) => `- ${n} (${formatKb(entries[n].byteLength)})`).join('\n');
  const excerpts: string[] = [`[ZIP Archive · ${names.length} files]\n${manifest}`];

  for (const name of names) {
    const bytes = entries[name];
    if (bytes.byteLength === 0 || bytes.byteLength > 64 * 1024) continue;
    if (hasBinaryNullBytes(bytes)) continue;
    const text = decodeUtf8(bytes).trim();
    if (text) {
      excerpts.push(`--- ${name} ---\n${text}`);
    }
    if (excerpts.join('\n\n').length > 180 * 1024) break;
  }

  return excerpts.join('\n\n');
}

function extractRtfText(rtf: string): string {
  const skipDestinations = new Set([
    'fonttbl',
    'colortbl',
    'stylesheet',
    'info',
    'pict',
    'object',
    'header',
    'footer',
    'headerl',
    'headerr',
    'headerf',
    'footerl',
    'footerr',
    'footerf',
    'footnote',
    'fldinst',
  ]);
  const stack: Array<{ uc: number; skip: boolean }> = [{ uc: 1, skip: false }];
  let out = '';
  let i = 0;

  while (i < rtf.length) {
    const ch = rtf[i];
    const top = stack[stack.length - 1];

    if (ch === '{') {
      const nextStar = rtf.slice(i + 1, i + 4) === '\\*\\';
      stack.push({ uc: top.uc, skip: top.skip || nextStar });
      i += 1;
      continue;
    }
    if (ch === '}') {
      if (stack.length > 1) stack.pop();
      i += 1;
      continue;
    }
    if (ch === '\r' || ch === '\n') {
      i += 1;
      continue;
    }
    if (ch === '\\') {
      i += 1;
      if (i >= rtf.length) break;
      const esc = rtf[i];
      if (esc === '\\' || esc === '{' || esc === '}') {
        if (!top.skip) out += esc;
        i += 1;
        continue;
      }
      if (esc === "'") {
        const hex = rtf.slice(i + 1, i + 3);
        const code = Number.parseInt(hex, 16);
        if (!top.skip && Number.isFinite(code)) {
          out += String.fromCharCode(code);
        }
        i += 3;
        continue;
      }
      if (esc === '~') {
        if (!top.skip) out += ' ';
        i += 1;
        continue;
      }
      if (esc === '-' || esc === '_') {
        if (!top.skip && esc === '_') out += '-';
        i += 1;
        continue;
      }
      const ctrlMatch = /^([a-zA-Z]+)(-?\d+)? ?/.exec(rtf.slice(i));
      if (!ctrlMatch) {
        i += 1;
        continue;
      }
      const word = ctrlMatch[1];
      const param = ctrlMatch[2] !== undefined ? Number.parseInt(ctrlMatch[2], 10) : undefined;
      i += ctrlMatch[0].length;

      if (skipDestinations.has(word)) {
        top.skip = true;
        continue;
      }
      if (top.skip) continue;

      if (word === 'uc' && param !== undefined) {
        top.uc = Math.max(0, param);
      } else if (word === 'u' && param !== undefined) {
        const cp = param < 0 ? param + 65536 : param;
        out += String.fromCodePoint(cp);
        // Skip fallback ANSI characters up to `uc`
        let skipped = 0;
        while (skipped < top.uc && i < rtf.length && rtf[i] !== '{' && rtf[i] !== '}' && rtf[i] !== '\\') {
          i += 1;
          skipped += 1;
        }
      } else if (word === 'par' || word === 'line' || word === 'row') {
        out += '\n';
      } else if (word === 'tab' || word === 'cell') {
        out += '\t';
      } else if (word === 'emdash') {
        out += '—';
      } else if (word === 'endash') {
        out += '–';
      } else if (word === 'lquote' || word === 'rquote') {
        out += "'";
      } else if (word === 'ldblquote' || word === 'rdblquote') {
        out += '"';
      } else if (word === 'bullet') {
        out += '• ';
      }
      continue;
    }

    if (!top.skip) {
      out += ch;
    }
    i += 1;
  }

  return normalizeWhitespaceLines(out);
}

function extractIpynbText(rawJson: string): string {
  const nb = JSON.parse(rawJson) as {
    cells?: Array<{
      cell_type?: string;
      source?: string[] | string;
      outputs?: Array<{
        text?: string[] | string;
        evalue?: string;
        ename?: string;
        data?: Record<string, unknown>;
      }>;
    }>;
  };
  if (!Array.isArray(nb.cells)) {
    return rawJson;
  }

  const parts: string[] = [];
  nb.cells.forEach((cell, idx) => {
    const kind = cell.cell_type || 'code';
    const src = Array.isArray(cell.source) ? cell.source.join('') : String(cell.source ?? '');
    if (!src.trim()) return;
    if (kind === 'markdown') {
      parts.push(`## Cell ${idx + 1} [markdown]\n${src.trimEnd()}`);
    } else {
      parts.push(`## Cell ${idx + 1} [${kind}]\n\`\`\`python\n${src.trimEnd()}\n\`\`\``);
    }

    const outLines: string[] = [];
    for (const o of cell.outputs ?? []) {
      const txt = Array.isArray(o.text) ? o.text.join('') : typeof o.text === 'string' ? o.text : '';
      if (txt.trim()) {
        outLines.push(txt.trimEnd());
      } else if (o.ename || o.evalue) {
        outLines.push(`${o.ename ?? 'Error'}: ${o.evalue ?? ''}`.trim());
      } else if (o.data && typeof o.data['text/plain'] !== 'undefined') {
        const plain = Array.isArray(o.data['text/plain'])
          ? (o.data['text/plain'] as string[]).join('')
          : String(o.data['text/plain']);
        if (plain.trim()) outLines.push(plain.trimEnd());
      }
    }
    if (outLines.length > 0) {
      parts.push(`Output:\n${outLines.join('\n').slice(0, 2000)}`);
    }
  });

  return normalizeWhitespaceLines(parts.join('\n\n'));
}

function extractEmlText(rawEml: string): string {
  const normalized = rawEml.replace(/\r\n?/g, '\n');
  const splitIdx = normalized.indexOf('\n\n');
  const rawHeaders = splitIdx >= 0 ? normalized.slice(0, splitIdx) : normalized;
  const rawBody = splitIdx >= 0 ? normalized.slice(splitIdx + 2) : '';

  const unfoldedHeaders = rawHeaders.replace(/\n[ \t]+/g, ' ');
  const keptHeaders: string[] = [];
  for (const line of unfoldedHeaders.split('\n')) {
    if (/^(?:From|To|Cc|Date|Subject):/i.test(line)) {
      keptHeaders.push(line.trim());
    }
  }

  const boundaryMatch = /boundary="?([^";\s]+)"?/i.exec(rawHeaders);
  let bodyText = rawBody;
  if (boundaryMatch) {
    const parts = rawBody.split(`--${boundaryMatch[1]}`);
    const plainPart = parts.find((p) => /Content-Type:\s*text\/plain/i.test(p));
    const htmlPart = parts.find((p) => /Content-Type:\s*text\/html/i.test(p));
    const chosen = plainPart ?? htmlPart;
    if (chosen) {
      const partSplit = chosen.indexOf('\n\n');
      const innerBody = partSplit >= 0 ? chosen.slice(partSplit + 2) : chosen;
      bodyText = plainPart ? innerBody : stripXmlTagsPreserveBreaks(innerBody);
    }
  }

  const headerPrefix = keptHeaders.length > 0 ? `${keptHeaders.join('\n')}\n\n` : '';
  return normalizeWhitespaceLines(`${headerPrefix}${bodyText}`);
}

async function extractPdfText(bytes: Uint8Array): Promise<{ text: string; pageCount: number }> {
  const { extractText } = await import('unpdf');
  const result = await extractText(bytes.slice(), { mergePages: false });
  const pages = Array.isArray(result.text) ? result.text : [String(result.text ?? '')];
  const sections: string[] = [];
  pages.forEach((pageText, index) => {
    const cleaned = normalizeWhitespaceLines(pageText);
    if (cleaned) {
      sections.push(`--- Page ${index + 1} ---\n${cleaned}`);
    }
  });
  return {
    pageCount: result.totalPages || pages.length,
    text: sections.join('\n\n'),
  };
}

function isTarBuffer(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 512) return false;
  const magic = decodeUtf8(bytes.subarray(257, 262));
  return magic === 'ustar';
}

function readNullTerminatedAscii(bytes: Uint8Array, start: number, length: number): string {
  let end = start;
  const limit = Math.min(bytes.byteLength, start + length);
  while (end < limit && bytes[end] !== 0) {
    end += 1;
  }
  return decodeUtf8(bytes.subarray(start, end)).trim();
}

function extractTarBuffer(bytes: Uint8Array, label = 'TAR Archive'): string {
  const entries: Array<{ name: string; data: Uint8Array }> = [];
  let offset = 0;

  while (offset + 512 <= bytes.byteLength) {
    const header = bytes.subarray(offset, offset + 512);
    let allZero = true;
    for (let i = 0; i < 512; i++) {
      if (header[i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) break;

    const rawName = readNullTerminatedAscii(header, 0, 100);
    const prefix = readNullTerminatedAscii(header, 345, 155);
    const fullName = prefix ? `${prefix}/${rawName}` : rawName;
    const sizeOctal = readNullTerminatedAscii(header, 124, 12).replace(/[^0-7]/g, '');
    const fileSize = sizeOctal ? Number.parseInt(sizeOctal, 8) : 0;
    const typeFlag = header[156];

    const dataStart = offset + 512;
    const dataEnd = Math.min(bytes.byteLength, dataStart + fileSize);
    const isRegularFile = typeFlag === 0 || typeFlag === 48; // '\0' or '0'

    if (fullName && !fullName.endsWith('/') && isRegularFile && fileSize >= 0) {
      entries.push({ name: fullName, data: bytes.subarray(dataStart, dataEnd) });
    }

    const paddedSize = Math.ceil(Math.max(0, fileSize) / 512) * 512;
    offset = dataStart + paddedSize;
    if (entries.length >= 256) break;
  }

  if (entries.length === 0) {
    throw new Error('No file entries found inside TAR archive.');
  }

  const manifest = entries.map((e) => `- ${e.name} (${formatKb(e.data.byteLength)})`).join('\n');
  const excerpts: string[] = [`[${label} · ${entries.length} ${entries.length === 1 ? 'file' : 'files'}]\n${manifest}`];

  for (const entry of entries) {
    if (entry.data.byteLength === 0 || entry.data.byteLength > 64 * 1024) continue;
    const bomText = decodeTextWithBom(entry.data);
    if (bomText === null && hasBinaryNullBytes(entry.data)) continue;
    const text = (bomText ?? decodeUtf8(entry.data)).trim();
    if (text) {
      excerpts.push(`--- ${entry.name} ---\n${text}`);
    }
    if (excerpts.join('\n\n').length > 180 * 1024) break;
  }

  return excerpts.join('\n\n');
}

function extractGzipContent(bytes: Uint8Array, ext: string): { text: string; extractedFrom: string } {
  const inflated = gunzipSync(bytes);
  if (ext === 'tar.gz' || ext === 'tgz' || isTarBuffer(inflated)) {
    return {
      text: extractTarBuffer(inflated, 'TAR.GZ Archive'),
      extractedFrom: ext === 'gz' ? 'tar.gz' : ext,
    };
  }
  const bomText = decodeTextWithBom(inflated);
  if (bomText === null && hasBinaryNullBytes(inflated)) {
    throw new Error('Decompressed GZIP payload is binary and cannot be read as text.');
  }
  const text = (bomText ?? decodeUtf8(inflated)).trim();
  if (!text) {
    throw new Error('GZIP archive contains no readable text.');
  }
  return { text, extractedFrom: 'gz' };
}

function extractMhtmlText(rawMhtml: string): string {
  const normalized = rawMhtml.replace(/\r\n?/g, '\n');
  const splitIdx = normalized.indexOf('\n\n');
  const headers = splitIdx >= 0 ? normalized.slice(0, splitIdx) : normalized;
  const body = splitIdx >= 0 ? normalized.slice(splitIdx + 2) : normalized;
  const boundaryMatch = /boundary="?([^";\s]+)"?/i.exec(headers);

  let htmlContent = body;
  if (boundaryMatch) {
    const parts = body.split(`--${boundaryMatch[1]}`);
    const htmlPart = parts.find((p) => /Content-Type:\s*text\/html/i.test(p));
    const plainPart = parts.find((p) => /Content-Type:\s*text\/plain/i.test(p));
    const chosen = htmlPart ?? plainPart;
    if (chosen) {
      const partSplit = chosen.indexOf('\n\n');
      htmlContent = partSplit >= 0 ? chosen.slice(partSplit + 2) : chosen;
      if (plainPart && !htmlPart) {
        return normalizeWhitespaceLines(htmlContent);
      }
    }
  }

  const decodedQp = htmlContent.replace(/=\n/g, '').replace(/=([0-9A-Fa-f]{2})/g, (_, hex: string) => {
    const code = Number.parseInt(hex, 16);
    return Number.isFinite(code) ? String.fromCharCode(code) : '';
  });
  const stripped = decodedQp.replace(/<(?:script|style|head)\b[\s\S]*?<\/(?:script|style|head)>/gi, ' ');
  return stripXmlTagsPreserveBreaks(stripped);
}

const DOCX_LIKE_EXTENSIONS = new Set(['docx', 'docm', 'dotx', 'dotm']);
const XLSX_LIKE_EXTENSIONS = new Set(['xlsx', 'xlsm', 'xltx', 'xltm']);
const PPTX_LIKE_EXTENSIONS = new Set(['pptx', 'pptm', 'potx', 'ppsx']);
const ODF_ZIP_EXTENSIONS = new Set(['odt', 'ods', 'odp']);
const ODF_FLAT_EXTENSIONS = new Set(['fodt', 'fods', 'fodp']);
const ZIP_BUNDLE_EXTENSIONS = new Set(['zip', 'jar', 'war', 'whl', 'vsix', 'crx', 'cbz', 'xpi', 'kmz']);

const BINARY_CONTAINER_EXTENSIONS = new Set([
  'pdf',
  ...DOCX_LIKE_EXTENSIONS,
  ...XLSX_LIKE_EXTENSIONS,
  ...PPTX_LIKE_EXTENSIONS,
  ...ODF_ZIP_EXTENSIONS,
  'epub',
  ...ZIP_BUNDLE_EXTENSIONS,
  'tar',
  'gz',
  'tgz',
  'tar.gz',
]);

/**
 * Extracts clean, line-addressable plain text from plain-text/code/UTF-16 files as well as
 * PDF, Word (DOCX/DOCM/DOTX), Excel (XLSX/XLSM/XLTX), PowerPoint (PPTX/PPSX/POTX),
 * OpenDocument (ODT/ODS/ODP/FODT), EPUB, RTF, IPYNB, EML, MHTML, ZIP/JAR/WHL/VSIX,
 * TAR, and GZIP/TAR.GZ archives locally in the browser/desktop process.
 */
export async function extractUploadedFileContent(
  file: UploadableFileLike,
  options?: { maxOutputBytes?: number },
): Promise<ExtractUploadedFileResult> {
  const maxOutputBytes = options?.maxOutputBytes ?? MAX_EXTRACTED_TEXT_ATTACHMENT_BYTES;
  const ext = getExtension(file.name);
  const isContainer = BINARY_CONTAINER_EXTENSIONS.has(ext);
  const maxRawBytes = isContainer ? MAX_BINARY_DOCUMENT_UPLOAD_BYTES : Math.max(maxOutputBytes, 512 * 1024);

  if (file.size > maxRawBytes) {
    return {
      ok: false,
      error: `${file.name} (${formatKb(file.size)}) exceeds the ${formatKb(maxRawBytes)} upload limit.`,
    };
  }

  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    return { ok: false, error: `Failed to read ${file.name}.` };
  }

  try {
    if (ext === 'pdf') {
      const { text, pageCount } = await extractPdfText(bytes);
      if (!text.trim()) {
        return {
          ok: false,
          error: `No selectable text found in '${file.name}' (it may contain scanned images only). Export pages as PNG/JPG to upload as images.`,
        };
      }
      const header = `[Extracted text from ${file.name} · ${pageCount} ${pageCount === 1 ? 'page' : 'pages'}]\n\n`;
      return {
        ok: true,
        filename: file.name,
        content: clampExtractedText(`${header}${text}`, maxOutputBytes),
        extractedFrom: 'pdf',
      };
    }

    if (
      DOCX_LIKE_EXTENSIONS.has(ext) ||
      XLSX_LIKE_EXTENSIONS.has(ext) ||
      PPTX_LIKE_EXTENSIONS.has(ext) ||
      ODF_ZIP_EXTENSIONS.has(ext) ||
      ext === 'epub' ||
      ZIP_BUNDLE_EXTENSIONS.has(ext)
    ) {
      const entries = unzipSync(bytes);
      let extracted = '';
      if (DOCX_LIKE_EXTENSIONS.has(ext)) extracted = extractDocxFromZip(entries);
      else if (XLSX_LIKE_EXTENSIONS.has(ext)) extracted = extractXlsxFromZip(entries);
      else if (PPTX_LIKE_EXTENSIONS.has(ext)) extracted = extractPptxFromZip(entries);
      else if (ODF_ZIP_EXTENSIONS.has(ext)) extracted = extractOpenDocumentFromZip(entries);
      else if (ext === 'epub') extracted = extractEpubFromZip(entries);
      else extracted = extractZipBundle(entries);

      if (!extracted.trim()) {
        return { ok: false, error: `No readable text content found inside '${file.name}'.` };
      }
      return {
        ok: true,
        filename: file.name,
        content: clampExtractedText(extracted, maxOutputBytes),
        extractedFrom: ext,
      };
    }

    if (ext === 'tar') {
      const tarText = extractTarBuffer(bytes);
      return {
        ok: true,
        filename: file.name,
        content: clampExtractedText(tarText, maxOutputBytes),
        extractedFrom: 'tar',
      };
    }

    if (ext === 'gz' || ext === 'tgz' || ext === 'tar.gz') {
      const { text, extractedFrom } = extractGzipContent(bytes, ext);
      return {
        ok: true,
        filename: file.name,
        content: clampExtractedText(text, maxOutputBytes),
        extractedFrom,
      };
    }

    if (ODF_FLAT_EXTENSIONS.has(ext)) {
      const flatText = stripXmlTagsPreserveBreaks(decodeUtf8(bytes));
      if (!flatText.trim()) {
        return { ok: false, error: `No readable text found in '${file.name}'.` };
      }
      return {
        ok: true,
        filename: file.name,
        content: clampExtractedText(flatText, maxOutputBytes),
        extractedFrom: ext,
      };
    }

    if (ext === 'rtf') {
      const rtfText = extractRtfText(decodeUtf8(bytes));
      if (!rtfText.trim()) {
        return { ok: false, error: `No readable text found in '${file.name}'.` };
      }
      return {
        ok: true,
        filename: file.name,
        content: clampExtractedText(rtfText, maxOutputBytes),
        extractedFrom: 'rtf',
      };
    }

    if (ext === 'ipynb') {
      const nbText = extractIpynbText(decodeUtf8(bytes));
      return {
        ok: true,
        filename: file.name,
        content: clampExtractedText(nbText, maxOutputBytes),
        extractedFrom: 'ipynb',
      };
    }

    if (ext === 'eml') {
      const emlText = extractEmlText(decodeUtf8(bytes));
      return {
        ok: true,
        filename: file.name,
        content: clampExtractedText(emlText, maxOutputBytes),
        extractedFrom: 'eml',
      };
    }

    if (ext === 'mht' || ext === 'mhtml') {
      const mhtmlText = extractMhtmlText(decodeUtf8(bytes));
      if (!mhtmlText.trim()) {
        return { ok: false, error: `No readable text found in '${file.name}'.` };
      }
      return {
        ok: true,
        filename: file.name,
        content: clampExtractedText(mhtmlText, maxOutputBytes),
        extractedFrom: ext,
      };
    }

    // Check explicit UTF-8 / UTF-16 BOM text files before binary null-byte detection
    const bomDecoded = decodeTextWithBom(bytes);
    if (bomDecoded !== null) {
      return {
        ok: true,
        filename: file.name,
        content: clampExtractedText(bomDecoded, maxOutputBytes),
      };
    }

    if (hasBinaryNullBytes(bytes)) {
      return {
        ok: false,
        error: `Binary file '${file.name}' cannot be read directly as text. Supported formats include PDF, Office (DOCX/XLSX/PPTX), OpenDocument, EPUB, RTF, IPYNB, EML, MHTML, ZIP/TAR/GZ/JAR, images, and source/text files.`,
      };
    }

    if (bytes.byteLength > maxOutputBytes) {
      return {
        ok: false,
        error: `${file.name} (${formatKb(bytes.byteLength)}) exceeds the ${formatKb(maxOutputBytes)} text attachment limit.`,
      };
    }

    return {
      ok: true,
      filename: file.name,
      content: decodeUtf8(bytes),
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'invalid or encrypted file';
    return {
      ok: false,
      error: `Could not extract text from '${file.name}': ${reason}`,
    };
  }
}
