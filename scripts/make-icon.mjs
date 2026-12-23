import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const root = path.resolve(import.meta.dirname, '..');
fs.mkdirSync(path.join(root, 'build'), { recursive: true });
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });

const W = 512, H = 512;
const px = new Uint8Array(W * H * 4);

function hexRgb(hex) {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

function blendPixel(idx, rgb, alpha) {
  const a = Math.max(0, Math.min(1, alpha));
  if (a <= 0) return;
  px[idx] = Math.round(px[idx] * (1 - a) + rgb[0] * a);
  px[idx + 1] = Math.round(px[idx + 1] * (1 - a) + rgb[1] * a);
  px[idx + 2] = Math.round(px[idx + 2] * (1 - a) + rgb[2] * a);
}

function inRoundRect(x, y, x0, y0, w, h, r) {
  const cx = Math.max(x0 + r, Math.min(x0 + w - r, x));
  const cy = Math.max(y0 + r, Math.min(y0 + h - r, y));
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

function inRotEllipse(x, y, cx, cy, rx, ry, deg) {
  const rad = deg * Math.PI / 180;
  const dx = x - cx, dy = y - cy;
  const u = dx * Math.cos(rad) + dy * Math.sin(rad);
  const v = -dx * Math.sin(rad) + dy * Math.cos(rad);
  return (u * u) / (rx * rx) + (v * v) / (ry * ry) <= 1;
}

function inPoly(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}

function inCircle(x, y, cx, cy, r) {
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

const blueTop = hexRgb('#5A78FF');
const blueBottom = hexRgb('#3F5CF6');
const white = [255, 255, 255];
const brand = hexRgb('#4D6BFE');

// Tail polygon (right-upper fluke)
const tailPoly = [[292, 226], [352, 166], [396, 112], [396, 168], [444, 206], [352, 250]];

function shapeAlpha(x, y) {
  if (!inRoundRect(x, y, 8, 8, W - 16, H - 16, 116)) return { a: 0, rgb: white };
  const t = y / H;
  const bg = [
    Math.round(blueTop[0] * (1 - t) + blueBottom[0] * t),
    Math.round(blueTop[1] * (1 - t) + blueBottom[1] * t),
    Math.round(blueTop[2] * (1 - t) + blueBottom[2] * t)
  ];

  // Whale body + tail + spout droplets in white
  let body = inRotEllipse(x, y, 238, 278, 132, 86, -16) || inPoly(x, y, tailPoly);
  // Smooth tail connector circle so joint is seamless
  body = body || inCircle(x, y, 330, 212, 34);
  // Spout drops
  const drop = inCircle(x, y, 196, 148, 13) || inCircle(x, y, 232, 132, 16) || inCircle(x, y, 268, 150, 12);
  if (body || drop) {
    // Eye cutout
    if (inCircle(x, y, 192, 264, 10.5)) return { a: 1, rgb: brand };
    // Smile curve (circle ring segment)
    const dSmile = Math.abs(Math.hypot(x - 204, y - 278) - 24);
    const angle = Math.atan2(y - 278, x - 204);
    if (dSmile < 3.4 && angle > 0.22 && angle < 1.25) return { a: 1, rgb: brand };
    return { a: 1, rgb: white };
  }
  return { a: 1, rgb: bg };
}

for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const idx = (y * W + x) * 4;
    let r = 0, g = 0, b = 0, a = 0;
    const N = 3;
    for (let sy = 0; sy < N; sy++) {
      for (let sx = 0; sx < N; sx++) {
        const s = shapeAlpha(x + (sx + 0.5) / N, y + (sy + 0.5) / N);
        r += s.rgb[0] * s.a; g += s.rgb[1] * s.a; b += s.rgb[2] * s.a;
        a += s.a;
      }
    }
    const total = N * N;
    px[idx] = a ? Math.round(r / a) : 0;
    px[idx + 1] = a ? Math.round(g / a) : 0;
    px[idx + 2] = a ? Math.round(b / a) : 0;
    px[idx + 3] = Math.round((a / total) * 255);
  }
}

// Minimal PNG encoder
const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
const raw = Buffer.alloc((W * 4 + 1) * H);
for (let y = 0; y < H; y++) {
  raw[y * (W * 4 + 1)] = 0;
  Buffer.from(px.buffer, y * W * 4, W * 4).copy(raw, y * (W * 4 + 1) + 1);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0))
]);

fs.writeFileSync(path.join(root, 'build', 'icon.png'), png);
fs.writeFileSync(path.join(root, 'dist', 'icon.png'), png);

// ICO with PNG payload (valid on Windows Vista+ and electron-builder)
const icoHeader = Buffer.alloc(22);
icoHeader.writeUInt16LE(0, 0);
icoHeader.writeUInt16LE(1, 2);
icoHeader.writeUInt16LE(1, 4);
icoHeader[6] = 0; // 256
icoHeader[7] = 0;
icoHeader[8] = 0;
icoHeader[9] = 0;
icoHeader.writeUInt16LE(1, 10);
icoHeader.writeUInt16LE(32, 12);
icoHeader.writeUInt32LE(png.length, 14);
icoHeader.writeUInt32LE(22, 18);
fs.writeFileSync(path.join(root, 'build', 'icon.ico'), Buffer.concat([icoHeader, png]));

console.log('Icon generated:', png.length, 'bytes');
