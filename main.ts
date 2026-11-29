// news-image-20261128 — main.ts
//
// Draws "THE WORLD IN ONE DAY — SATURDAY 28 NOVEMBER 2026": a newspaper
// front page summing up the day's seven biggest stories, and writes it to
// /output/entry.png (or $MAKEFUN_OUTPUT_DIR/entry.png when run locally).
//
// Written from scratch for this day's news. Node 22+, standard library only
// (node:fs, node:path, node:zlib). No network, no clock, no randomness:
// two runs write byte-identical output. The picture is drawn pixel by pixel
// into a framebuffer, then encoded as a PNG by hand (IHDR / IDAT / IEND,
// zlib deflate, CRC32) — no image library is used anywhere.
//
// Stories (verified 29 Nov 2026, see NOTES-28NOV-VERIFY.md):
//   1. LEAD  Kunar, Afghanistan — blast beside a school: 10 killed, 110 hurt
//   2. Taiwan — DPP 10, KMT 11; nuclear referendum passes, 62% yes
//   3. Los Angeles — M5.0 quake off Manhattan Beach, LAX windows shatter
//   4. Russia claims a record 1,246 Ukrainian drones downed (unverified)
//   5. Victoria — Labor wiped out after 12 years; Coalition 50 projected
//   6. Gaza — drone strike kills 2 MSF staff at a marked clinic (17 total)
//   7. Myanmar — airstrike hits a wedding in Moe Bye: 21 killed, 5 children

import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

// ---------------------------------------------------------------- canvas

const W = 1024;
const H = 1024;
const M = 14; // page margin

type RGB = [number, number, number];

// Palette: newsprint paper, ink, and one accent per story.
const PAPER: RGB = [246, 241, 231];
const PAPER2: RGB = [238, 231, 216];
const INK: RGB = [24, 24, 24];
const INKSOFT: RGB = [74, 70, 62];
const NAVY: RGB = [22, 35, 63];
const NAVY2: RGB = [38, 56, 92];
const RED: RGB = [178, 38, 30];
const REDDARK: RGB = [142, 31, 47];
const GOLD: RGB = [232, 193, 90];
const CREAM: RGB = [250, 246, 236];
const SKY: RGB = [168, 200, 224];
const SKY2: RGB = [122, 164, 198];
const SAND: RGB = [214, 186, 138];
const DIRT: RGB = [176, 142, 96];
const GREEN: RGB = [46, 125, 79];
const GREEN2: RGB = [90, 150, 90];
const ORANGE: RGB = [194, 94, 30];
const YELLOW: RGB = [240, 178, 44];
const GREY: RGB = [120, 124, 128];
const GREY2: RGB = [90, 94, 100];
const DARK: RGB = [28, 36, 64];
const WHITE: RGB = [255, 255, 255];

const px = new Uint8Array(W * H * 3);

function fillAll(c: RGB): void {
  for (let i = 0; i < W * H; i++) {
    px[i * 3] = c[0];
    px[i * 3 + 1] = c[1];
    px[i * 3 + 2] = c[2];
  }
}

function setPixel(x: number, y: number, c: RGB): void {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 3;
  px[i] = c[0];
  px[i + 1] = c[1];
  px[i + 2] = c[2];
}

function fillRect(x: number, y: number, w: number, h: number, c: RGB): void {
  const x0 = Math.max(0, x);
  const y0 = Math.max(0, y);
  const x1 = Math.min(W, x + w);
  const y1 = Math.min(H, y + h);
  for (let yy = y0; yy < y1; yy++) {
    for (let xx = x0; xx < x1; xx++) setPixel(xx, yy, c);
  }
}

function strokeRect(x: number, y: number, w: number, h: number, t: number, c: RGB): void {
  fillRect(x, y, w, t, c);
  fillRect(x, y + h - t, w, t, c);
  fillRect(x, y, t, h, c);
  fillRect(x + w - t, y, t, h, c);
}

function hline(x: number, y: number, w: number, c: RGB): void {
  fillRect(x, y, w, 1, c);
}

function vline(x: number, y: number, h: number, c: RGB): void {
  fillRect(x, y, 1, h, c);
}

// Bresenham line.
function line(x0: number, y0: number, x1: number, y1: number, c: RGB): void {
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  let x = x0;
  let y = y0;
  for (;;) {
    setPixel(x, y, c);
    if (x === x1 && y === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y += sy;
    }
  }
}

