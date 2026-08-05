#!/usr/bin/env node
// Chroma-key pre-pass for solid chroma-background images.
// Handles both #00FF00 green and #FF00FF magenta backgrounds.
// Auto-detects which key color dominates. Converts bg → alpha + despills fringe on edges.
// Use magenta when product packaging contains green elements (labels, badges, leaves).
// Usage: node build/tools/chroma_key.mjs <file|dir>...
// Output: overwrites each input PNG in-place (ready for cutout.mjs QA pass).
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
verifyGateIntegrity("chroma_key.mjs");

const inputs = process.argv.slice(2);
if (!inputs.length) { console.error("usage: chroma_key.mjs <file|dir>..."); process.exit(2); }

const files = [];
for (const inp of inputs) {
  const st = fs.statSync(inp);
  if (st.isDirectory()) {
    for (const f of fs.readdirSync(inp))
      if (/\.(png|jpg|jpeg)$/i.test(f) && !/\.(contact|cutout)\.png$/i.test(f))
        files.push(path.join(inp, f));
  } else files.push(inp);
}

// Tight keying — handles both green (#00FF00) and magenta (#FF00FF) chroma backgrounds.
// Green:   G >= 210, R <= 35, B <= 35  — skips natural greens (R>50 or B>50)
// Magenta: R >= 210, B >= 210, G <= 35 — skips natural skin tones and reds
const KEY_G_MIN = 200, KEY_R_MAX = 50, KEY_B_MAX = 50;       // green key thresholds (loosened slightly)
const KEY_M_RB_MIN = 180, KEY_M_G_MAX = 60;                   // magenta key thresholds (tolerates AI dither)
// Despill: for semi-transparent edge pixels with dominant chroma cast, clamp it down.
const DESPILL_THRESH = 30;

// Self-verification floor (production overhaul 2026-07-10): a chroma-background source image
// should have a substantial fraction of its area be background — if hard-keying removes almost
// nothing, the key almost certainly failed (background wasn't actually green/magenta, e.g. a
// white product box like baking-soda) and this MUST NOT be reported as success (Ep021 lesson:
// a failed key silently produced a fully-opaque "cutout" that shipped in the final render).
const MIN_KEYED_FRACTION = 0.03; // ≥3% of pixels must key out, or flag for manual re-shoot/re-prompt
// DeepSeek sweep fix (2026-08-05): the floor alone only catches an under-keyed image. The opposite
// failure is just as real and just as silent — a product whose own packaging IS the key color (a
// green-labelled box on #00FF00, a magenta pouch on #FF00FF) keys out almost entirely, leaving a
// near-empty transparent PNG that the old check happily reported as "97% background removed". A
// subject occupying under 3% of the frame is unusable at 1080p regardless, so anything above this
// ceiling is a keyed-away subject, not a successful key: fail it here rather than ship a blank cutout.
const MAX_KEYED_FRACTION = 0.97;
let anyKeyFail = false;

