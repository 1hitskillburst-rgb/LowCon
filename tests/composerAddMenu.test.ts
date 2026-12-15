import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { gzipSync, strToU8, zipSync } from 'fflate';
import { Paperclip } from 'lucide-react';
import { ComposerAddMenu } from '../src/components/chat/ComposerAddMenu.tsx';
import {
  CHAT_COMPOSER_UPLOAD_ACCEPT,
  extractUploadedFileContent,
  FILES_PANEL_UPLOAD_ACCEPT,
  type UploadableFileLike,
} from '../src/core/fileExtractor.ts';
import {
  extractClipboardFiles,
  extractDataTransferFiles,
  isImageFileCandidate,
  shouldPreventDefaultOnFilePaste,
} from '../src/core/imageAttachments.ts';

function toUploadable(name: string, bytes: Uint8Array, type = ''): UploadableFileLike {
  return {
    name,
    type,
    size: bytes.byteLength,
    arrayBuffer: async () => bytes.slice().buffer,
  };
}

function buildMinimalTar(files: Array<{ name: string; content: string }>): Uint8Array {
  const blocks: Uint8Array[] = [];
  for (const file of files) {
    const data = strToU8(file.content);
    const header = new Uint8Array(512);
    header.set(strToU8(file.name).subarray(0, 100), 0);
    header.set(strToU8('0000644\0'), 100);
    header.set(strToU8('0000000\0'), 108);
    header.set(strToU8('0000000\0'), 116);
    header.set(strToU8(`${data.byteLength.toString(8).padStart(11, '0')}\0`), 124);
    header.set(strToU8('00000000000\0'), 136);
    header.set(strToU8('        '), 148);
    header[156] = 48; // '0' regular file
    header.set(strToU8('ustar\0'), 257);
    header.set(strToU8('00'), 263);

    let checksum = 0;
    for (let i = 0; i < 512; i++) checksum += header[i];
    header.set(strToU8(`${checksum.toString(8).padStart(6, '0')}\0 `), 148);
    blocks.push(header);

    const paddedLen = Math.ceil(data.byteLength / 512) * 512;
    const padded = new Uint8Array(paddedLen);
    padded.set(data, 0);
    blocks.push(padded);
  }
  blocks.push(new Uint8Array(1024)); // EOF null blocks
  const total = blocks.reduce((sum, b) => sum + b.byteLength, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const b of blocks) {
    out.set(b, pos);
    pos += b.byteLength;
  }
  return out;
}

test('ComposerAddMenu renders accessible circular plus trigger button ready for flexible sections', () => {
  const html = renderToStaticMarkup(
    React.createElement(ComposerAddMenu, {
      placement: 'below',
      sections: [
        {
          id: 'attachments',
          items: [
            {
              id: 'upload-files',
              label: 'Upload files',
              icon: React.createElement(Paperclip, { className: 'h-4 w-4' }),
              testId: 'composer-menu-upload-files',
              onSelect: () => {},
            },
          ],
        },
      ],
    }),
  );

  assert.ok(html.includes('data-testid="attach-file-button"'));
  assert.ok(html.includes('aria-haspopup="menu"'));
  assert.ok(html.includes('aria-expanded="false"'));
  assert.ok(html.includes('rounded-full'));
});

test('extractClipboardFiles extracts both image and non-image pasted files and detects filename-only paste text', () => {
  const pdf = { name: 'report.pdf', size: 2048, type: 'application/pdf' } as File;
  const json = { name: 'config.json', size: 128, type: 'application/json' } as File;
  const avif = { name: 'hero.avif', size: 4096, type: 'image/avif' } as File;
  const svg = { name: 'logo.svg', size: 512, type: 'image/svg+xml' } as File;

  const files = extractClipboardFiles({
    items: [
      { kind: 'string', type: 'text/plain', getAsFile: () => null },
      { kind: 'file', type: 'application/pdf', getAsFile: () => pdf },
      { kind: 'file', type: 'image/avif', getAsFile: () => avif },
    ],
    files: [pdf, json, svg],
  });

  assert.equal(files.length, 4);
  assert.deepEqual(
    files.map((f) => f.name),
    ['report.pdf', 'hero.avif', 'config.json', 'logo.svg'],
  );

  // AVIF/ICO/JFIF/TIFF are raster image candidates; SVG stays a text/code attachment
  assert.equal(isImageFileCandidate(avif), true);
  assert.equal(isImageFileCandidate({ name: 'favicon.ico', type: '' }), true);
  assert.equal(isImageFileCandidate({ name: 'photo.jfif', type: '' }), true);
  assert.equal(isImageFileCandidate(svg), false);

  // Suppress stray filename text when OS copies files into clipboard, but preserve real prose
  assert.equal(shouldPreventDefaultOnFilePaste('', [pdf]), true);
  assert.equal(shouldPreventDefaultOnFilePaste('report.pdf', [pdf]), true);
  assert.equal(shouldPreventDefaultOnFilePaste('C:\\Users\\demo\\report.pdf', [pdf]), true);
  assert.equal(shouldPreventDefaultOnFilePaste('Please summarize this report', [pdf]), false);
});

