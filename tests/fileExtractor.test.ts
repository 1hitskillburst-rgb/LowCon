import assert from 'node:assert/strict';
import test from 'node:test';
import { zipSync, strToU8 } from 'fflate';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChatView } from '../src/components/chat/ChatView';
import { FileTypeIcon, resolveFileTypeKind } from '../src/components/chat/FileTypeIcon';
import { createDefaultModels } from '../src/core/storage';
import {
  CHAT_COMPOSER_UPLOAD_ACCEPT,
  extractUploadedFileContent,
  FILES_PANEL_UPLOAD_ACCEPT,
  type UploadableFileLike,
} from '../src/core/fileExtractor';
import type { Session } from '../src/core/types';

function toUploadable(name: string, bytes: Uint8Array, type = ''): UploadableFileLike {
  return {
    name,
    type,
    size: bytes.byteLength,
    arrayBuffer: async () => bytes.slice().buffer,
  };
}

function buildMinimalPdf(pageLines: string[][]): Uint8Array {
  // Objects: 1=Catalog, 2=Pages, 3=Font, then pairs (Page + Stream) per page
  const objects: string[] = [];
  const pageIds: number[] = [];
  const fontObjId = 3;

  let nextId = 4;
  const pageObjects: string[] = [];
  for (const lines of pageLines) {
    const pageId = nextId++;
    const contentId = nextId++;
    pageIds.push(pageId);
    const stream = lines
      .map((line, idx) => `BT /F1 12 Tf 72 ${720 - idx * 18} Td (${line}) Tj ET`)
      .join('\n');
    pageObjects.push(
      `${pageId} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentId} 0 R /Resources << /Font << /F1 ${fontObjId} 0 R >> >> >> endobj`,
      `${contentId} 0 obj << /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream endobj`,
    );
  }

  objects.push(
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    `2 0 obj << /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >> endobj`,
    '3 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
    ...pageObjects,
  );

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${obj}\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return new Uint8Array(Buffer.from(pdf, 'utf8'));
}

test('extractUploadedFileContent extracts multi-page PDF text cleanly with page headers', async () => {
  const pdfBytes = buildMinimalPdf([
    ['LowCon Spec Overview', 'Context limit stays tight'],
    ['Appendix Page Two', 'Verified offline extraction'],
  ]);
  const res = await extractUploadedFileContent(toUploadable('spec.pdf', pdfBytes, 'application/pdf'));
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.extractedFrom, 'pdf');
  assert.ok(res.content.includes('[Extracted text from spec.pdf · 2 pages]'));
  assert.ok(res.content.includes('--- Page 1 ---'));
  assert.ok(res.content.includes('LowCon Spec Overview'));
  assert.ok(res.content.includes('--- Page 2 ---'));
  assert.ok(res.content.includes('Verified offline extraction'));
});

test('extractUploadedFileContent reports actionable message for scanned empty-text PDF', async () => {
  const emptyPdf = buildMinimalPdf([[]]);
  const res = await extractUploadedFileContent(toUploadable('scan.pdf', emptyPdf, 'application/pdf'));
  assert.equal(res.ok, false);
  if (res.ok) return;
  assert.ok(res.error.includes('No selectable text found'));
});

test('extractUploadedFileContent parses DOCX paragraphs and tables', async () => {
  const docxBytes = zipSync({
    'word/document.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          <w:p><w:r><w:t>Project Summary &amp; Plan</w:t></w:r></w:p>
          <w:tbl>
            <w:tr>
              <w:tc><w:p><w:r><w:t>Milestone</w:t></w:r></w:p></w:tc>
              <w:tc><w:p><w:r><w:t>Status</w:t></w:r></w:p></w:tc>
            </w:tr>
            <w:tr>
              <w:tc><w:p><w:r><w:t>v1.1 Uploads</w:t></w:r></w:p></w:tc>
              <w:tc><w:p><w:r><w:t>Complete</w:t></w:r></w:p></w:tc>
            </w:tr>
          </w:tbl>
        </w:body>
      </w:document>`,
    ),
  });

  const res = await extractUploadedFileContent(toUploadable('plan.docx', docxBytes));
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.extractedFrom, 'docx');
  assert.ok(res.content.includes('Project Summary & Plan'));
  assert.ok(res.content.includes('| Milestone | Status |'));
  assert.ok(res.content.includes('| v1.1 Uploads | Complete |'));
});

test('extractUploadedFileContent parses XLSX shared strings and worksheets', async () => {
  const xlsxBytes = zipSync({
    'xl/workbook.xml': strToU8(
      `<workbook><sheets><sheet name="Quarterly Metrics" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ),
    'xl/sharedStrings.xml': strToU8(
      `<sst><si><t>Quarter</t></si><si><t>Latency ms</t></si><si><t>Q1</t></si></sst>`,
    ),
    'xl/worksheets/sheet1.xml': strToU8(
      `<worksheet><sheetData>
        <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>
        <row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>42.5</v></c></row>
      </sheetData></worksheet>`,
    ),
  });

  const res = await extractUploadedFileContent(toUploadable('metrics.xlsx', xlsxBytes));
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.extractedFrom, 'xlsx');
  assert.ok(res.content.includes('### Sheet: Quarterly Metrics'));
  assert.ok(res.content.includes('Quarter\tLatency ms'));
  assert.ok(res.content.includes('Q1\t42.5'));
});