function fillCircle(cx: number, cy: number, r: number, c: RGB): void {
  for (let y = cy - r; y <= cy + r; y++) {
    const dy = y - cy;
    const half = Math.floor(Math.sqrt(Math.max(0, r * r - dy * dy)));
    for (let x = cx - half; x <= cx + half; x++) setPixel(x, y, c);
  }
}

function ring(cx: number, cy: number, r: number, t: number, c: RGB): void {
  for (let a = 0; a < 360; a += 2) {
    const rad = (a * Math.PI) / 180;
    for (let k = 0; k < t; k++) {
      setPixel(Math.round(cx + (r + k) * Math.cos(rad)), Math.round(cy + (r + k) * Math.sin(rad)), c);
    }
  }
}

// Filled triangle by scanline interpolation.
function fillTri(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, c: RGB): void {
  const minY = Math.max(0, Math.min(y0, y1, y2));
  const maxY = Math.min(H - 1, Math.max(y0, y1, y2));
  for (let y = minY; y <= maxY; y++) {
    const xs: number[] = [];
    const edges: Array<[number, number, number, number]> = [
      [x0, y0, x1, y1],
      [x1, y1, x2, y2],
      [x2, y2, x0, y0],
    ];
    for (const [ax, ay, bx, by] of edges) {
      if ((ay <= y && by > y) || (by <= y && ay > y)) {
        xs.push(ax + ((y - ay) * (bx - ax)) / (by - ay));
      }
    }
    if (xs.length >= 2) {
      const a = Math.max(0, Math.floor(Math.min(xs[0]!, xs[1]!)));
      const b = Math.min(W - 1, Math.ceil(Math.max(xs[0]!, xs[1]!)));
      for (let x = a; x <= b; x++) setPixel(x, y, c);
    }
  }
}

// A simple 8-point starburst (explosion) centred at (cx, cy).
function starburst(cx: number, cy: number, rOut: number, rIn: number, c: RGB): void {
  for (let k = 0; k < 16; k++) {
    const a0 = (k * Math.PI) / 8;
    const a1 = ((k + 1) * Math.PI) / 8;
    const ro = k % 2 === 0 ? rOut : rIn;
    const ri = k % 2 === 0 ? rIn : rOut;
    fillTri(
      cx,
      cy,
      Math.round(cx + ro * Math.cos(a0)),
      Math.round(cy + ro * Math.sin(a0)),
      Math.round(cx + ri * Math.cos(a1)),
      Math.round(cy + ri * Math.sin(a1)),
      c,
    );
  }
}

// ---------------------------------------------------------------- PNG out

const CRC_TABLE: Uint32Array = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'ascii'), data])), 8 + data.length);
  return out;
}

