import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const EXT_DIR = path.join(ROOT, 'chrome-extension');
const ICONS_DIR = path.join(EXT_DIR, 'icons');
const ZIP_OUT = path.join(ROOT, 'client', 'public', 'rewardcoach-chrome-extension.zip');
const ZIP_PREFIX = 'rewardcoach-offers-extension/';

// Standard CRC32 lookup table (IEEE 802.3)
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i += 1) {
  let c = i;
  for (let k = 0; k < 8; k += 1) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, crcInput, crcBuf]);
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function sdRoundedBox(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - (hw - r);
  const qy = Math.abs(py - cy) - (hh - r);
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - r;
}

function sdFourPointSpark(px, py, cx, cy, radius) {
  const dx = Math.abs(px - cx) / radius;
  const dy = Math.abs(py - cy) / radius;
  // Crisp astroid-inspired 4-point star
  const star = Math.pow(dx + 1e-6, 0.55) + Math.pow(dy + 1e-6, 0.55) - 1;
  return star * radius * 0.55;
}

function blendOver(bg, fg, alpha) {
  const a = clamp01(alpha);
  return [
    Math.round(bg[0] * (1 - a) + fg[0] * a),
    Math.round(bg[1] * (1 - a) + fg[1] * a),
    Math.round(bg[2] * (1 - a) + fg[2] * a),
    Math.round(Math.max(bg[3], a * 255)),
  ];
}

