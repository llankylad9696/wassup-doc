import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import {fileURLToPath} from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
fs.mkdirSync(dir, {recursive: true});
for (const [name, color] of [['frame-one.jpg', '#336699'], ['frame-two.jpg', '#993366']]) {
  await sharp({create: {width: 64, height: 64, channels: 3, background: color}}).jpeg().toFile(path.join(dir, name));
}
const sampleRate = 16000, seconds = 0.2, count = Math.round(sampleRate * seconds);
const wav = Buffer.alloc(44 + count * 2);
wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(sampleRate, 24); wav.writeUInt32LE(sampleRate * 2, 28);
wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36);
wav.writeUInt32LE(count * 2, 40);
for (let i = 0; i < count; i++) wav.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * i / sampleRate) * 4000), 44 + i * 2);
fs.writeFileSync(path.join(dir, 'sample.wav'), wav);