function encodePNG(): Buffer {
  const raw = Buffer.alloc(H * (1 + W * 3));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 3)] = 0; // filter: none
    Buffer.from(px.buffer, y * W * 3, W * 3).copy(raw, y * (1 + W * 3) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: truecolour RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const idat = deflateSync(raw, { level: 9 });
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

// ---------------------------------------------------------------- 5x7 font
//
// One glyph = 7 rows of 5 bits, most significant bit on the left.
// Uppercase letters, digits and the punctuation the page needs.

const FONT: Record<string, number[]> = {
  A: [0b01110, 0b10001, 0b10001, 0b11111, 0b10001, 0b10001, 0b10001],
  B: [0b11110, 0b10001, 0b10001, 0b11110, 0b10001, 0b10001, 0b11110],
  C: [0b01110, 0b10001, 0b10000, 0b10000, 0b10000, 0b10001, 0b01110],
  D: [0b11110, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b11110],
  E: [0b11111, 0b10000, 0b10000, 0b11110, 0b10000, 0b10000, 0b11111],
  F: [0b11111, 0b10000, 0b10000, 0b11110, 0b10000, 0b10000, 0b10000],
  G: [0b01110, 0b10001, 0b10000, 0b10111, 0b10001, 0b10001, 0b01111],
  H: [0b10001, 0b10001, 0b10001, 0b11111, 0b10001, 0b10001, 0b10001],
  I: [0b01110, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110],
  J: [0b00111, 0b00010, 0b00010, 0b00010, 0b00010, 0b10010, 0b01100],
  K: [0b10001, 0b10010, 0b10100, 0b11000, 0b10100, 0b10010, 0b10001],
  L: [0b10000, 0b10000, 0b10000, 0b10000, 0b10000, 0b10000, 0b11111],
  M: [0b10001, 0b11011, 0b10101, 0b10101, 0b10001, 0b10001, 0b10001],
  N: [0b10001, 0b11001, 0b10101, 0b10011, 0b10001, 0b10001, 0b10001],
  O: [0b01110, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110],
  P: [0b11110, 0b10001, 0b10001, 0b11110, 0b10000, 0b10000, 0b10000],
  Q: [0b01110, 0b10001, 0b10001, 0b10001, 0b10101, 0b10010, 0b01101],
  R: [0b11110, 0b10001, 0b10001, 0b11110, 0b10100, 0b10010, 0b10001],
  S: [0b01111, 0b10000, 0b10000, 0b01110, 0b00001, 0b00001, 0b11110],
  T: [0b11111, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100],
  U: [0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110],
  V: [0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01010, 0b00100],
  W: [0b10001, 0b10001, 0b10001, 0b10101, 0b10101, 0b11011, 0b10001],
  X: [0b10001, 0b10001, 0b01010, 0b00100, 0b01010, 0b10001, 0b10001],
  Y: [0b10001, 0b10001, 0b01010, 0b00100, 0b00100, 0b00100, 0b00100],
  Z: [0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b10000, 0b11111],
  '0': [0b01110, 0b10001, 0b10011, 0b10101, 0b11001, 0b10001, 0b01110],
  '1': [0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110],
  '2': [0b01110, 0b10001, 0b00001, 0b00110, 0b01000, 0b10000, 0b11111],
  '3': [0b11111, 0b00010, 0b00100, 0b00010, 0b00001, 0b10001, 0b01110],
  '4': [0b00010, 0b00110, 0b01010, 0b10010, 0b11111, 0b00010, 0b00010],
  '5': [0b11111, 0b10000, 0b11110, 0b00001, 0b00001, 0b10001, 0b01110],
  '6': [0b00110, 0b01000, 0b10000, 0b11110, 0b10001, 0b10001, 0b01110],
  '7': [0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b01000, 0b01000],
  '8': [0b01110, 0b10001, 0b10001, 0b01110, 0b10001, 0b10001, 0b01110],
  '9': [0b01110, 0b10001, 0b10001, 0b01111, 0b00001, 0b00010, 0b01100],
  ' ': [0, 0, 0, 0, 0, 0, 0],
  '.': [0, 0, 0, 0, 0, 0b01100, 0b01100],
  ',': [0, 0, 0, 0, 0b01100, 0b00100, 0b01000],
  ':': [0, 0b01100, 0b01100, 0, 0b01100, 0b01100, 0],
  ';': [0, 0b01100, 0b01100, 0, 0b01100, 0b00100, 0b01000],
  "'": [0b00100, 0b00100, 0b01000, 0, 0, 0, 0],
  '"': [0b01010, 0b01010, 0, 0, 0, 0, 0],
  '-': [0, 0, 0, 0b01110, 0, 0, 0],
  '·': [0, 0, 0b01100, 0b01100, 0, 0, 0],
  '(': [0b00010, 0b00100, 0b01000, 0b01000, 0b01000, 0b00100, 0b00010],
  ')': [0b01000, 0b00100, 0b00010, 0b00010, 0b00010, 0b00100, 0b01000],
  '%': [0b11001, 0b11010, 0b00010, 0b00100, 0b01000, 0b01011, 0b10011],
  '/': [0b00001, 0b00010, 0b00010, 0b00100, 0b01000, 0b01000, 0b10000],
  '+': [0, 0b00100, 0b00100, 0b11111, 0b00100, 0b00100, 0],
  '=': [0, 0, 0b11111, 0, 0b11111, 0, 0],
  '?': [0b01110, 0b10001, 0b00001, 0b00110, 0b00100, 0, 0b00100],
  '!': [0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0, 0b00100],
  '&': [0b01100, 0b10010, 0b10100, 0b01000, 0b10101, 0b10010, 0b01101],
  '*': [0, 0b10101, 0b01110, 0b11111, 0b01110, 0b10101, 0],
  '#': [0b01010, 0b01010, 0b11111, 0b01010, 0b11111, 0b01010, 0b01010],
  _: [0, 0, 0, 0, 0, 0, 0b11111],
};

function cleanText(s: string): string {
  return s
    .toUpperCase()
    .replace(/[’‘]/g, "'")
    .replace(/[—–]/g, '-')
    .replace(/…/g, '...');
}

function charWidth(scale: number): number {
  return 6 * scale;
}

function textWidth(s: string, scale: number): number {
  const t = cleanText(s);
  return t.length === 0 ? 0 : t.length * charWidth(scale) - scale;
}

function drawGlyph(ch: string, x: number, y: number, scale: number, c: RGB): void {
  const g = FONT[ch];
  if (!g) return;
  for (let row = 0; row < 7; row++) {
    const bits = g[row]!;
    for (let col = 0; col < 5; col++) {
      if (bits & (1 << (4 - col))) {
        fillRect(x + col * scale, y + row * scale, scale, scale, c);
      }
    }
  }
}

function drawText(s: string, x: number, y: number, scale: number, c: RGB): void {
  const t = cleanText(s);
  for (let i = 0; i < t.length; i++) drawGlyph(t[i]!, x + i * charWidth(scale), y, scale, c);
}

function drawTextCentered(s: string, cx: number, y: number, scale: number, c: RGB): void {
  drawText(s, Math.round(cx - textWidth(s, scale) / 2), y, scale, c);
}

// Greedy word wrap: returns lines that fit maxW pixels at the given scale.
function wrapText(s: string, maxW: number, scale: number): string[] {
  const words = cleanText(s).split(' ');
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur === '' ? w : cur + ' ' + w;
    if (textWidth(next, scale) <= maxW || cur === '') cur = next;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur !== '') lines.push(cur);
  return lines;
}