test('extractUploadedFileContent parses PPTX slides in numeric order with speaker notes', async () => {
  const pptxBytes = zipSync({
    'ppt/slides/slide2.xml': strToU8(
      `<p:sld><a:p><a:r><a:t>Architecture Deep Dive</a:t></a:r></a:p></p:sld>`,
    ),
    'ppt/slides/slide1.xml': strToU8(
      `<p:sld><a:p><a:r><a:t>Welcome to LowCon</a:t></a:r></a:p></p:sld>`,
    ),
    'ppt/notesSlides/notesSlide1.xml': strToU8(
      `<p:notes><a:p><a:r><a:t>Keep intro under 2 minutes</a:t></a:r></a:p></p:notes>`,
    ),
  });

  const res = await extractUploadedFileContent(toUploadable('deck.pptx', pptxBytes));
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.extractedFrom, 'pptx');
  const idx1 = res.content.indexOf('--- Slide 1 ---');
  const idx2 = res.content.indexOf('--- Slide 2 ---');
  assert.ok(idx1 >= 0 && idx2 > idx1);
  assert.ok(res.content.includes('[Speaker Notes]\nKeep intro under 2 minutes'));
});

test('extractUploadedFileContent extracts ODT, EPUB, RTF, IPYNB, EML, and ZIP manifests', async () => {
  const odt = zipSync({
    'content.xml': strToU8(
      `<office:document-content><office:body><text:h>ODT Heading</text:h><text:p>OpenDocument body paragraph.</text:p></office:body></office:document-content>`,
    ),
  });
  const odtRes = await extractUploadedFileContent(toUploadable('memo.odt', odt));
  assert.equal(odtRes.ok, true);
  assert.ok(odtRes.ok && odtRes.content.includes('OpenDocument body paragraph.'));

  const epub = zipSync({
    'OEBPS/chap1.xhtml': strToU8(`<html><body><h1>Chapter One</h1><p>Book text here.</p></body></html>`),
  });
  const epubRes = await extractUploadedFileContent(toUploadable('handbook.epub', epub));
  assert.equal(epubRes.ok, true);
  assert.ok(epubRes.ok && epubRes.content.includes('Chapter One') && epubRes.content.includes('Book text here.'));

  const rtf = strToU8(
    String.raw`{\rtf1\ansi{\fonttbl{\f0 Helvetica;}}Hello \b LowCon\b0\par Second line\tab column\u8212?end}`,
  );
  const rtfRes = await extractUploadedFileContent(toUploadable('contract.rtf', rtf));
  assert.equal(rtfRes.ok, true);
  assert.ok(
    rtfRes.ok &&
      rtfRes.content.includes('Hello LowCon') &&
      rtfRes.content.includes('Second line\tcolumn—end'),
  );

  const ipynb = strToU8(
    JSON.stringify({
      cells: [
        { cell_type: 'markdown', source: ['# Experiment'] },
        {
          cell_type: 'code',
          source: ['print(2 + 2)'],
          outputs: [{ text: ['4\n'], data: { 'image/png': 'HUGE_BASE64_OMITTED' } }],
        },
      ],
    }),
  );
  const ipynbRes = await extractUploadedFileContent(toUploadable('eval.ipynb', ipynb));
  assert.equal(ipynbRes.ok, true);
  assert.ok(
    ipynbRes.ok &&
      ipynbRes.content.includes('## Cell 1 [markdown]') &&
      ipynbRes.content.includes('print(2 + 2)') &&
      ipynbRes.content.includes('4') &&
      !ipynbRes.content.includes('HUGE_BASE64_OMITTED'),
  );

  const eml = strToU8(
    'From: alice@example.com\r\nSubject: Release Notes\r\nContent-Type: text/plain\r\n\r\nPDF uploads now work.',
  );
  const emlRes = await extractUploadedFileContent(toUploadable('notice.eml', eml));
  assert.equal(emlRes.ok, true);
  assert.ok(emlRes.ok && emlRes.content.includes('Subject: Release Notes') && emlRes.content.includes('PDF uploads now work.'));

  const zip = zipSync({ 'src/hello.ts': strToU8('export const hi = "world";') });
  const zipRes = await extractUploadedFileContent(toUploadable('bundle.zip', zip));
  assert.equal(zipRes.ok, true);
  assert.ok(zipRes.ok && zipRes.content.includes('src/hello.ts') && zipRes.content.includes('export const hi'));
});

