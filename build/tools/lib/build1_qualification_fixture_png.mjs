import crypto from 'node:crypto';
import zlib from 'node:zlib';

const FONT = Object.freeze({
  A:['01110','10001','10001','11111','10001','10001','10001'], B:['11110','10001','10001','11110','10001','10001','11110'],
  C:['01111','10000','10000','10000','10000','10000','01111'], D:['11110','10001','10001','10001','10001','10001','11110'],
  E:['11111','10000','10000','11110','10000','10000','11111'], F:['11111','10000','10000','11110','10000','10000','10000'],
  G:['01111','10000','10000','10111','10001','10001','01111'], H:['10001','10001','10001','11111','10001','10001','10001'],
  I:['11111','00100','00100','00100','00100','00100','11111'], J:['00111','00010','00010','00010','10010','10010','01100'],
  K:['10001','10010','10100','11000','10100','10010','10001'], L:['10000','10000','10000','10000','10000','10000','11111'],
  M:['10001','11011','10101','10101','10001','10001','10001'], N:['10001','11001','10101','10011','10001','10001','10001'],
  O:['01110','10001','10001','10001','10001','10001','01110'], P:['11110','10001','10001','11110','10000','10000','10000'],
  Q:['01110','10001','10001','10001','10101','10010','01101'], R:['11110','10001','10001','11110','10100','10010','10001'],
  S:['01111','10000','10000','01110','00001','00001','11110'], T:['11111','00100','00100','00100','00100','00100','00100'],
  U:['10001','10001','10001','10001','10001','10001','01110'], V:['10001','10001','10001','10001','10001','01010','00100'],
  W:['10001','10001','10001','10101','10101','10101','01010'], X:['10001','10001','01010','00100','01010','10001','10001'],
  Y:['10001','10001','01010','00100','00100','00100','00100'], Z:['11111','00001','00010','00100','01000','10000','11111'],
  '0':['01110','10001','10011','10101','11001','10001','01110'], '1':['00100','01100','00100','00100','00100','00100','01110'],
  '2':['01110','10001','00001','00010','00100','01000','11111'], '3':['11110','00001','00001','01110','00001','00001','11110'],
  '4':['00010','00110','01010','10010','11111','00010','00010'], '5':['11111','10000','10000','11110','00001','00001','11110'],
  '6':['01110','10000','10000','11110','10001','10001','01110'], '7':['11111','00001','00010','00100','01000','01000','01000'],
  '8':['01110','10001','10001','01110','10001','10001','01110'], '9':['01110','10001','10001','01111','00001','00001','01110'],
  '-':['00000','00000','00000','11111','00000','00000','00000'], '/':['00001','00010','00100','01000','10000','00000','00000'],
  ':':['00000','00100','00100','00000','00100','00100','00000'], '.':['00000','00000','00000','00000','00000','00110','00110'],
  ',':['00000','00000','00000','00000','00110','00110','00100'], ';':['00000','00110','00110','00000','00110','00110','00100'],
  '(':['00010','00100','01000','01000','01000','00100','00010'], ')':['01000','00100','00010','00010','00010','00100','01000'],
  '?':['01110','10001','00001','00010','00100','00000','00100'], ' ':['00000','00000','00000','00000','00000','00000','00000'],
});

const rgb = value => { const text = String(value).replace(/^#/, ''); return [parseInt(text.slice(0, 2), 16), parseInt(text.slice(2, 4), 16), parseInt(text.slice(4, 6), 16), 255]; };
const crcTable = (() => { const table = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; } return table; })();
const chunk = (type, data) => { const name = Buffer.from(type), body = Buffer.concat([name, data]); let crc = 0xffffffff; for (const byte of body) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8); const out = Buffer.alloc(data.length + 12); out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, data.length + 8); return out; };

export function qualificationFixturePng({ width, height, beat = '', lines = [] } = {}) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1600 || height < 900) throw new Error('qualification fixture PNG dimensions are invalid');
  const pixels = Buffer.alloc(width * height * 4);
  const put = (x, y, color) => { if (x < 0 || y < 0 || x >= width || y >= height) return; const i = (y * width + x) * 4; pixels[i] = color[0]; pixels[i + 1] = color[1]; pixels[i + 2] = color[2]; pixels[i + 3] = color[3]; };
  const rect = (x, y, w, h, color) => { for (let yy = Math.max(0, y); yy < Math.min(height, y + h); yy++) for (let xx = Math.max(0, x); xx < Math.min(width, x + w); xx++) put(xx, yy, color); };
  const bg = rgb('#101827'), panel = rgb('#18263c'), teal = rgb('#4fd1c5'), amber = rgb('#f59e0b'), white = rgb('#f7f9fc'), muted = rgb('#c9d5e5');
  rect(0, 0, width, height, bg); rect(64, 64, width - 128, height - 128, panel);
  for (let x = 64; x < width - 64; x++) { rect(x, 64, 1, 6, teal); rect(x, height - 70, 1, 6, teal); }
  for (let y = 64; y < height - 64; y++) { rect(64, y, 6, 1, teal); rect(width - 70, y, 6, 1, teal); }
  const cx = width - 180, cy = 180, radius = 74; for (let y = cy - radius; y <= cy + radius; y++) for (let x = cx - radius; x <= cx + radius; x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2) put(x, y, amber);
  rect(cx - 34, cy - 6, 68, 12, bg); rect(cx - 6, cy - 34, 12, 68, bg);
  const drawText = (value, startX, startY, scale, color, maxX = width - 120) => { let x = startX, y = startY; for (const raw of String(value || '').toUpperCase()) { if (raw === '\n') { x = startX; y += 8 * scale; continue; } const glyph = FONT[raw] || FONT['?']; if (x + 6 * scale > maxX) { x = startX; y += 8 * scale; } for (let row = 0; row < glyph.length; row++) for (let col = 0; col < glyph[row].length; col++) if (glyph[row][col] === '1') rect(x + col * scale, y + row * scale, scale, scale, color); x += 6 * scale; } return y + 7 * scale; };
  drawText('SYNTHETIC QUALIFICATION', 120, 120, 7, teal);
  drawText('NOT REAL-WORLD EVIDENCE', 120, 205, 6, amber);
  drawText('DECLARED RESIDUAL: ' + String(beat || '').slice(0, 42), 120, 285, 4, muted);
  let y = 370; for (const line of lines) { y = drawText(line, 120, y, 4, white) + 22; if (y > height - 220) break; }
  rect(120, height - 175, width - 240, 2, rgb('#334966'));
  drawText('NO REAL-WORLD SOURCE, PERSON, BRAND, DATE, EVENT, OR FACTUAL CLAIM IS REPRESENTED.', 120, height - 145, 2, muted);
  const raw = Buffer.alloc((width * 4 + 1) * height); for (let row = 0; row < height; row++) { const offset = row * (width * 4 + 1); raw[offset] = 0; pixels.copy(raw, offset + 1, row * width * 4, (row + 1) * width * 4); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

export const qualificationFixturePngSha256 = options => crypto.createHash('sha256').update(qualificationFixturePng(options)).digest('hex');