function drawWrapped(s: string, x: number, y: number, maxW: number, scale: number, lh: number, c: RGB): number {
  const lines = wrapText(s, maxW, scale);
  lines.forEach((ln, i) => drawText(ln, x, y + i * lh, scale, c));
  return lines.length;
}

// ---------------------------------------------------------------- scenes
//
// Each scene draws a simple, recognisable picture inside its box
// (x, y, w, h). Flat shapes only — no gradients, no photo, no copied art.

// 1. LEAD — school in Kunar with the depot blast beside it.
function sceneKunar(x: number, y: number, w: number, h: number): void {
  fillRect(x, y, w, h, SKY);
  fillRect(x, y, w, Math.floor(h * 0.42), [196, 220, 236]);
  fillCircle(x + Math.floor(w * 0.84), y + Math.floor(h * 0.16), 22, [250, 224, 150]);
  // Mountains.
  fillTri(x, y + 120, x + 150, y + 120, x + 70, y + 42, [140, 160, 178]);
  fillTri(x + 120, y + 120, x + 300, y + 120, x + 215, y + 55, [120, 142, 164]);
  fillTri(x + 280, y + 120, x + w, y + 120, x + w - 90, y + 60, [140, 160, 178]);
  // Ground.
  fillRect(x, y + 120, w, h - 120, DIRT);
  fillRect(x, y + 120, w, 6, SAND);
  // Schoolhouse.
  const sx = x + 60;
  const sy = y + 130;
  fillRect(sx, sy, 210, 105, [240, 228, 196]);
  fillTri(sx - 12, sy, sx + 222, sy, sx + 105, sy - 42, [150, 70, 50]);
  fillRect(sx, sy, 210, 8, [120, 56, 40]);
  for (let i = 0; i < 3; i++) fillRect(sx + 22 + i * 62, sy + 26, 34, 30, NAVY2);
  fillRect(sx + 92, sy + 62, 26, 43, [90, 60, 40]);
  drawText('SCHOOL', sx + 62, sy + 12, 2, INKSOFT);
  // The blast: starburst + fireball + smoke over the depot roof, right side.
  const bx = x + 420;
  const by = y + 88;
  starburst(bx, by, 66, 30, ORANGE);
  starburst(bx, by, 44, 20, YELLOW);
  fillCircle(bx, by, 26, [250, 200, 60]);
  fillCircle(bx, by, 13, [255, 240, 180]);
  fillCircle(bx - 58, by - 52, 20, GREY);
  fillCircle(bx - 30, by - 66, 26, [150, 150, 150]);
  fillCircle(bx + 6, by - 72, 22, GREY);
  fillCircle(bx + 44, by - 58, 17, [150, 150, 150]);
  // Depot shed, half-hidden by the blast.
  fillRect(x + 380, y + 128, 90, 46, [110, 88, 66]);
  fillTri(x + 374, y + 128, x + 476, y + 128, x + 425, y + 104, [80, 64, 48]);
  // Schoolbags and books scattered on the ground.
  const bags: Array<[number, RGB]> = [
    [sx + 8, RED],
    [sx + 52, NAVY2],
    [sx + 96, GREEN],
    [sx + 150, ORANGE],
  ];
  for (const [bx2, bc] of bags) {
    fillRect(bx2, y + h - 46, 34, 30, bc);
    fillRect(bx2 + 8, y + h - 52, 18, 8, bc);
  }
  fillRect(x + 330, y + h - 30, 40, 6, WHITE);
  fillRect(x + 336, y + h - 24, 30, 6, CREAM);
  // Debris dots.
  fillCircle(x + 300, y + 150, 3, INK);
  fillCircle(x + 250, y + 110, 3, INK);
  fillCircle(x + 470, y + 170, 3, INK);
}

