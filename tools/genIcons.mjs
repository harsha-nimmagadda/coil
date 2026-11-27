// Generates the PNG app icons into public/ from the same shapes as public/icon.svg (no dependencies).
//   node tools/genIcons.mjs
// Shapes are signed-distance functions in the 100x100 space of icon.svg, rasterised per pixel with analytic
// anti-aliasing, then written with a tiny PNG encoder (node:zlib only).
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
};
export function encodePng(w, h, pixels) {
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (stride + 1)] = 0;
    for (let i = 0; i < stride; i++) raw[y * (stride + 1) + 1 + i] = pixels[y * stride + i];
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const hex = (s) => [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
const rrect = (x, y, w, h, r) => {
  const cx = x + w / 2, cy = y + h / 2, hx = w / 2 - r, hy = h / 2 - r;
  return (px, py) => {
    const qx = Math.abs(px - cx) - hx, qy = Math.abs(py - cy) - hy;
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  };
};
const circle = (cx, cy, r) => (px, py) => Math.hypot(px - cx, py - cy) - r;
const polyline = (pts, w) => (px, py) => {
  let d = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
    const dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
    d = Math.min(d, Math.hypot(px - ax - dx * t, py - ay - dy * t));
  }
  return d - w / 2;
};

const COIL = [[30, 70], [30, 30], [70, 30], [70, 62], [42, 62], [42, 42], [58, 42]];

/** Layers drawn in order: [sdf, colour]. `full` = background covers the whole square (maskable). */
function layers(full) {
  const bg = full ? () => -1 : rrect(4, 4, 92, 92, 22);
  return [
    [bg, '#111626'],
    ...(full ? [] : [[(x, y) => Math.abs(rrect(4, 4, 92, 92, 22)(x, y)) - 1.5, '#262d48']]),
    [polyline(COIL, 13), '#166534'],
    [polyline(COIL, 9), '#4ade80'],
    [circle(58, 42, 8.5), '#166534'],
    [circle(58, 42, 7.5), '#4ade80'],
    [circle(60, 39.5, 2), '#ffffff'],
    [circle(60, 44.5, 2), '#ffffff'],
    [circle(30, 79, 4), '#fff1c1'],
  ];
}

function render(size, { full = false, scale = 1 } = {}) {
  const px = new Uint8Array(size * size * 4);
  const ls = layers(full).map(([f, c]) => [f, hex(c)]);
  const k = 100 / size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // icon space, optionally shrunk toward the centre (maskable safe zone)
      const ux = 50 + ((x + 0.5) * k - 50) / scale;
      const uy = 50 + ((y + 0.5) * k - 50) / scale;
      let r = 0, g = 0, b = 0, a = 0;
      for (const [f, [cr, cg, cb]] of ls) {
        const d = f(ux, uy) / (k / scale);
        const cov = Math.max(0, Math.min(1, 0.5 - d));
        if (cov <= 0) continue;
        r = cr * cov + r * (1 - cov);
        g = cg * cov + g * (1 - cov);
        b = cb * cov + b * (1 - cov);
        a = cov + a * (1 - cov);
      }
      const o = (y * size + x) * 4;
      // un-premultiply
      px[o] = a ? Math.round(r / a) : 0;
      px[o + 1] = a ? Math.round(g / a) : 0;
      px[o + 2] = a ? Math.round(b / a) : 0;
      px[o + 3] = Math.round(a * 255);
    }
  }
  return encodePng(size, size, px);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(join(ROOT, 'icon-192.png'), render(192));
  writeFileSync(join(ROOT, 'icon-512.png'), render(512));
  writeFileSync(join(ROOT, 'maskable-512.png'), render(512, { full: true, scale: 0.8 }));
  writeFileSync(join(ROOT, 'apple-touch-icon.png'), render(180, { full: true, scale: 0.9 }));
  console.log('icons written to', ROOT);
}