function renderIconPng(size) {
  const bgColor = [0x17, 0x32, 0x2a]; // #17322a RewardCoach forest accent
  const bgHighlight = [0x21, 0x45, 0x3a]; // subtle top sheen
  const fgColor = [0xf8, 0xf7, 0xf4]; // #f8f7f4 warm editorial off-white
  const aa = 0.85 / size;

  const rawRows = Buffer.alloc(size * (1 + size * 4));
  let offset = 0;

  for (let y = 0; y < size; y += 1) {
    rawRows[offset] = 0; // filter byte: None
    offset += 1;
    const ny = (y + 0.5) / size;

    for (let x = 0; x < size; x += 1) {
      const nx = (x + 0.5) / size;

      // Rounded-square badge SDF
      const badgeDist = sdRoundedBox(nx, ny, 0.5, 0.5, 0.46, 0.46, 0.21);
      const badgeAlpha = 1 - smoothstep(-aa, aa, badgeDist);

      let pixel = [0, 0, 0, 0];
      if (badgeAlpha > 0) {
        const sheen = clamp01((1 - ny) * 0.55);
        const baseRgb = [
          Math.round(bgColor[0] * (1 - sheen) + bgHighlight[0] * sheen),
          Math.round(bgColor[1] * (1 - sheen) + bgHighlight[1] * sheen),
          Math.round(bgColor[2] * (1 - sheen) + bgHighlight[2] * sheen),
        ];
        pixel = [baseRgb[0], baseRgb[1], baseRgb[2], Math.round(badgeAlpha * 255)];

        // Geometric credit card mark (slightly lowered-left so spark breathes cleanly top-right)
        const cardOuter = sdRoundedBox(nx, ny, 0.435, 0.59, 0.275, 0.185, 0.052);
        const cardAlpha = 1 - smoothstep(-aa, aa, cardOuter);

        // Cutout magnetic stripe band across upper part of card
        const stripeDist = sdRoundedBox(nx, ny, 0.435, 0.51, 0.29, 0.034, 0.004);
        const stripeCut = 1 - smoothstep(-aa, aa, stripeDist);

        // Cutout subtle small chip bar lower-left
        const chipDist = sdRoundedBox(nx, ny, 0.295, 0.655, 0.054, 0.038, 0.013);
        const chipCut = 1 - smoothstep(-aa, aa, chipDist);

        const cardMask = clamp01(cardAlpha * (1 - stripeCut * 0.94) * (1 - chipCut * 0.88));

        // 4-point spark mark top-right
        const sparkDist = sdFourPointSpark(nx, ny, 0.745, 0.275, 0.12);
        const sparkAlpha = 1 - smoothstep(-aa, aa, sparkDist);

        const markAlpha = Math.max(cardMask, sparkAlpha) * badgeAlpha;
        if (markAlpha > 0) {
          pixel = blendOver(pixel, fgColor, markAlpha);
        }
      }

      rawRows[offset] = pixel[0];
      rawRows[offset + 1] = pixel[1];
      rawRows[offset + 2] = pixel[2];
      rawRows[offset + 3] = pixel[3];
      offset += 4;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression deflate
  ihdr[11] = 0; // filter adaptive
  ihdr[12] = 0; // no interlace

  const idat = zlib.deflateSync(rawRows, { level: 9 });
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  return Buffer.concat([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', idat),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function collectFilesRecursive(dir, baseDir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.name === '.DS_Store' || entry.name === 'Thumbs.db') continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectFilesRecursive(fullPath, baseDir));
    } else if (entry.isFile()) {
      const relPosix = path.relative(baseDir, fullPath).split(path.sep).join('/');
      files.push({ fullPath, relPosix });
    }
  }
  return files.sort((a, b) => a.relPosix.localeCompare(b.relPosix));
}

function buildZipBuffer(entries) {
  // Deterministic DOS timestamp: 2027-01-01 00:00:00
  const dosTime = 0x0000;
  const dosDate = ((2027 - 1980) << 9) | (1 << 5) | 1;

  const localParts = [];
  const centralParts = [];
  let localOffset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(ZIP_PREFIX + entry.relPosix, 'utf8');
    const uncompressed = fs.readFileSync(entry.fullPath);
    const compressed = zlib.deflateRawSync(uncompressed, { level: 9 });
    const fileCrc = crc32(uncompressed);

    // Local file header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // signature
    localHeader.writeUInt16LE(20, 4); // version needed (2.0)
    localHeader.writeUInt16LE(0x0800, 6); // general purpose bit flag (UTF-8)
    localHeader.writeUInt16LE(8, 8); // compression method: deflate
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(fileCrc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(uncompressed.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra field length

    localParts.push(localHeader, nameBuf, compressed);

    // Central directory header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // signature
    centralHeader.writeUInt16LE((3 << 8) | 20, 4); // version made by: UNIX, 2.0
    centralHeader.writeUInt16LE(20, 6); // version needed (2.0)
    centralHeader.writeUInt16LE(0x0800, 8); // flags (UTF-8)
    centralHeader.writeUInt16LE(8, 10); // deflate
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(fileCrc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(uncompressed.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra length
    centralHeader.writeUInt16LE(0, 32); // comment length
    centralHeader.writeUInt16LE(0, 34); // disk number start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE((0o100644 << 16) >>> 0, 38); // external attrs (-rw-r--r--)
    centralHeader.writeUInt32LE(localOffset, 42); // relative offset of local header

    centralParts.push(centralHeader, nameBuf);
    localOffset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); // EOCD signature
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // disk with central dir
  eocd.writeUInt16LE(entries.length, 8); // entries on this disk
  eocd.writeUInt16LE(entries.length, 10); // total entries
  eocd.writeUInt32LE(centralDirBuf.length, 12); // central dir size
  eocd.writeUInt32LE(localOffset, 16); // central dir offset
  eocd.writeUInt16LE(0, 20); // comment length

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

function main() {
  fs.mkdirSync(ICONS_DIR, { recursive: true });
  const sizes = [16, 48, 128];
  for (const size of sizes) {
    const iconBuf = renderIconPng(size);
    const outPath = path.join(ICONS_DIR, `icon${size}.png`);
    fs.writeFileSync(outPath, iconBuf);
    console.log(`Generated ${path.relative(ROOT, outPath)} (${iconBuf.length} bytes)`);
  }

  const files = collectFilesRecursive(EXT_DIR, EXT_DIR);
  const zipBuf = buildZipBuffer(files);
  fs.mkdirSync(path.dirname(ZIP_OUT), { recursive: true });
  fs.writeFileSync(ZIP_OUT, zipBuf);
  console.log(`Packed ${files.length} files into ${path.relative(ROOT, ZIP_OUT)} (${zipBuf.length} bytes)`);
}

main();