test('extractDataTransferFiles recursively collects files from dropped directories and deduplicates', async () => {
  const f1 = { name: 'README.md', size: 50, type: 'text/markdown' } as File;
  const f2 = { name: 'index.ts', size: 80, type: 'text/typescript' } as File;
  let readDone = false;

  const files = await extractDataTransferFiles({
    items: [
      {
        kind: 'file',
        type: '',
        getAsFile: () => null,
        webkitGetAsEntry: () => ({
          isFile: false,
          isDirectory: true,
          name: 'project',
          createReader: () => ({
            readEntries: (cb) => {
              if (readDone) {
                cb([]);
                return;
              }
              readDone = true;
              cb([
                {
                  isFile: true,
                  isDirectory: false,
                  name: 'README.md',
                  file: (ok) => ok(f1),
                },
                {
                  isFile: true,
                  isDirectory: false,
                  name: 'index.ts',
                  file: (ok) => ok(f2),
                },
              ]);
            },
          }),
        }),
      },
    ],
    files: [f1],
  });

  assert.deepEqual(
    files.map((f) => f.name),
    ['README.md', 'index.ts'],
  );
});

test('extractUploadedFileContent supports TAR, TAR.GZ, GZ, JAR, DOCM, FODT, MHTML, UTF-16 BOM, dotfiles, and extensionless files', async () => {
  // 1. TAR & TAR.GZ
  const tarBytes = buildMinimalTar([
    { name: 'src/app.py', content: 'print("hello from tar")' },
    { name: 'Makefile', content: 'all:\n\techo build' },
  ]);
  const tarRes = await extractUploadedFileContent(toUploadable('release.tar', tarBytes));
  assert.equal(tarRes.ok, true);
  assert.ok(tarRes.ok && tarRes.extractedFrom === 'tar' && tarRes.content.includes('hello from tar'));

  const tgzBytes = gzipSync(tarBytes);
  const tgzRes = await extractUploadedFileContent(toUploadable('release.tar.gz', tgzBytes));
  assert.equal(tgzRes.ok, true);
  assert.ok(tgzRes.ok && tgzRes.extractedFrom === 'tar.gz' && tgzRes.content.includes('Makefile'));

  // 2. Single gzipped log file
  const gzLog = gzipSync(strToU8('2026-12-14 ERROR connection reset by peer'));
  const gzRes = await extractUploadedFileContent(toUploadable('server.log.gz', gzLog));
  assert.equal(gzRes.ok, true);
  assert.ok(gzRes.ok && gzRes.extractedFrom === 'gz' && gzRes.content.includes('connection reset'));

  // 3. JAR/WHL/VSIX ZIP-based package bundle
  const jarBytes = zipSync({ 'META-INF/MANIFEST.MF': strToU8('Manifest-Version: 1.0\nMain-Class: App') });
  const jarRes = await extractUploadedFileContent(toUploadable('tool.jar', jarBytes));
  assert.equal(jarRes.ok, true);
  assert.ok(jarRes.ok && jarRes.content.includes('Main-Class: App'));

  // 4. Macro-enabled Word (.docm) & flat OpenDocument (.fodt)
  const docmBytes = zipSync({
    'word/document.xml': strToU8('<w:document><w:body><w:p><w:r><w:t>Macro Doc Body</w:t></w:r></w:p></w:body></w:document>'),
  });
  const docmRes = await extractUploadedFileContent(toUploadable('memo.docm', docmBytes));
  assert.equal(docmRes.ok, true);
  assert.ok(docmRes.ok && docmRes.content.includes('Macro Doc Body'));

  const fodtBytes = strToU8('<office:document><office:body><text:p>Flat ODF Content</text:p></office:body></office:document>');
  const fodtRes = await extractUploadedFileContent(toUploadable('draft.fodt', fodtBytes));
  assert.equal(fodtRes.ok, true);
  assert.ok(fodtRes.ok && fodtRes.content.includes('Flat ODF Content'));

  // 5. MHTML web archive
  const mhtml = strToU8(
    'Content-Type: multipart/related; boundary="b1"\r\n\r\n--b1\r\nContent-Type: text/html\r\n\r\n<html><body><h1>Saved Page</h1><p>Offline=20snapshot</p></body></html>\r\n--b1--',
  );
  const mhtmlRes = await extractUploadedFileContent(toUploadable('page.mhtml', mhtml));
  assert.equal(mhtmlRes.ok, true);
  assert.ok(mhtmlRes.ok && mhtmlRes.content.includes('Saved Page') && mhtmlRes.content.includes('Offline snapshot'));

  // 6. UTF-16LE with BOM (common on Windows PowerShell / Excel exports)
  const utf16Text = 'Key=Value\nHost=localhost';
  const utf16Bytes = new Uint8Array(2 + utf16Text.length * 2);
  utf16Bytes[0] = 0xff;
  utf16Bytes[1] = 0xfe;
  for (let i = 0; i < utf16Text.length; i++) {
    const code = utf16Text.charCodeAt(i);
    utf16Bytes[2 + i * 2] = code & 0xff;
    utf16Bytes[2 + i * 2 + 1] = (code >> 8) & 0xff;
  }
  const utf16Res = await extractUploadedFileContent(toUploadable('export.reg', utf16Bytes));
  assert.equal(utf16Res.ok, true);
  assert.ok(utf16Res.ok && utf16Res.content.includes('Host=localhost'));

  // 7. Dotfiles & extensionless files
  const envRes = await extractUploadedFileContent(toUploadable('.env.local', strToU8('PORT=3000')));
  assert.equal(envRes.ok, true);
  const makeRes = await extractUploadedFileContent(toUploadable('Makefile', strToU8('build:\n\tnpm run build')));
  assert.equal(makeRes.ok, true);

  // 8. Expanded accept strings include new types
  for (const token of ['.tar', '.gz', '.tgz', '.docm', '.mhtml', '.ics', '.diff', '.wgsl', 'text/*']) {
    assert.ok(FILES_PANEL_UPLOAD_ACCEPT.includes(token), `Files accept missing ${token}`);
    assert.ok(CHAT_COMPOSER_UPLOAD_ACCEPT.includes(token), `Chat accept missing ${token}`);
  }
  assert.ok(CHAT_COMPOSER_UPLOAD_ACCEPT.includes('image/avif'));
});