// 2. Taiwan — ballot box in front of the Taipei skyline.
function sceneTaiwan(x: number, y: number, w: number, h: number): void {
  fillRect(x, y, w, h, SKY);
  fillRect(x, y + h - 26, w, 26, [110, 140, 110]);
  // Taipei 101: stacked, tapering tower.
  let tw = 46;
  let ty = y + 12;
  for (let i = 0; i < 5; i++) {
    fillRect(x + 36 + (46 - tw) / 2, ty, tw, 12, NAVY2);
    ty += 12;
    tw -= 6;
  }
  fillRect(x + 52, y + 12 - 8, 14, 8, NAVY2);
  vline(x + 59, y + 4, 4, INK);
  // Other towers.
  fillRect(x + 110, y + 34, 34, 44, [90, 110, 140]);
  fillRect(x + 152, y + 48, 26, 30, [110, 128, 152]);
  fillRect(x + 186, y + 28, 40, 50, [80, 100, 130]);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) fillRect(x + 116 + c * 8, y + 40 + r * 8, 3, 3, GOLD);
    for (let c = 0; c < 3; c++) fillRect(x + 192 + c * 10, y + 34 + r * 9, 3, 3, GOLD);
  }
  // Ballot box, front right.
  const bx = x + w - 108;
  const by = y + h - 66;
  fillRect(bx, by, 84, 40, WHITE);
  strokeRect(bx, by, 84, 40, 2, INK);
  fillRect(bx + 18, by - 12, 48, 12, INK);
  fillRect(bx + 32, by - 30, 20, 20, CREAM);
  strokeRect(bx + 32, by - 30, 20, 20, 1, INK);
  drawText('VOTE', bx + 24, by + 12, 2, RED);
  // A dropped ballot.
  fillRect(bx - 58, by + 26, 34, 12, CREAM);
  strokeRect(bx - 58, by + 26, 34, 12, 1, INK);
}

// 3. Los Angeles — skyline shaking, one tower cracked.
function sceneQuake(x: number, y: number, w: number, h: number): void {
  fillRect(x, y, w, h, [242, 216, 160]);
  fillRect(x, y + h - 22, w, 22, [150, 128, 96]);
  // Buildings.
  fillRect(x + 24, y + 26, 52, 52, [96, 110, 128]);
  fillRect(x + 92, y + 12, 58, 66, NAVY2);
  fillRect(x + 166, y + 34, 46, 44, [120, 132, 148]);
  fillRect(x + 228, y + 20, 56, 58, [86, 100, 120]);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) fillRect(x + 100 + c * 12, y + 20 + r * 14, 5, 6, GOLD);
    for (let c = 0; c < 3; c++) fillRect(x + 236 + c * 14, y + 28 + r * 12, 5, 5, GOLD);
  }
  // Crack across the tall tower.
  line(x + 92, y + 18, x + 112, y + 34, INK);
  line(x + 112, y + 34, x + 100, y + 50, INK);
  line(x + 100, y + 50, x + 122, y + 66, INK);
  line(x + 122, y + 66, x + 110, y + 78, INK);
  // Shaking motion lines.
  for (const [ly, lx] of [
    [y + 30, x + 8],
    [y + 52, x + 160],
    [y + 18, x + 216],
    [y + 60, x + 292],
  ] as Array<[number, number]>) {
    hline(lx, ly, 14, INK);
    hline(lx + 3, ly + 4, 10, INK);
  }
  // A window pane falling.
  fillRect(x + 262, y + 62, 12, 12, [200, 220, 235]);
  strokeRect(x + 262, y + 62, 12, 12, 1, INK);
}

