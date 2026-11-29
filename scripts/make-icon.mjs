// Writes build/icon.png (512x512, or: node scripts/make-icon.mjs <size> <out.png>): the same ink-dot-on-paper mark as the tray icon.
// electron-builder turns it into the .ico for the installer and the app.
import fs from 'node:fs';
import zlib from 'node:zlib';

const S = Number(process.argv[2] ?? 512);
const OUT = process.argv[3] ?? 'build/icon.png';
const raw = Buffer.alloc((S * 4 + 1) * S);
const c = (S - 1) / 2;
for (let y = 0; y < S; y++) {
  raw[y * (S * 4 + 1)] = 0;
  for (let x = 0; x < S; x++) {
    const d = Math.hypot(x - c, y - c) / (S / 2);
    const i = y * (S * 4 + 1) + 1 + x * 4;
    const edge = (r) => Math.max(0, Math.min(1, (r - d) * S / 2)); // 1px anti-aliasing
    const outer = edge(0.95), inner = edge(0.45);
    const ink = [20, 20, 20], paper = [239, 237, 231];
    for (let k = 0; k < 3; k++) raw[i + k] = Math.round(ink[k] * (1 - inner) + paper[k] * inner);
    raw[i + 3] = Math.round(outer * 255);
  }
}
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = ~0; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
const chunk = (type, data) => {
  const t = Buffer.from(type);
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, sum]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(S, 0); ihdr.writeUInt32BE(S, 4); ihdr[8] = 8; ihdr[9] = 6;
fs.mkdirSync(OUT.replace(/[\/][^\/]*$/, '') || '.', { recursive: true });
fs.writeFileSync(OUT, Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
]));
console.log('wrote ' + OUT);
