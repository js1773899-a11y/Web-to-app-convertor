// Edit these four lines, then commit. GitHub builds the app from them.
const SITE  = 'https://https://js1773899-a11y.github.io/TypingStars/';
const NAME  = 'Typing Stars';
const PKG   = 'com.webapp.mysite';
const COLOR = '#2D4BFF';

const fs = require('fs');
const zlib = require('zlib');
const { generateProject } = require('./generator');

function crc32(buf) {
  let crc = 0xffffffff;
  for (const b of buf) { crc ^= b; for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1)); }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, r, g, b) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.alloc(1 + size * 3);
  for (let i = 0; i < size; i++) { row[1 + i * 3] = r; row[2 + i * 3] = g; row[3 + i * 3] = b; }
  const raw = Buffer.concat(Array(size).fill(row));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const n = parseInt(COLOR.slice(1), 16);
const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
const icons = {};
for (const [d, s] of Object.entries({ mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 })) icons[d] = png(s, r, g, b);

fs.rmSync('out', { recursive: true, force: true });
fs.mkdirSync('out');
generateProject('out', {
  url: SITE, http: SITE.startsWith('http:'), name: NAME, pkg: PKG, color: COLOR,
  orient: 'auto', keep: true, slug: NAME.toLowerCase().replace(/[^a-z0-9]+/g, '') || 'webapp'
}, icons);
console.log('Project written to out/');
