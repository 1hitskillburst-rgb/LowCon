import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const ROOT_DIR = process.cwd();
const require = createRequire(import.meta.url);
const { ensureDesktopIcons } = require('../desktop/ensureIcons.cjs') as {
  ensureDesktopIcons: (buildDir?: string, force?: boolean) => {
    pngPath: string;
    icoPath: string;
    generated: boolean;
  };
};

test('public/icon.svg matches the interlocking LowCon logo mark geometry', () => {
  const svg = fs.readFileSync(path.join(ROOT_DIR, 'public', 'icon.svg'), 'utf8');
  assert.match(svg, /fill="#596FB1"/);
  assert.match(svg, /rotate\(50 8 8\)/);
  assert.match(svg, /M 4\.5 0 H 16 V 7\.2/);
  assert.match(svg, /M 11\.5 16 H 0 V 8\.8/);
});

test('desktop/build/icon.png is a valid 512x512 RGBA PNG', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lowcon-icons-png-'));
  try {
    const { pngPath } = ensureDesktopIcons(tmpDir, true);
    const buf = fs.readFileSync(pngPath);
    assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    // IHDR width and height follow the 8-byte signature + 4-byte length + 'IHDR'
    assert.equal(buf.subarray(12, 16).toString('ascii'), 'IHDR');
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    assert.equal(width, 512);
    assert.equal(height, 512);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('desktop/build/icon.ico contains standard Windows taskbar and HiDPI icon sizes', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lowcon-icons-ico-'));
  try {
    const { icoPath } = ensureDesktopIcons(tmpDir, true);
    const buf = fs.readFileSync(icoPath);
    assert.equal(buf.readUInt16LE(0), 0); // reserved
    assert.equal(buf.readUInt16LE(2), 1); // ICO type
    const count = buf.readUInt16LE(4);
    assert.ok(count >= 6, `Expected at least 6 icon entries, got ${count}`);

    const sizes: number[] = [];
    for (let i = 0; i < count; i += 1) {
      const entryOffset = 6 + i * 16;
      const width = buf.readUInt8(entryOffset) || 256;
      const height = buf.readUInt8(entryOffset + 1) || 256;
      const bytesInRes = buf.readUInt32LE(entryOffset + 8);
      const imageOffset = buf.readUInt32LE(entryOffset + 12);
      assert.equal(width, height);
      assert.ok(bytesInRes > 0 && imageOffset + bytesInRes <= buf.length);
      // PNG-compressed ICO frames preserve clean alpha channels across Windows 10/11 DPI scales
      assert.equal(buf.subarray(imageOffset, imageOffset + 8).toString('hex'), '89504e470d0a1a0a');
      sizes.push(width);
    }

    for (const required of [16, 24, 32, 48, 64, 128, 256]) {
      assert.ok(sizes.includes(required), `icon.ico missing ${required}x${required} frame`);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('desktop/main.cjs configures distinct packaged/workspace AppUserModelId and win32 taskbar icon details', () => {
  const mainSource = fs.readFileSync(path.join(ROOT_DIR, 'desktop', 'main.cjs'), 'utf8');
  assert.match(mainSource, /app\.isPackaged\s*\?\s*'com\.lowcon\.workbench'\s*:\s*'com\.lowcon\.workbench\.workspace'/);
  assert.match(mainSource, /app\.setAppUserModelId\(DESKTOP_APP_ID\)/);
  assert.match(mainSource, /mainWindow\.setIcon\(iconPath\)/);
  assert.match(mainSource, /mainWindow\.setAppDetails\(/);
});

test('desktop/main.cjs and preload.cjs configure integrated hidden titlebar and theme sync', () => {
  const mainSource = fs.readFileSync(path.join(ROOT_DIR, 'desktop', 'main.cjs'), 'utf8');
  const preloadSource = fs.readFileSync(path.join(ROOT_DIR, 'desktop', 'preload.cjs'), 'utf8');
  assert.match(mainSource, /titleBarStyle:\s*'hidden'/);
  assert.match(mainSource, /titleBarOverlay:/);
  assert.match(mainSource, /lowcon:set-titlebar-theme/);
  assert.match(preloadSource, /setTitleBarTheme:\s*\(theme\)\s*=>\s*ipcRenderer\.invoke\('lowcon:set-titlebar-theme'/);
});