for (const file of files) {
  const out = file.replace(/\.(jpg|jpeg)$/i, ".png"); // promote JPEG → PNG
  let img = sharp(file).ensureAlpha();
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  const px = (x, y) => (y * w + x) * 4;

  // Pass 0 — reset: ignore any prior alpha damage, rebuild from RGB only
  for (let i = 3; i < data.length; i += 4) data[i] = 255;

  // Pass 1 — hard key: green OR magenta bg pixels → fully transparent
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const isGreen   = g >= KEY_G_MIN && r <= KEY_R_MAX && b <= KEY_B_MAX;
    const isMagenta = r >= KEY_M_RB_MIN && b >= KEY_M_RB_MIN && g <= KEY_M_G_MAX;
    if (isGreen || isMagenta) data[i + 3] = 0;
  }

  // Detect which key color dominated (for correct despill in pass 3)
  let greenCount = 0, magentaCount = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 25) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      if (g >= KEY_G_MIN) greenCount++; else magentaCount++;
    }
  }
  const keyColor = magentaCount > greenCount ? "magenta" : "green";
  const keyedFraction = (greenCount + magentaCount) / (data.length / 4);

  // Pass 2 — edge softening: blend alpha at chroma-adjacent edges
  const alpha2 = new Uint8Array(data.length / 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = px(x, y);
      const a = data[i + 3];
      if (a === 0) { alpha2[y * w + x] = 0; continue; }
      let nearTrans = false;
      for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        if (data[px(nx, ny) + 3] === 0) { nearTrans = true; break; }
      }
      if (nearTrans) {
        const r = data[i], g = data[i + 1], b = data[i + 2];
        let chromaness;
        if (keyColor === "magenta") {
          chromaness = Math.max(0, ((r + b) / 2 - g) / 128);
        } else {
          chromaness = Math.max(0, (g - Math.max(r, b)) / 128);
        }
        // DeepSeek sweep fix (2026-08-05): chromaness is unbounded above (no upper clamp), so a
        // strongly chroma-cast pixel (chromaness > 1.25) makes (1 - chromaness*0.8) negative;
        // multiplying by `a` produced a negative int assigned into the Uint8Array, which wraps
        // modulo 256 instead of clamping, flipping a near-transparent edge pixel to near-opaque
        // (a visible chroma halo). Clamp the final alpha to [0,255].
        alpha2[y * w + x] = Math.max(0, Math.min(255, Math.round(a * (1 - chromaness * 0.8))));
      } else {
        alpha2[y * w + x] = a;
      }
    }
  }
  for (let i = 0; i < alpha2.length; i++) data[i * 4 + 3] = alpha2[i];

  // Pass 3 — despill: remove chroma cast from semi-transparent edges
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a > 0 && a < 240) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      if (keyColor === "magenta") {
        // Despill magenta: clamp R and B channels independently. DeepSeek sweep fix (2026-08-05):
        // cap could exceed 255 (Uint8Array wraps, not clamps, on overflow) — clamp explicitly.
        const capR = Math.min(255, g + DESPILL_THRESH); if (r > capR) data[i]     = capR;
        const capB = Math.min(255, g + DESPILL_THRESH); if (b > capB) data[i + 2] = capB;
      } else {
        // Despill green: clamp G channel
        const capG = Math.min(255, Math.max(r, b) + DESPILL_THRESH);
        if (g > capG) data[i + 1] = capG;
      }
    }
  }

  await sharp(Buffer.from(data), { raw: { width: w, height: h, channels: 4 } })
    .png({ compressionLevel: 9 })
    .toFile(out + ".tmp.png");

  // Atomic replace. OpenCode sweep fix (2026-08-05): land the new file FIRST (rename overwrites
  // an existing destination on both POSIX and Windows), then remove the stale original — the old
  // order deleted the original before the rename, so a rename failure (cross-device, permission)
  // lost the input image entirely with nothing left to recover from.
  fs.renameSync(out + ".tmp.png", out);
  if (out !== file && fs.existsSync(file)) fs.unlinkSync(file);
  if (keyedFraction < MIN_KEYED_FRACTION) {
    anyKeyFail = true;
    console.error(`FAIL   ${path.basename(out)} — only ${(keyedFraction*100).toFixed(1)}% keyed out (<${MIN_KEYED_FRACTION*100}% floor); background likely wasn't green/magenta or thresholds missed it — re-check the source or re-prompt with a solid #00FF00/#FF00FF background`);
  } else if (keyedFraction > MAX_KEYED_FRACTION) {
    anyKeyFail = true;
    console.error(`FAIL   ${path.basename(out)} — ${(keyedFraction*100).toFixed(1)}% keyed out (>${MAX_KEYED_FRACTION*100}% ceiling); the subject itself matched the ${keyColor} key and was removed — re-prompt with the OTHER key colour (green ↔ magenta) so the product's own packaging can't be keyed away`);
  } else {
    console.log(`KEYED  ${path.basename(out)}  (${(keyedFraction*100).toFixed(1)}% background removed)`);
  }
}
console.log(`\n${files.length} images chroma-keyed. ${anyKeyFail ? "SOME FAILED SELF-VERIFICATION — see FAIL lines above." : "All passed self-verification."}`);
// NO SILENT DEGRADATION: a chroma_key.mjs run that leaves an image effectively un-keyed must not
// exit 0 — the pipeline treats exit 0 as "cutouts are ready for cutout.mjs QA," and audit_layout's
// Gate 2K (strengthened) is a second line of defense, not a substitute for catching this here.
process.exit(anyKeyFail ? 1 : 0);
