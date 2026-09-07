#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const sourceFile = path.join(root, "build", "tools", "slice_episode.mjs");
assert(fs.existsSync(sourceFile), "S24 chapter slicer must exist");
const source = fs.readFileSync(sourceFile, "utf8");
const packageScripts = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).scripts || {};
assert.match(packageScripts.audit || "", /--evidence\s+["']?build\/chapter_slice_manifest_EP###\.json["']?/, "S24 audit route must journal-bind the canonical slice manifest");
assert.doesNotMatch(packageScripts.audit || "", /--evidence\s+["']?videos\/EP###\/chapters["']?(?:\s|$)/, "S24 audit route must not recursively journal-bind the mutable chapter directory");
assert.match(packageScripts.audit || "", /--evidence\s+["']?build\/audit_pass\.json["']?/, "S24 audit route must journal-bind the structural audit pass stamp");
assert.match(packageScripts.slice || "", /--handoff-tool\s+["']?slice_episode\.mjs["']?/, "S24 slice package route must acquire an exact token-bound slice_episode handoff before launching the guarded slicer");
const stageRunnerSource = fs.readFileSync(path.join(root, "build", "tools", "stage_runner.mjs"), "utf8");
assert.match(stageRunnerSource, /approvedScript\s*===\s*["']slice["'][\s\S]{0,500}handoffTool\s*===\s*["']slice_episode\.mjs["']/, "stage_runner may mint the slice handoff only for the approved slice package route");
assert.match(stageRunnerSource, /allowedTools:\s*\[handoffTool\]/, "S24 handoff grant is one-tool scoped");
assert.match(stageRunnerSource, /handoffTokenHash\s*=\s*crypto\.createHash\(["']sha256["']\)\.update\(handoffToken\)/, "S24 handoff grant derives a token hash before publication");
assert.match(stageRunnerSource, /tokenHash:\s*handoffTokenHash/, "S24 handoff grant stores only the derived token hash");
assert.match(stageRunnerSource, /stageRunId:\s*handoffTracker\.runId/, "S24 handoff grant publishes the exact stageRunId consumed by the guarded slicer");
assert.match(stageRunnerSource, /childEnv\.HYPERFRAMES_HANDOFF_TOKEN\s*=\s*handoffToken/, "S24 guarded slicer receives the one-use bearer only in child environment");
const handoffGuardSource = fs.readFileSync(path.join(root, "build", "tools", "lib", "handoff_guard.mjs"), "utf8");
for (const invariant of [/sameHash\(actual/, /allowedTools\.includes\(scriptName\)/, /!usedTools\.includes\(scriptName\)/, /grant\?\.stageRunId===String\(process\.env\.STAGE_RUN_ID/, /grant\?\.parentRunId===String\(process\.env\.PARENT_STAGE_RUN_ID/, /grant\?\.orchestratorSha256===String\(process\.env\.HYPERFRAMES_ORCHESTRATOR_SHA256/, /process\.env\.HYPERFRAMES_RUN_EPISODE===["']1["']/]) {
  assert.match(handoffGuardSource, invariant, "S24 repair must preserve the existing fail-closed handoff predicate");
}

const requiredSourceContracts = [
  [/const sourceSha256\s*=\s*sha256\(TH\)/, "S24 binds every slice generation to the source bytes"],
  [/prior\.sourceSha256\s*===\s*sourceSha256/, "S24 refuses a resume after source-byte drift"],
  [/old\?\.start\s*===\s*c\.start/, "S24 binds resumable output to the locked chapter start"],
  [/old\?\.end\s*===\s*c\.end/, "S24 binds resumable output to the locked chapter end"],
  [/old\?\.outputSha256\s*===\s*outputSha256/, "S24 verifies existing output bytes before reuse"],
  [/Math\.abs\(d\s*-\s*\(c\.end\s*-\s*c\.start\)\)\s*<=\s*0\.3/, "S24 verifies existing output duration before reuse"],
  [/records\.length\s*!==\s*CHAPTERS\.length/, "S24 refuses an incomplete chapter evidence set"],
  [/flag:\s*"wx"/, "S24 creates its manifest temporary file exclusively"],
  [/fs\.renameSync\(sliceTemp,\s*SLICE_MANIFEST\)/, "S24 publishes the completed manifest atomically"],
  [/path\.resolve\(out\)\s*===\s*path\.resolve\(TH\)/, "S24 refuses an output path equal to its source"],
  [/execFileSync\("ffmpeg",\s*args,\s*\{\s*stdio:\s*"inherit"\s*\}\)/, "S24 invokes ffmpeg without a shell"],
  [/runId:\s*handoff\.stageRunId/, "S24 slice manifest binds runId to the exact consumed handoff stageRunId"],
];
for (const [pattern, message] of requiredSourceContracts) assert.match(source, pattern, message);
assert.doesNotMatch(source, /runId:\s*handoff\.runId/, "S24 slicer must not read nonexistent handoff.runId and silently omit manifest runId");
assert.doesNotMatch(source, /exec(?:File)?Sync\([^)]*\{\s*[^}]*shell:\s*true/i, "S24 must never enable shell execution");

function reusable({force = false, outputExists = true, actualDuration, chapter, prior, sourceSha256, outputSha256} = {}) {
  if (force || !outputExists || !Number.isFinite(actualDuration)) return false;
  const old = prior?.entries?.find(entry => entry.id === chapter.id);
  return Math.abs(actualDuration - (chapter.end - chapter.start)) <= 0.3
    && prior?.sourceSha256 === sourceSha256
    && old?.start === chapter.start
    && old?.end === chapter.end
    && old?.outputSha256 === outputSha256;
}

const sourceHash = "a".repeat(64);
const outputHash = "b".repeat(64);
const chapter = {id: "chapter-fixture", start: 12.5, end: 27.5};
const prior = {sourceSha256: sourceHash, entries: [{id: chapter.id, start: chapter.start, end: chapter.end, outputSha256: outputHash}]};
assert.equal(reusable({actualDuration: 15.02, chapter, prior, sourceSha256: sourceHash, outputSha256: outputHash}), true, "exact source/bounds/output/duration may resume");
assert.equal(reusable({force: true, actualDuration: 15, chapter, prior, sourceSha256: sourceHash, outputSha256: outputHash}), false, "--force disables resume");
assert.equal(reusable({actualDuration: 15, chapter, prior, sourceSha256: "c".repeat(64), outputSha256: outputHash}), false, "source drift invalidates resume");
assert.equal(reusable({actualDuration: 15, chapter: {...chapter, end: 28}, prior, sourceSha256: sourceHash, outputSha256: outputHash}), false, "locked-bound drift invalidates resume");
assert.equal(reusable({actualDuration: 15, chapter, prior, sourceSha256: sourceHash, outputSha256: "d".repeat(64)}), false, "output-byte drift invalidates resume");
assert.equal(reusable({actualDuration: 15.31, chapter, prior, sourceSha256: sourceHash, outputSha256: outputHash}), false, "duration drift outside tolerance invalidates resume");
assert.equal(reusable({outputExists: false, actualDuration: 15, chapter, prior, sourceSha256: sourceHash, outputSha256: outputHash}), false, "missing output cannot resume");

console.log("S24 slice resume contract: PASS");