// 4. Russia / Ukraine — drones over a dark sky, orange horizon.
function sceneDrones(x: number, y: number, w: number, h: number): void {
  fillRect(x, y, w, h, DARK);
  // Stars.
  for (const [sx, sy] of [
    [30, 14], [80, 26], [140, 10], [200, 30], [260, 12], [300, 36], [52, 44], [176, 48], [236, 56],
  ] as Array<[number, number]>) {
    fillRect(x + sx, y + sy, 2, 2, WHITE);
  }
  // Horizon glow.
  fillRect(x, y + h - 30, w, 30, [120, 60, 30]);
  fillRect(x, y + h - 22, w, 22, [170, 90, 40]);
  fillRect(x, y + h - 12, w, 12, [40, 40, 44]);
  // Drones: body + four rotor arms.
  const drones: Array<[number, number, number]> = [
    [60, 34, 1],
    [150, 18, 1],
    [230, 44, 1],
    [110, 58, 0],
    [270, 66, 0],
  ];
  for (const [dx, dy, big] of drones) {
    const s = big ? 1 : 0;
    const cx = x + dx;
    const cy = y + dy;
    fillRect(cx - 6 - s * 2, cy - 3, 12 + s * 4, 6, [200, 200, 210]);
    line(cx - 12 - s * 2, cy - 8, cx + 12 + s * 2, cy + 8, [200, 200, 210]);
    line(cx - 12 - s * 2, cy + 8, cx + 12 + s * 2, cy - 8, [200, 200, 210]);
    fillCircle(cx - 12 - s * 2, cy - 8, 3, GREY);
    fillCircle(cx + 12 + s * 2, cy + 8, 3, GREY);
    fillCircle(cx - 12 - s * 2, cy + 8, 3, GREY);
    fillCircle(cx + 12 + s * 2, cy - 8, 3, GREY);
    fillRect(cx - 2, cy - 1, 4, 2, RED);
  }
}

// 5. Victoria — parliament under a rising sun.
function sceneVictoria(x: number, y: number, w: number, h: number): void {
  fillRect(x, y, w, h, [188, 216, 240]);
  fillCircle(x + w - 52, y + 22, 18, YELLOW);
  fillRect(x, y + h - 24, w, 24, GREEN2);
  // Parliament: base, columns, dome.
  const px0 = x + 56;
  const py = y + h - 58;
  fillRect(px0, py, 218, 34, [236, 228, 208]);
  fillRect(px0 - 8, py - 6, 234, 6, [220, 210, 188]);
  for (let i = 0; i < 6; i++) fillRect(px0 + 14 + i * 34, py - 26, 8, 26, [220, 210, 188]);
  fillRect(px0, py - 32, 218, 6, [220, 210, 188]);
  fillCircle(px0 + 109, py - 16, 12, [200, 188, 160]);
  // Small flag on a short pole, kept inside the scene box.
  vline(px0 + 109, py - 34, 10, INK);
  fillRect(px0 + 109, py - 34, 12, 7, RED);
  // Steps.
  fillRect(px0 - 16, py + 34, 250, 5, [200, 190, 168]);
  fillRect(px0 - 24, py + 39, 266, 5, [186, 176, 154]);
}

// 6. Gaza — MSF clinic, white with a red cross.
function sceneGaza(x: number, y: number, w: number, h: number): void {
  fillRect(x, y, w, h, [223, 232, 240]);
  fillRect(x, y + h - 20, w, 20, [190, 180, 160]);
  // Clinic building.
  const cx = x + 46;
  const cy = y + 18;
  fillRect(cx, cy, 190, 56, WHITE);
  strokeRect(cx, cy, 190, 56, 2, INK);
  fillRect(cx, cy, 190, 10, [210, 50, 40]);
  // Red cross sign.
  fillRect(cx + 96, cy + 18, 10, 26, RED);
  fillRect(cx + 88, cy + 26, 26, 10, RED);
  // Windows and door.
  fillRect(cx + 18, cy + 22, 26, 20, NAVY2);
  fillRect(cx + 146, cy + 22, 26, 20, NAVY2);
  fillRect(cx + 100, cy + 52, 22, 22, INKSOFT);
  // MSF flag on a pole.
  vline(cx + 236, cy - 4, 60, INK);
  fillRect(cx + 236, cy - 4, 42, 20, WHITE);
  strokeRect(cx + 236, cy - 4, 42, 20, 1, INK);
  fillRect(cx + 244, cy + 1, 7, 12, RED);
  fillRect(cx + 240, cy + 4, 15, 5, RED);
  // Fence posts.
  for (let i = 0; i < 6; i++) fillRect(x + 20 + i * 52, y + h - 34, 4, 14, INKSOFT);
  hline(x + 20, y + h - 30, 268, INKSOFT);
}