test('UploadPreviewStrip renders horizontal-scroll cards with file-type symbols, middle-truncated long names, and visible image thumbnails', async () => {
  const { UploadPreviewStrip, formatUploadPreviewFilename } = await import(
    '../src/components/chat/UploadPreviewStrip.tsx'
  );

  assert.equal(formatUploadPreviewFilename('Final_Review.pdf'), 'Final_Review.pdf');
  const shortened = formatUploadPreviewFilename('305_post_midterm_extra_practice_guide.pdf', 24);
  assert.ok(shortened.includes('...'));
  assert.ok(shortened.startsWith('305_post'));
  assert.ok(shortened.endsWith('.pdf'));

  const html = renderToStaticMarkup(
    React.createElement(UploadPreviewStrip, {
      variant: 'composer',
      files: [
        { name: '305_post_midterm_practice.pdf', content: 'Page 1' },
        { name: 'schema.sql', content: 'SELECT 1;' },
        { name: 'bundle.tar.gz', content: 'archive' },
      ],
      images: [
        {
          id: 'img_1',
          name: 'mockup-shot.png',
          mimeType: 'image/png',
          dataUrl:
            'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
          width: 800,
          height: 600,
          sizeBytes: 2400,
        },
      ],
      onRemoveFile: () => {},
      onClearAllFiles: () => {},
      onRemoveImage: () => {},
      onPreviewImage: () => {},
    }),
  );

  assert.ok(html.includes('data-testid="composer-upload-previews-rail"'));
  assert.ok(html.includes('overflow-x-auto'));
  assert.ok(html.includes('data-testid="file-type-icon-pdf"'));
  assert.ok(html.includes('data-testid="file-type-icon-sql"'));
  assert.ok(html.includes('data-testid="file-type-icon-archive"'));
  assert.ok(html.includes('>PDF<'));
  assert.ok(html.includes('>SQL<'));
  assert.ok(html.includes('data-testid="composer-attached-image"'));
  assert.ok(html.includes('object-cover'));
  assert.ok(html.includes('800×600'));
  assert.ok(html.includes('Clear all (3 files)'));
});
