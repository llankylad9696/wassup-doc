#!/usr/bin/env node
// Visual thumbnail-triage aid. Creates labelled contact sheets from the immutable candidate
// sheet; it never selects, downloads, or changes provenance.
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
verifyGateIntegrity("candidate_contact_sheets.mjs");

const ROOT = process.cwd();
const reviewArg = process.argv.indexOf("--review");
const review = reviewArg >= 0 ? path.join(ROOT, process.argv[reviewArg + 1]) : path.join(ROOT, "assets", "stock", "_review");
const sheet = JSON.parse(fs.readFileSync(path.join(review, "candidates.json"), "utf8"));
const outDir = path.join(review, "sheets");
fs.mkdirSync(outDir, { recursive: true });
const cellW = 240, cellH = 170, cols = 5, padding = 10;

for (const [name, rec] of Object.entries(sheet)) {
  const cells = await Promise.all((rec.candidates || []).map(async candidate => {
    const input = candidate.thumbFile ? path.join(ROOT, candidate.thumbFile) : null;
    const label = `${candidate.k} · ${candidate.source} · ${candidate.duration}s`;
    const labelSvg = Buffer.from(`<svg width="${cellW}" height="28"><rect width="100%" height="100%" fill="#1d1a16"/><text x="8" y="19" fill="#fff7df" font-family="Arial" font-size="14">${label}</text></svg>`);
    try {
      const image = await sharp(input).resize(cellW, cellH - 28, {fit:"cover"}).jpeg().toBuffer();
      return sharp({create:{width:cellW,height:cellH,channels:3,background:"#1d1a16"}})
        .composite([{input:image,left:0,top:0},{input:labelSvg,left:0,top:cellH - 28}]).jpeg().toBuffer();
    } catch {
      return sharp({create:{width:cellW,height:cellH,channels:3,background:"#7b2222"}})
        .composite([{input:labelSvg,left:0,top:cellH - 28}]).jpeg().toBuffer();
    }
  }));
  if (!cells.length) continue;
  const rows = Math.ceil(cells.length / cols);
  const composite = cells.map((input, i) => ({input, left:(i % cols) * (cellW + padding), top:Math.floor(i / cols) * (cellH + padding)}));
  await sharp({create:{width:cols * cellW + (cols - 1) * padding,height:rows * cellH + (rows - 1) * padding,channels:3,background:"#0f0e0c"}})
    .composite(composite).jpeg({quality:88}).toFile(path.join(outDir, `${name}.jpg`));
}
console.log(`Wrote ${Object.keys(sheet).length} thumbnail contact sheets to ${path.relative(ROOT, outDir)}`);