// 7. Myanmar — wedding marquee under a smoke column.
function sceneMyanmar(x: number, y: number, w: number, h: number): void {
  fillRect(x, y, w, h, [240, 217, 181]);
  fillRect(x, y + h - 22, w, 22, [150, 132, 96]);
  // Smoke column on the right.
  fillCircle(x + w - 46, y + 16, 16, GREY);
  fillCircle(x + w - 58, y + 34, 20, [140, 140, 140]);
  fillCircle(x + w - 40, y + 52, 24, GREY2);
  fillCircle(x + w - 56, y + 70, 18, GREY);
  // Marquee: striped tent.
  const mx = x + 34;
  const my = y + 22;
  fillTri(mx, my + 44, mx + 180, my + 44, mx + 90, my, RED);
  fillTri(mx + 30, my + 44, mx + 90, my + 44, mx + 60, my + 14, WHITE);
  fillTri(mx + 90, my + 44, mx + 150, my + 44, mx + 120, my + 14, WHITE);
  fillRect(mx, my + 44, 180, 30, [250, 244, 230]);
  strokeRect(mx, my + 44, 180, 30, 2, INK);
  for (let i = 0; i < 4; i++) fillRect(mx + 14 + i * 44, my + 52, 16, 22, NAVY2);
  // Bunting.
  line(mx - 6, my + 8, mx + 186, my + 8, INK);
  for (let i = 0; i < 8; i++) {
    fillTri(mx + 4 + i * 22, my + 8, mx + 18 + i * 22, my + 8, mx + 11 + i * 22, my + 20, i % 2 === 0 ? RED : GOLD);
  }
  // Flowers at the entrance.
  fillCircle(mx + 84, my + 70, 3, RED);
  fillCircle(mx + 96, my + 70, 3, GOLD);
  fillCircle(mx + 90, my + 64, 3, [220, 120, 160]);
}

// ---------------------------------------------------------------- layout

// One grid panel: scene strip on top, headline, detail lines, tag bar.
function panel(
  x: number,
  y: number,
  w: number,
  h: number,
  scene: (x: number, y: number, w: number, h: number) => void,
  kicker: string,
  headline: string,
  details: string[],
  tag: string,
  accent: RGB,
): void {
  strokeRect(x, y, w, h, 2, INK);
  fillRect(x + 2, y + 2, w - 4, h - 4, CREAM);
  const sceneH = 96;
  scene(x + 2, y + 2, w - 4, sceneH);
  fillRect(x + 2, y + 2 + sceneH, w - 4, 2, INK);
  const tx = x + 12;
  const tw = w - 24;
  // Kicker.
  drawText(kicker, tx, y + sceneH + 12, 2, accent);
  // Headline, wrapped, scale 3.
  const nHead = drawWrapped(headline, tx, y + sceneH + 32, tw, 3, 24, INK);
  // Detail lines, scale 2 — never drawn over the tag bar.
  const tagY = y + h - 34;
  let dy = y + sceneH + 32 + nHead * 24 + 6;
  for (const d of details) {
    if (dy + 17 > tagY) break;
    const n = drawWrapped(d, tx, dy, tw, 2, 17, INKSOFT);
    dy += n * 17;
  }
  // Tag bar along the bottom.
  fillRect(x + 2, tagY, w - 4, 32, accent);
  drawTextCentered(tag, x + w / 2, tagY + 9, 3, WHITE);
}

