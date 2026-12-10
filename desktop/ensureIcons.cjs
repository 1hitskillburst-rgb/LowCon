const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

// Exact geometry from public/icon.svg (viewBox 0 0 24 24):
//   <rect x="0.5" y="0.5" width="23" height="23" rx="5.5" fill="#F7F8F9" stroke="#D8DEE6" stroke-width="0.35" />
//   <g transform="translate(4 4) rotate(50 8 8)" fill="#596FB1">
//     <path d="M 4.5 0 H 16 V 7.2 H 13.3 V 2.7 H 7.2 V 11.4 H 4.5 Z" />
//     <path d="M 11.5 16 H 0 V 8.8 H 2.7 V 13.3 H 8.8 V 4.6 H 11.5 Z" />
//   </g>

const INV_ANGLE = (-50 * Math.PI) / 180;
const COS_INV = Math.cos(INV_ANGLE);
const SIN_INV = Math.sin(INV_ANGLE);

const BG_R = 0xf7;
const BG_G = 0xf8;
const BG_B = 0xf9;

const STROKE_R = 0xd8;
const STROKE_G = 0xde;
const STROKE_B = 0xe6;

const MARK_R = 0x59;
const MARK_G = 0x6f;
const MARK_B = 0xb1;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodeRgbaPng(width, height, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.writeUInt8(8, 8); // bit depth
  ihdr.writeUInt8(6, 9); // RGBA
  ihdr.writeUInt8(0, 10);
  ihdr.writeUInt8(0, 11);
  ihdr.writeUInt8(0, 12);

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter type 0 (None)
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', idat),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function roundedRectSdf(x, y) {
  // Rect x=0.5..23.5, y=0.5..23.5 -> center (12, 12), half-size (11.5, 11.5), rx=5.5
  const qx = Math.abs(x - 12) - 6.0;
  const qy = Math.abs(y - 12) - 6.0;
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - 5.5;
}

function isInsideLogoMark(x, y) {
  // Inverse of translate(4, 4) rotate(50 8 8)
  const dx = x - 12;
  const dy = y - 12;
  const u = 8 + dx * COS_INV - dy * SIN_INV;
  const v = 8 + dx * SIN_INV + dy * COS_INV;

  // Upper interlocking arm: M 4.5 0 H 16 V 7.2 H 13.3 V 2.7 H 7.2 V 11.4 H 4.5 Z
  if (
    (u >= 4.5 && u <= 16.0 && v >= 0.0 && v <= 2.7) ||
    (u >= 4.5 && u <= 7.2 && v >= 0.0 && v <= 11.4) ||
    (u >= 13.3 && u <= 16.0 && v >= 0.0 && v <= 7.2)
  ) {
    return true;
  }

  // Lower interlocking arm: M 11.5 16 H 0 V 8.8 H 2.7 V 13.3 H 8.8 V 4.6 H 11.5 Z
  if (
    (u >= 0.0 && u <= 11.5 && v >= 13.3 && v <= 16.0) ||
    (u >= 8.8 && u <= 11.5 && v >= 4.6 && v <= 16.0) ||
    (u >= 0.0 && u <= 2.7 && v >= 8.8 && v <= 16.0)
  ) {
    return true;
  }

  return false;
}

function renderLowConIconPng(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const ss = size <= 64 ? 4 : 2;
  const invSamples = 1 / (ss * ss);
  const scale = 24 / size;

  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let rAcc = 0;
      let gAcc = 0;
      let bAcc = 0;
      let aAcc = 0;

      for (let sy = 0; sy < ss; sy += 1) {
        const y = (py + (sy + 0.5) / ss) * scale;
        for (let sx = 0; sx < ss; sx += 1) {
          const x = (px + (sx + 0.5) / ss) * scale;
          const d = roundedRectSdf(x, y);
          if (d > 0.175) continue;

          let sr;
          let sg;
          let sb;
          if (d >= -0.175) {
            sr = STROKE_R;
            sg = STROKE_G;
            sb = STROKE_B;
          } else if (isInsideLogoMark(x, y)) {
            sr = MARK_R;
            sg = MARK_G;
            sb = MARK_B;
          } else {
            sr = BG_R;
            sg = BG_G;
            sb = BG_B;
          }
          rAcc += sr;
          gAcc += sg;
          bAcc += sb;
          aAcc += 1;
        }
      }

      const idx = (py * size + px) * 4;
      if (aAcc > 0) {
        rgba[idx] = Math.round(rAcc / aAcc);
        rgba[idx + 1] = Math.round(gAcc / aAcc);
        rgba[idx + 2] = Math.round(bAcc / aAcc);
        rgba[idx + 3] = Math.round(aAcc * invSamples * 255);
      }
    }
  }

  return encodeRgbaPng(size, size, rgba);
}

function packIcoFromPngFrames(frames) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(frames.length, 4);

  const entries = [];
  let offset = 6 + frames.length * 16;
  for (const frame of frames) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(frame.size >= 256 ? 0 : frame.size, 0);
    entry.writeUInt8(frame.size >= 256 ? 0 : frame.size, 1);
    entry.writeUInt8(0, 2);
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(frame.buf.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += frame.buf.length;
  }

  return Buffer.concat([header, ...entries, ...frames.map((f) => f.buf)]);
}

function ensureDesktopIcons(buildDir = path.join(__dirname, 'build'), force = false) {
  const pngPath = path.join(buildDir, 'icon.png');
  const icoPath = path.join(buildDir, 'icon.ico');
  const needPng = force || !fs.existsSync(pngPath);
  const needIco = force || !fs.existsSync(icoPath);

  if (!needPng && !needIco) {
    return { pngPath, icoPath, generated: false };
  }

  fs.mkdirSync(buildDir, { recursive: true });
  if (needPng) {
    fs.writeFileSync(pngPath, renderLowConIconPng(512));
  }
  if (needIco) {
    const icoSizes = [16, 24, 32, 48, 64, 128, 256];
    const frames = icoSizes.map((size) => ({ size, buf: renderLowConIconPng(size) }));
    fs.writeFileSync(icoPath, packIcoFromPngFrames(frames));
  }
  return { pngPath, icoPath, generated: true };
}

if (require.main === module) {
  const force = process.argv.includes('--force');
  ensureDesktopIcons(path.join(__dirname, 'build'), force);
}

module.exports = {
  ensureDesktopIcons,
  renderLowConIconPng,
  packIcoFromPngFrames,
};
