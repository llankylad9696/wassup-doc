#!/usr/bin/env node
// W582: a candidate whose judge sheet cannot be rendered (ffmpeg non-zero exit, or output that is not a readable JPEG) closes
// that pair only. EP001 P05 2026-10-15 02:49 was BLOCKED (TECHNICAL_REJECT, non-retryable) by one such candidate and the
// pipeline sat idle for six hours. An unreadable sheet is never cached; when most pairs fail as unusable media the stage
// still fails typed (engine defect), never completes silently.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {buildP05JudgeSheet} from "./lib/p05_claude_judge.mjs";
import {P05_CONTENT_DEFER_MIN} from "./p05_checks.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("w582-p05-sheet");
try {
  const bad = path.join(root, "broken.jpg");
  fs.writeFileSync(bad, Buffer.from("this is not an image"));
  await assert.rejects(() => buildP05JudgeSheet({root, episode: "EP938", file: bad, mediaKind: "image"}),
    error => error.code === "PROVIDER_CONTENT_ERROR", "an unrenderable candidate is a per-pair content error");
  const sheets = path.join(root, "build", "runtime", "pipeline", "EP938", "checks_cache", "judge_sheets");
  const cached = fs.existsSync(sheets) ? fs.readdirSync(sheets) : [];
  assert.deepEqual(cached.filter(name => name.endsWith(".jpg")), [], "no unreadable sheet is cached");
  assert.ok(Number.isSafeInteger(P05_CONTENT_DEFER_MIN) && P05_CONTENT_DEFER_MIN >= 5, "the engine-defect guard has a floor");
  const source = fs.readFileSync(new URL("./p05_checks.mjs", import.meta.url), "utf8");
  assert.match(source, /contentDeferred\*2>checked/, "most pairs unusable fails the stage typed");
  const judge = fs.readFileSync(new URL("./lib/p05_claude_judge.mjs", import.meta.url), "utf8");
  assert.match(judge, /ETIMEDOUT/, "an ffmpeg that cannot start stays an engine defect");
} finally { removeTempDirSafe(root); }
console.log("test_w582_p05_sheet_content_error: PASS");
