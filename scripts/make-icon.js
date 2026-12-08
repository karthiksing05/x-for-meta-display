// Writes public/icon-96.png (the glasses require a PNG icon larger than 52x52).
// Plain Node, no dependencies: a cyan glasses outline on black.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const S = 96;
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public/icon-96.png');

const px = Buffer.alloc(S * S * 4);
const set = (x, y, a) => {
  const i = (y * S + x) * 4;
  const v = Math.max(px[i + 3], Math.round(255 * a));
  px.set([0, 212, 255, v], i);
};
for (let y = 0; y < S; y++) {
  for (let x = 0; x < S; x++) {
    const i = (y * S + x) * 4;
    px.set([0, 0, 0, 255], i);
  }
}
const ring = (cx, cy, r, w) => {
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const d = Math.abs(Math.hypot(x + 0.5 - cx, y + 0.5 - cy) - r);
    if (d < w) set(x, y, Math.min(1, w - d));
  }
};
ring(29, 52, 17, 4);
ring(67, 52, 17, 4);
for (let x = 44; x <= 52; x++) for (let y = 46; y <= 49; y++) set(x, y, 1);

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(S, 0);
ihdr.writeUInt32BE(S, 4);
ihdr.set([8, 6, 0, 0, 0], 8);
const raw = Buffer.alloc((S * 4 + 1) * S);
for (let y = 0; y < S; y++) px.copy(raw, y * (S * 4 + 1) + 1, y * S * 4, (y + 1) * S * 4);

fs.writeFileSync(out, Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw)),
  chunk('IEND', Buffer.alloc(0)),
]));
console.log('Wrote', out);
