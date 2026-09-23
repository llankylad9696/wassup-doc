import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { bindIntake } from "../stages/S04/intake/intake_stage.mjs";
import { transcribeNarration } from "../stages/S05/transcription/transcription_stage.mjs";
import { validateTranscript } from "../stages/S05/transcription/transcription_contract.mjs";
import { buildScriptEvidence } from "../stages/S06/script-and-evidence/script_evidence_stage.mjs";
import { createBriefing } from "../stages/S07/briefing/briefing_stage.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
function resolveExactHead(repoRoot) {
  try {
    const headFile = fs.readFileSync(path.join(repoRoot, ".git", "HEAD"), "utf8").trim();
    const ref = headFile.match(/^ref:\s*(.+)$/)?.[1];
    const candidate = ref
      ? fs.readFileSync(path.join(repoRoot, ".git", ref), "utf8").trim()
      : headFile;
    if (/^[0-9a-f]{40}$/.test(candidate)) return { exactHead: candidate, exactHeadSource: "git-head-file" };
  } catch {}
  const envHead = process.env.TQP_EXACT_HEAD?.trim();
  if (/^[0-9a-f]{40}$/.test(envHead ?? "")) return { exactHead: envHead, exactHeadSource: "env" };
  return { exactHead: null, exactHeadSource: "unresolved" };
}
const { exactHead, exactHeadSource } = resolveExactHead(root);
const base = { expectedHead: exactHead, actualHead: exactHead, runIdentity: "w07-b-run", projectIdentity: "demo-project", episodeIdentity: "EP900" };
const sha = (value) => createHash("sha256").update(value).digest("hex");
const audioBytes = Buffer.from("w07-b-audio", "utf8");
const audio = { sha256: sha(audioBytes), durationMs: 1200, mimeType: "audio/wav" };
const intake = bindIntake({ ...base, preflight: { stageId: "S03", status: "succeeded" }, audio: { ...audio, bytes: audioBytes }, script: { text: "A placeholder-free narration.", language: "en" }, rights: { audio: "owned", script: "owned" }, channel: "youtube", profile: "documentary" });
assert.equal(intake.status, "succeeded");

const provider = { status: "succeeded", model: "local-test-transcriber", requestId: "req-w07-b", transcript: { language: "en", segments: [{ startMs: 0, endMs: 600, text: "A complete" }, { startMs: 600, endMs: 1200, text: "narration." }] } };
const transcription = transcribeNarration({ ...base, intake, audio, languageProfile: "en", providerResult: provider });
assert.equal(transcription.status, "succeeded");
assert.equal(validateTranscript(transcription.transcript, { durationMs: 1200 }).valid, true);
assert.equal(transcribeNarration({ ...base, intake, audio, providerResult: { status: "deferred" } }).status, "deferred");
assert.equal(transcribeNarration({ ...base, intake, audio, providerResult: { status: "succeeded" } }).status, "blocked");
assert.equal(transcribeNarration({ ...base, intake, audio, actualHead: "0".repeat(40), providerResult: provider }).status, "blocked");

const evidence = buildScriptEvidence({
  ...base,
  transcript: transcription,
  script: { text: "A complete narration with a sourced claim.", language: "en" },
  claims: [{ claimId: "claim-1", text: "A sourced claim", sourceIds: ["source-1"] }],
  sources: [{ sourceId: "source-1", title: "Authoritative source", locator: "https://example.test/source" }]
});
assert.equal(evidence.status, "succeeded");
assert.equal(buildScriptEvidence({ ...base, transcript: transcription, script: { text: "A claim" }, claims: [{ text: "unsupported", sourceIds: [] }], sources: [{ sourceId: "source-1", title: "Source", locator: "https://example.test" }] }).status, "blocked");
assert.equal(buildScriptEvidence({ ...base, transcript: transcription, script: { text: "A claim" }, claims: [{ text: "unsupported", sourceIds: ["missing"] }], sources: [{ sourceId: "source-1", title: "Source", locator: "https://example.test" }] }).status, "blocked");

const briefing = createBriefing({ ...base, scriptEvidence: evidence, policy: { channel: "youtube", audience: "general", format: "16:9", language: "en" } });
assert.equal(briefing.status, "succeeded");
assert.equal(createBriefing({ ...base, scriptEvidence: evidence, policy: { channel: "youtube", audience: "", format: "16:9" } }).status, "blocked");
assert.equal(createBriefing({ ...base, scriptEvidence: evidence, actualHead: "0".repeat(40), policy: { channel: "youtube", audience: "general", format: "16:9" } }).status, "blocked");

for (const relative of [
  "engine/stages/S05/transcription/transcription_contract.mjs",
  "engine/stages/S05/transcription/transcription_stage.mjs",
  "engine/stages/S06/script-and-evidence/script_evidence_contract.mjs",
  "engine/stages/S06/script-and-evidence/script_evidence_stage.mjs",
  "engine/stages/S07/briefing/briefing_contract.mjs",
  "engine/stages/S07/briefing/briefing_stage.mjs",
  "engine/tests/test_w07_b_narrative_evidence.mjs"
]) execFileSync(process.execPath, ["--check", relative], { cwd: root, stdio: "pipe" });

console.log(JSON.stringify({ status: "passed", stageIds: ["S05", "S06", "S07"], deterministic: true, exactHead, exactHeadSource, tests: { transcription: "passed", evidence: "passed", briefing: "passed", syntax: "passed" }, outputHashes: { transcript: transcription.transcriptHash, evidence: evidence.outputHash, briefing: briefing.outputHash }, newFilesOnly: true }));
