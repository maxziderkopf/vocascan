/**
 * Erzeugt die App-Icons (PNG) ohne externe Bibliotheken.
 * Aufruf:  node scripts/make-icons.mjs
 *
 * Gezeichnet wird ein Indigo-Verlauf mit einer weißen "Vokabelkarte":
 * zwei Spalten mit Zeilen – das Bildmotiv der App.
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');

// ---------- winziger PNG-Encoder ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // Filter: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- Zeichnen ----------
function mix(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

/** Deckungsgrad eines abgerundeten Rechtecks an Punkt (x,y) – mit weichen Kanten. */
function roundRectCoverage(x, y, rx0, ry0, rx1, ry1, radius) {
  const cx = Math.min(Math.max(x, rx0 + radius), rx1 - radius);
  const cy = Math.min(Math.max(y, ry0 + radius), ry1 - radius);
  const dx = x - cx;
  const dy = y - cy;
  const dist = Math.hypot(dx, dy);
  if (x < rx0 - 1 || x > rx1 + 1 || y < ry0 - 1 || y > ry1 + 1) return 0;
  return Math.min(1, Math.max(0, radius + 0.5 - dist));
}

function drawIcon(size, { maskable }) {
  const px = Buffer.alloc(size * size * 4);
  const pad = maskable ? size * 0.18 : size * 0.06; // maskable braucht Sicherheitsrand
  const bgRadius = maskable ? size / 2 : size * 0.22;
  const from = [79, 70, 229]; // indigo-600
  const to = [124, 58, 237]; // violet-600

  const card = {
    x0: pad + (size - 2 * pad) * 0.12,
    y0: pad + (size - 2 * pad) * 0.16,
    x1: size - pad - (size - 2 * pad) * 0.12,
    y1: size - pad - (size - 2 * pad) * 0.16,
  };
  const cardRadius = size * 0.045;
  const cardW = card.x1 - card.x0;
  const cardH = card.y1 - card.y0;

  // Zeilen: links (Begriff) und rechts (Übersetzung)
  const rows = 4;
  const rowH = cardH * 0.1;
  const rowGap = (cardH - rows * rowH) / (rows + 1);
  const bars = [];
  for (let i = 0; i < rows; i++) {
    const y0 = card.y0 + rowGap * (i + 1) + rowH * i;
    const y1 = y0 + rowH;
    bars.push({ x0: card.x0 + cardW * 0.1, x1: card.x0 + cardW * 0.44, y0, y1 });
    bars.push({ x0: card.x0 + cardW * 0.56, x1: card.x0 + cardW * 0.9, y0, y1 });
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const bg = mix(from, to, (x / size) * 0.45 + (y / size) * 0.55);
      const bgA = maskable ? 1 : roundRectCoverage(x, y, 0, 0, size - 1, size - 1, bgRadius);

      let r = bg[0];
      let g = bg[1];
      let b = bg[2];

      // weiße Karte
      const cardA = roundRectCoverage(x, y, card.x0, card.y0, card.x1, card.y1, cardRadius);
      if (cardA > 0) {
        r = Math.round(r + (255 - r) * cardA);
        g = Math.round(g + (255 - g) * cardA);
        b = Math.round(b + (255 - b) * cardA);
      }

      // Zeilenbalken in Indigo
      for (const bar of bars) {
        const a = roundRectCoverage(x, y, bar.x0, bar.y0, bar.x1, bar.y1, rowH / 2) * cardA;
        if (a > 0) {
          r = Math.round(r + (79 - r) * a);
          g = Math.round(g + (70 - g) * a);
          b = Math.round(b + (229 - b) * a);
        }
      }

      px[i] = r;
      px[i + 1] = g;
      px[i + 2] = b;
      px[i + 3] = Math.round(bgA * 255);
    }
  }
  return encodePng(size, size, px);
}

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(join(OUT_DIR, 'icon-192.png'), drawIcon(192, { maskable: false }));
writeFileSync(join(OUT_DIR, 'icon-512.png'), drawIcon(512, { maskable: false }));
writeFileSync(join(OUT_DIR, 'icon-maskable-512.png'), drawIcon(512, { maskable: true }));
console.log('Icons geschrieben nach', OUT_DIR);
