#!/usr/bin/env node
// One-time+ongoing fix (production overhaul 2026-07-10): every clip in assets/stock/ was
// sourced with sparse keyframes (2-10s intervals, confirmed across all 27 current clips) —
// hyperframes' own render-time warning flags this as a seek-failure / frame-freeze risk
// ("sparse keyframes... causes seek failures and frame freezing"). Re-encode with a tight GOP
// so every second is independently seekable. Run once now over the existing library; new
// fetches from fetch_stock.mjs should be piped through this too (see that file's TODO).
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
verifyGateIntegrity("reencode_stock_keyframes.mjs");

const __dir = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dir, "..", "..");
const STOCK_DIR = path.join(ROOT, "assets", "stock");

const files = fs.readdirSync(STOCK_DIR).filter(f => /\.mp4$/i.test(f));
let fixed = 0, skipped = 0;
for (const f of files) {
  const p = path.join(STOCK_DIR, f);
  const tmp = p + ".reencode.tmp.mp4";
  try {
    execFileSync("ffmpeg", ["-y", "-i", p,
      "-c:v", "libx264", "-preset", "medium", "-crf", "18",
      "-r", "30", "-g", "30", "-keyint_min", "30", "-sc_threshold", "0",
      "-movflags", "+faststart", "-c:a", "copy", tmp],
      { stdio: "pipe" });
    fs.renameSync(tmp, p);
    console.log(`OK   ${f}  re-encoded with 1s keyframe interval`);
    fixed++;
  } catch (e) {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    console.error(`FAIL ${f}  ${e.message.split("\n")[0]}`);
    skipped++;
  }
}
console.log(`\n${fixed} re-encoded, ${skipped} failed, out of ${files.length} total.`);
process.exit(skipped ? 1 : 0);
