#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const concatFile = path.join(root, "build", "tools", "prepare_concat.mjs");
const renderFile = path.join(root, "build", "tools", "render_chapter.mjs");
const pendingFile = path.join(root, "build", "audit", "pending_hardcoded_fixes_chunk5.md");
const concat = fs.readFileSync(concatFile, "utf8");
const render = fs.readFileSync(renderFile, "utf8");

assert.match(
  concat,
  /const candidates=\[path\.join\(chaptersRoot,chapter\.id,"render\.mp4"\)\]\.filter\(fs\.existsSync\);/,
  "concat must accept only the canonical per-chapter render.mp4",
);
assert.doesNotMatch(
  concat,
  /const candidates=[^\n]*_rendered\.mp4/,
  "the dead flat <id>_rendered.mp4 convention must never return as an accepted concat input",
);
assert.match(
  concat,
  /_rendered\\\.mp4\$\/i\.test\(dirent\.name\).*discovered\.push/,
  "legacy flat renders should still be discovered and rejected as unplanned outputs",
);
assert.match(render, /const out = path\.join\(chDir, "render\.mp4"\);/, "renderer must write canonical render.mp4 inside the chapter directory");
assert.match(render, /path\.join\(chDir,"render_provenance\.json"\)/, "renderer provenance must sit beside canonical render.mp4");

if (fs.existsSync(pendingFile)) {
  const pending = fs.readFileSync(pendingFile, "utf8");
  assert.doesNotMatch(pending, /^# Pending HARDCODED-tier fixes/m, "resolved render-contract finding must not remain labelled pending");
}

console.log("test_render_output_contract: PASS (single canonical render/provenance convention; legacy flat outputs fail closed)");