test('extractUploadedFileContent preserves plain code files and rejects unknown binary garbage', async () => {
  const rust = strToU8('fn main() {\n    println!("ok");\n}\n');
  const okRes = await extractUploadedFileContent(toUploadable('main.rs', rust));
  assert.equal(okRes.ok, true);
  assert.ok(okRes.ok && okRes.content.includes('println!("ok");'));

  const binary = new Uint8Array([0x00, 0x01, 0x02, 0xff, 0x00, 0x10]);
  const badRes = await extractUploadedFileContent(toUploadable('legacy.doc', binary));
  assert.equal(badRes.ok, false);
});

test('accept attributes and FileTypeIcon cover newly supported document types', () => {
  for (const ext of ['.pdf', '.docx', '.xlsx', '.pptx', '.odt', '.epub', '.rtf', '.ipynb', '.eml', '.zip']) {
    assert.ok(FILES_PANEL_UPLOAD_ACCEPT.includes(ext), `Files accept missing ${ext}`);
    assert.ok(CHAT_COMPOSER_UPLOAD_ACCEPT.includes(ext), `Chat accept missing ${ext}`);
  }
  assert.ok(CHAT_COMPOSER_UPLOAD_ACCEPT.includes('image/png'));

  const iconCases: Array<[string, string]> = [
    ['report.pdf', 'pdf'],
    ['brief.docx', 'word'],
    ['ledger.xlsx', 'excel'],
    ['slides.pptx', 'slides'],
    ['manual.epub', 'epub'],
    ['feed.xml', 'xml'],
    ['archive.zip', 'archive'],
  ];
  for (const [filename, expectedKind] of iconCases) {
    assert.equal(resolveFileTypeKind({ filename }), expectedKind);
    const html = renderToStaticMarkup(React.createElement(FileTypeIcon, { filename }));
    assert.ok(html.includes(`data-testid="file-type-icon-${expectedKind}"`));
  }
});

test('ChatView renders multiple composer attachments, Clear all control, and multi-file queued badge', () => {
  const models = createDefaultModels();
  const session: Session = {
    id: 'sess_multi_files',
    title: 'Multi-file Test',
    subtitle: 'Local test',
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    messages: [],
  };

  const html = renderToStaticMarkup(
    React.createElement(ChatView, {
      session,
      models,
      activeModelId: models[0].id,
      onSelectActiveModel: () => {},
      connectedLmModels: [],
      selectedLmModel: '',
      onSelectLmModel: () => {},
      effortLevel: 'medium',
      onChangeEffortLevel: () => {},
      backendLabel: 'LM Studio',
      workerStatus: {
        state: 'loaded',
        modelId: models[0].id,
        modelName: models[0].name,
        backend: 'lmstudio',
        contextLimit: 8192,
      },
      composerText: '',
      onComposerTextChange: () => {},
      attachedFiles: [
        { name: 'spec.pdf', content: 'Alpha page 1\nBeta page 2' },
        { name: 'brief.docx', content: 'Docx summary line' },
      ],
      onAttachFiles: () => {},
      queuedRequest: {
        rawInput: 'Compare both',
        attachedFiles: [
          { name: 'one.ts', content: 'export const a = 1;' },
          { name: 'two.rs', content: 'fn main() {}' },
        ],
      },
      memoryRetrievalEnabled: true,
      onToggleMemoryRetrieval: () => {},
      isGenerating: false,
      hoveredSegment: null,
      onHoverSegment: () => {},
      onSendMessage: () => {},
      onStopGeneration: () => {},
      onNewSession: () => {},
      onSummarizeSession: () => true,
      onReviewSummaries: () => {},
      onOpenSources: () => {},
      onSaveAsNote: () => {},
      onOpenFilePreview: () => {},
    }),
  );

  assert.ok(html.includes('data-testid="composer-attached-files-strip"'));
  assert.ok(html.includes('data-testid="composer-attached-file-spec.pdf"'));
  assert.ok(html.includes('data-testid="composer-attached-file-brief.docx"'));
  assert.ok(html.includes('data-testid="remove-attached-file-spec.pdf"'));
  assert.ok(html.includes('data-testid="remove-attached-file-brief.docx"'));
  assert.ok(html.includes('data-testid="clear-all-attached-files"'));
  assert.ok(html.includes('Clear all (2 files)'));
  assert.ok(html.includes('+2 files'));
  assert.ok(html.includes('data-testid="file-type-icon-pdf"'));
  assert.ok(html.includes('data-testid="file-type-icon-word"'));
});