function build(): void {
  fillAll(PAPER);
  strokeRect(4, 4, W - 8, H - 8, 3, INK);

  // ---- Masthead -------------------------------------------------------
  fillRect(M, M, W - 2 * M, 88, NAVY);
  drawTextCentered('THE WORLD IN ONE DAY', W / 2, M + 10, 6, WHITE);
  drawTextCentered('SATURDAY 28 NOVEMBER 2026', W / 2, M + 54, 4, GOLD);
  fillRect(M, M + 88, W - 2 * M, 5, RED);

  // ---- Lead: Kunar school blast ---------------------------------------
  const ly = 115;
  const lh = 290;
  strokeRect(M, ly, W - 2 * M, lh, 2, INK);
  fillRect(M + 2, ly + 2, W - 2 * M - 4, lh - 4, CREAM);
  const sceneW = 534;
  sceneKunar(M + 2, ly + 2, sceneW, lh - 4);
  fillRect(M + 2 + sceneW, ly + 2, 2, lh - 4, INK);
  const tx = M + 2 + sceneW + 16;
  const tw = W - M - tx - 10;
  drawText('AFGHANISTAN · KUNAR', tx, ly + 16, 2, RED);
  drawWrapped('BLAST BESIDE AFGHAN SCHOOL KILLS 10', tx, ly + 44, tw, 4, 32, INK);
  fillRect(tx, ly + 148, tw, 2, INK);
  drawWrapped(
    'Mining-explosives depot next to classrooms in Asadabad. Most victims children.',
    tx,
    ly + 162,
    tw,
    2,
    18,
    INKSOFT,
  );
  drawText('110 WOUNDED', tx, ly + 240, 5, RED);

  // ---- Grid: six more stories -----------------------------------------
  const gy0 = 413;
  const gh = 292;
  const gw = 330;
  const gap = 8;
  const cols = [M, M + gw + gap, M + 2 * (gw + gap)];
  const rows = [gy0, gy0 + gh + gap];

  panel(
    cols[0]!, rows[0]!, gw, gh, sceneTaiwan,
    'TAIWAN · ELECTION',
    'TAIWAN: DPP SURGES, KMT KEEPS TAIPEI',
    ['DPP 10 · KMT 11 FINAL', 'REFERENDUM: 62% YES', 'CHIANG 53.7% IN TAIPEI'],
    'NUCLEAR: 62% YES',
    GREEN,
  );
  panel(
    cols[1]!, rows[0]!, gw, gh, sceneQuake,
    'UNITED STATES · CALIFORNIA',
    'M5.0 QUAKE SHAKES LOS ANGELES',
    ['OFF MANHATTAN BEACH 9:30', 'LAX WINDOWS SHATTER', 'NO MAJOR DAMAGE'],
    'BIGGEST IN 12 YRS',
    ORANGE,
  );
  panel(
    cols[2]!, rows[0]!, gw, gh, sceneDrones,
    'UKRAINE · DRONE WAR',
    'RUSSIA CLAIMS RECORD 1,246 DRONES DOWNED',
    ['CLAIM UNVERIFIED', 'KYIV: BLACK SEA TRUCE', '9 KILLED IN UKRAINE'],
    '1,246 CLAIMED',
    REDDARK,
  );
  panel(
    cols[0]!, rows[1]!, gw, gh, sceneVictoria,
    'AUSTRALIA · VICTORIA',
    'VICTORIA: LABOR WIPED OUT AFTER 12 YEARS',
    ['COALITION 50 - PROJECTED', 'JESS WILSON, 36, PREMIER', 'CARROLL LOSES HIS SEAT'],
    '50 PROJECTED',
    NAVY2,
  );
  panel(
    cols[1]!, rows[1]!, gw, gh, sceneGaza,
    'GAZA · AID WORKERS',
    'DRONE STRIKE KILLS 2 MSF STAFF IN GAZA',
    ['WATCHMEN AT MARKED CLINIC', 'MSF TOTAL DEAD NOW 17'],
    '2 DEAD · 17 TOTAL',
    RED,
  );
  panel(
    cols[2]!, rows[1]!, gw, gh, sceneMyanmar,
    'MYANMAR · MOE BYE',
    'MYANMAR AIRSTRIKE HITS WEDDING: 21 KILLED',
    ['5 CHILDREN AMONG THE DEAD', '40+ WOUNDED IN MOE BYE', 'SATURDAY STRIKE - AFP'],
    '21 KILLED · 5 KIDS',
    [107, 58, 90],
  );

  // ---- Footer ----------------------------------------------------------
  drawTextCentered(
    'FIGURES AS REPORTED ON 28 NOV 2026 · SOURCES: AP, REUTERS, CEC, ABC, USGS, MSF, AFP',
    W / 2,
    H - 16,
    1,
    INKSOFT,
  );
}

// ---------------------------------------------------------------- run

function main(): void {
  build();
  const png = encodePNG();
  const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, 'entry.png');
  writeFileSync(outPath, png);

  // Gate self-check: read the file back and report what the gate will see.
  const back = readFileSync(outPath);
  const size = statSync(outPath).size;
  const isPng =
    back.length >= 24 &&
    back[0] === 0x89 &&
    back[1] === 0x50 &&
    back[2] === 0x4e &&
    back[3] === 0x47 &&
    back.toString('ascii', 12, 16) === 'IHDR';
  const w = isPng ? back.readUInt32BE(16) : 0;
  const h = isPng ? back.readUInt32BE(20) : 0;
  console.log(`main.ts: wrote ${outPath} (${size} bytes, ${w}x${h} pixels)`);
  if (!isPng) console.error('picture: entry.png is not a PNG');
  if (size > 1048576) console.error(`picture cap: entry.png is ${size} bytes (max 1048576)`);
  if (w > 1024 || h > 1024) console.error(`picture cap: entry.png is ${w}x${h} pixels (max 1024x1024)`);
}

main();
