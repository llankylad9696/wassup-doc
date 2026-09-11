#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {resolvePinnedHyperframesCli,runPinnedHyperframesCli} from "./lib/hyperframes_cli.mjs";

const root = process.cwd();
const concatFile = path.join(root, "build", "tools", "prepare_concat.mjs");
const renderFile = path.join(root, "build", "tools", "render_chapter.mjs");
const verifyFinalFile = path.join(root, "build", "tools", "verify_final_media.mjs");
const pendingFile = path.join(root, "build", "audit", "pending_hardcoded_fixes_chunk5.md");
const concat = fs.readFileSync(concatFile, "utf8");
const render = fs.readFileSync(renderFile, "utf8");
const verifyFinal = fs.readFileSync(verifyFinalFile, "utf8");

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
assert.match(
  concat,
  /chapterFingerprint\(ROOT,path\.join\(chaptersRoot,chapter\.id\),provenance\.renderContract\)/,
  "concat provenance verification must recompute the chapter fingerprint using the exact render contract recorded by the renderer",
);
assert.match(
  concat,
  /runId:grant\.stageRunId/,
  "concat manifest must bind its runId to the exact handoff stageRunId",
);
assert.match(
  verifyFinal,
  /manifest\.runId!==grant\.stageRunId/,
  "final verification must bind the concat manifest to the exact handoff stageRunId",
);
assert.match(
  verifyFinal,
  /audioMix\.runId!==grant\.stageRunId/,
  "final verification must compare the audio-mix attestation to the exact handoff stageRunId",
);
assert.doesNotMatch(
  verifyFinal,
  /grant\.runId/,
  "final verification must not consume the nonexistent handoff grant runId field",
);
assert.match(render, /const out = path\.join\(chDir, "render\.mp4"\);/, "renderer must write canonical render.mp4 inside the chapter directory");
assert.match(render, /path\.join\(chDir,"render_provenance\.json"\)/, "renderer provenance must sit beside canonical render.mp4");
assert.doesNotMatch(
  render,
  /sh\("npx",\s*\["hyperframes",\s*"(?:check|render)"/,
  "renderer must execute the pinned local HyperFrames CLI directly instead of ambient npx.cmd, which breaks in isolated qualification worktrees",
);
assert.match(render, /runPinnedHyperframesCli/, "renderer must resolve and execute the installed HyperFrames CLI through the package-pinned helper");
assert.match(render, /const r = hyperframes\(\["check", d\]/, "mandatory pre-render HyperFrames check must use the pinned CLI path");
assert.match(render, /const r = hyperframes\(\["render",\s*chDir,/, "chapter render must use the same pinned CLI path");
assert.ok(render.includes('"--fps", String(fps), "--gpu"'), "renderer must stringify numeric fps before the strict pinned HyperFrames CLI argument contract");

{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"render-hyperframes-cli-"));
  const packageRoot=path.join(temp,"node_modules","hyperframes"),bin=path.join(packageRoot,"bin","cli.mjs");
  fs.mkdirSync(path.dirname(bin),{recursive:true});
  fs.writeFileSync(path.join(temp,"package.json"),JSON.stringify({devDependencies:{hyperframes:"1.2.3"}}));
  fs.writeFileSync(path.join(packageRoot,"package.json"),JSON.stringify({version:"1.2.3",bin:{hyperframes:"./bin/cli.mjs"}}));
  fs.writeFileSync(bin,"// pinned test CLI\n");
  assert.equal(resolvePinnedHyperframesCli(temp).bin,bin,"resolver must bind the exact installed package bin");
  let observed=null;
  const result=runPinnedHyperframesCli(["check","chapter"],{root:temp,spawn:(exe,args,options)=>{observed={exe,args,options};return {status:0};}});
  assert.equal(result.status,0);
  assert.equal(observed.exe,process.execPath,"pinned CLI must execute with the current Node binary");
  assert.deepEqual(observed.args,[bin,"check","chapter"],"pinned CLI must receive exact HyperFrames args without npm/npx mediation");
  assert.equal(observed.options.shell,false,"pinned CLI must never use a command shell");
  assert.equal(observed.options.cwd,temp,"pinned CLI must execute against the intended project root");
  fs.writeFileSync(path.join(packageRoot,"package.json"),JSON.stringify({version:"9.9.9",bin:{hyperframes:"./bin/cli.mjs"}}));
  assert.throws(()=>resolvePinnedHyperframesCli(temp),/package pin mismatch/,"foreign installed HyperFrames versions must fail closed");
  fs.writeFileSync(path.join(packageRoot,"package.json"),JSON.stringify({version:"1.2.3",bin:{hyperframes:"../escape.mjs"}}));
  assert.throws(()=>resolvePinnedHyperframesCli(temp),/escapes its installed package/,"a package bin may not escape the installed HyperFrames package root");
  fs.rmSync(temp,{recursive:true,force:true});
}

if (fs.existsSync(pendingFile)) {
  const pending = fs.readFileSync(pendingFile, "utf8");
  assert.doesNotMatch(pending, /^# Pending HARDCODED-tier fixes/m, "resolved render-contract finding must not remain labelled pending");
}

console.log("test_render_output_contract: PASS (single canonical render/provenance convention; legacy flat outputs fail closed)");
