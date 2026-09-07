#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beginStage, hashPath, readStageJournal } from "./lib/stage_journal.mjs";
import {
  compositionManifestPath,
  sliceManifestPath,
  validateAuditPassEvidence,
  validateCompositionEvidence,
  validateJournalProof,
  validateSliceEvidence,
} from "./lib/stage_evidence_ownership.mjs";

const wavBytes = (seconds, sampleRate=8000) => {
  const samples=Math.max(1,Math.round(seconds*sampleRate)), dataBytes=samples*2, out=Buffer.alloc(44+dataBytes);
  out.write("RIFF",0); out.writeUInt32LE(36+dataBytes,4); out.write("WAVE",8); out.write("fmt ",12); out.writeUInt32LE(16,16);
  out.writeUInt16LE(1,20); out.writeUInt16LE(1,22); out.writeUInt32LE(sampleRate,24); out.writeUInt32LE(sampleRate*2,28);
  out.writeUInt16LE(2,32); out.writeUInt16LE(16,34); out.write("data",36); out.writeUInt32LE(dataBytes,40); return out;
};
const repo = process.cwd();
const genSource = fs.readFileSync(path.join(repo, "build/gen.mjs"), "utf8");
assert.match(genSource, /manifest\.push\(\{\.\.\.row,outputSha256:sha256File\(indexFile\)\}\)/,
  "gen must keep chapters/manifest.json as an array and add per-row outputSha256 for exact generated index.html bytes");
assert.doesNotMatch(genSource, /manifest\.push\(\{\.\.\.row,sha256:/,
  "S23 composition output hash field is outputSha256, never the rejected sha256 alias");
const reasonerSource = fs.readFileSync(path.join(repo, "build/tools/lib/build1_qualification_fixture_reasoning.mjs"), "utf8");
const realChapterMatch = reasonerSource.match(/scenes\.push\(\{kind:\s*["']chapter["'],\s*id:\s*["']([^"']+)["']/);
assert(realChapterMatch, "qualification fixture reasoner must declare its generated chapter scene");
const realChapterId = realChapterMatch[1];
assert.equal(realChapterId, "ch0_fixture", "ownership regression must exercise the real generated EP901 qualification chapter, never scenario.chapters fiction");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "stage-evidence-ownership-ep901-"));
const episode = "EP901", duration = 64.904, q25 = value => Math.round(value * 25) / 25;
const chaptersRel = `videos/${episode}/chapters`, chapterRel = `${chaptersRel}/${realChapterId}`;
const write = (relative, value) => {
  const file = path.join(root, ...String(relative).split("/"));
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" || Buffer.isBuffer(value) ? value : `${JSON.stringify(value, null, 2)}\n`);
  return file;
};
const sha = relative => crypto.createHash("sha256").update(fs.readFileSync(path.join(root, ...String(relative).split("/")))).digest("hex");
const dataBytes = () => `// ${episode} generated qualification render scaffold\nexport const CHAPTERS=[{id:'${realChapterId}',start:0,end:${duration}}];\n`;
const indexRel = `${chapterRel}/index.html`, manifestRel = compositionManifestPath(episode), renderPlanRel = "build/render_plan.json";
const sourceRel = "assets/TH_Converted.mp3", sliceRel = `${chapterRel}/input-audio.mp3`, sliceManifestRel = sliceManifestPath(episode), auditRel = "build/audit_pass.json";
const canonicalComposition = () => [{id: realChapterId, dur: q25(duration), file: `${realChapterId}/index.html`, elements: [], outputSha256: sha(indexRel)}];
const canonicalSlice = ({createdAt="2026-09-07T01:00:00.000Z", runId="s24-run"}={}) => ({
  schemaVersion: 1, episode, createdAt, runId, source: sourceRel, sourceSha256: sha(sourceRel), mode: "vo-only",
  entries: [{id: realChapterId, start: 0, end: duration, durationSeconds: duration + 0.01, file: sliceRel, outputSha256: sha(sliceRel)}],
});
const canonicalAudit = ({at="2026-09-07T01:00:01.000Z", chaptersDir=chaptersRel}={}) => ({episode, status:"PASS", at, chaptersDir});

try {
  write("build/data.mjs", dataBytes());
  write(sourceRel, Buffer.from("qualification-source-bytes"));
  write(indexRel, "<html><body>real ch0_fixture composition</body></html>\n");
  write(renderPlanRel, {episode, elements: []});
  write(manifestRel, canonicalComposition());

  assert.equal(validateCompositionEvidence(root, episode).ok, true, "real ch0_fixture composition validates");
  write(manifestRel,[{...canonicalComposition()[0],dur:q25(duration)+0.04}]);
  assert.equal(validateCompositionEvidence(root,episode).ok,false,"composition manifest dur must exactly bind gen Q25 current CHAPTERS span");
  write(manifestRel,canonicalComposition());
  const gen = beginStage("composition-generation", {root, episode, command:["node","build/gen.mjs"]});
  gen.complete({evidence:[renderPlanRel, manifestRel], summary:"composition complete"});
  let journal = readStageJournal(root), s23Event = [...journal.history].reverse().find(row => row.stage === "composition-generation" && row.event === "completed");
  const s23Paths = s23Event.evidence.map(row => String(row.path).replaceAll("\\", "/"));
  assert.deepEqual([...s23Paths].sort(), [renderPlanRel, manifestRel, indexRel].sort(), "S23 journal owns only render plan, composition manifest, and exact referenced index bytes");
  assert.equal(s23Paths.includes(chaptersRel), false, "S23 journal must never own the mutable chapter directory recursively");
  assert(s23Event.evidence.every(proof => validateJournalProof(root, episode, proof, hashPath).ok), "S23 transitive byte proofs validate");

  const exactIndexBytes = fs.readFileSync(path.join(root, ...indexRel.split("/")));
  write(indexRel, "mutated\n");
  assert.equal(validateCompositionEvidence(root, episode).ok, false, "current index-byte mutation invalidates S23");
  fs.writeFileSync(path.join(root, ...indexRel.split("/")), exactIndexBytes); write(manifestRel, canonicalComposition());
  fs.rmSync(path.join(root, ...indexRel.split("/")));
  assert.equal(validateCompositionEvidence(root, episode).ok, false, "missing manifest-referenced index invalidates S23");
  fs.writeFileSync(path.join(root, ...indexRel.split("/")), exactIndexBytes); write(manifestRel, canonicalComposition());
  write(`${chaptersRel}/ch_extra/index.html`, "extra\n");
  assert.equal(validateCompositionEvidence(root, episode).ok, false, "extra unmanifested index invalidates exact S23 set");
  fs.rmSync(path.join(root, ...`${chaptersRel}/ch_extra`.split("/")), {recursive:true, force:true});
  write(manifestRel, [{...canonicalComposition()[0], id:"Ch0_fixture", file:"Ch0_fixture/index.html"}]);
  assert.equal(validateCompositionEvidence(root, episode).ok, false, "case-alias composition identity is rejected");
  write(manifestRel, [{...canonicalComposition()[0], file:`${realChapterId}\\index.html`}]);
  assert.equal(validateCompositionEvidence(root, episode).ok, false, "backslash composition manifest path is rejected");
  write(manifestRel, [{...canonicalComposition()[0], file:"../escaped/index.html"}]);
  assert.equal(validateCompositionEvidence(root, episode).ok, false, "composition path escape is rejected");
  write(manifestRel, canonicalComposition());

  write(sliceRel, wavBytes(duration));
  write(sliceManifestRel, canonicalSlice());
  write(auditRel, canonicalAudit({chaptersDir: chaptersRel.replaceAll("/", path.sep)}));
  assert.equal(validateSliceEvidence(root, episode).ok, true, "S24 binds the live vo-only source, real ch0_fixture CHAPTERS row, and exact slice bytes");
  const auditFirst = validateAuditPassEvidence(root, episode);
  assert.equal(auditFirst.ok, true, "relative Windows-style audit chaptersDir canonicalizes to the current chapters root");

  const audit = beginStage("structural-audit", {root, episode, command:["node","build/tools/audit_all.mjs",chaptersRel]});
  audit.complete({evidence:[sliceManifestRel, auditRel], summary:"audit complete"});
  journal = readStageJournal(root);
  const s24Event = [...journal.history].reverse().find(row => row.stage === "structural-audit" && row.event === "completed");
  const s24Paths = s24Event.evidence.map(row => String(row.path).replaceAll("\\", "/"));
  assert.deepEqual([...s24Paths].sort(), [sliceManifestRel, sliceRel, auditRel].sort(), "S24 journal owns only slice manifest, audit pass, and exact referenced slice bytes");
  assert.equal(s24Paths.includes(chaptersRel), false, "S24 journal must never own audit-created junctions or later render media");

  // S25 legitimately reissues only receipt metadata. Relative/absolute chaptersDir are semantically identical.
  write(sliceManifestRel, canonicalSlice({createdAt:"2026-09-07T01:05:00.000Z", runId:"s25-rerun"}));
  write(auditRel, canonicalAudit({at:"2026-09-07T01:05:01.000Z", chaptersDir:path.join(root, ...chaptersRel.split("/"))}));
  assert(s24Event.evidence.every(proof => validateJournalProof(root, episode, proof, hashPath).ok), "S25 createdAt/runId/audit-at reissue plus absolute chaptersDir spelling preserves semantic S24 ownership");
  write(auditRel, {...canonicalAudit({at:"2026-09-07T01:05:01.000Z", chaptersDir:path.join(root, ...chaptersRel.split("/"))}), substantiveProbe:"changed"});
  assert.equal(validateJournalProof(root, episode, s24Event.evidence.find(proof => proof.bindingKind === "s24-audit-pass-semantic-v2"), hashPath).ok, false,
    "audit semantic projection excludes only at/chaptersDir spelling; every other field remains bound");
  write(auditRel, canonicalAudit({at:"2026-09-07T01:05:01.000Z", chaptersDir:path.join(root, ...chaptersRel.split("/"))}));

  const sliceDoc = canonicalSlice({createdAt:"2026-09-07T01:05:00.000Z", runId:"s25-rerun"});
  write(sliceManifestRel, {...sliceDoc, source: sourceRel.replaceAll("/", "\\")});
  assert.equal(validateSliceEvidence(root, episode).ok, false, "noncanonical source backslashes are rejected");
  write(sliceManifestRel, {...sliceDoc, entries:[{...sliceDoc.entries[0], file:sliceRel.replaceAll("/", "\\")}]});
  write(sliceManifestRel, {...sliceDoc, entries:[{...sliceDoc.entries[0], file:`videos/${episode}/chapters/../escaped/input-audio.mp3`}]});
  assert.equal(validateSliceEvidence(root, episode).ok, false, "slice manifest path escape is rejected");
  write(sliceManifestRel, {...sliceDoc, entries:[{...sliceDoc.entries[0], id:"Ch0_fixture", file:`videos/${episode}/chapters/Ch0_fixture/input-audio.mp3`}]});
  assert.equal(validateSliceEvidence(root, episode).ok, false, "slice case-alias chapter identity is rejected");  assert.equal(validateSliceEvidence(root, episode).ok, false, "noncanonical slice backslashes are rejected");
  write(sliceManifestRel, {...sliceDoc, entries:[{...sliceDoc.entries[0], start:0.04}]});
  assert.equal(validateSliceEvidence(root, episode).ok, false, "current CHAPTERS start/end drift is rejected");
  write(sliceManifestRel, {...sliceDoc, entries:[{...sliceDoc.entries[0], durationSeconds:duration+0.31}]});
  assert.equal(validateSliceEvidence(root, episode).ok, false, "slice manifest duration outside tolerance is rejected");
  write(sliceRel,wavBytes(duration-1));
  write(sliceManifestRel,{...sliceDoc,entries:[{...sliceDoc.entries[0],outputSha256:sha(sliceRel)}]});
  assert.equal(validateSliceEvidence(root,episode).ok,false,"current slice ffprobe duration drift is rejected even when manifest hash and declared duration are refreshed");
  write(sliceRel,wavBytes(duration));
  write(sliceManifestRel, {...sliceDoc, entries:[sliceDoc.entries[0], {...sliceDoc.entries[0], id:"Ch0_fixture"}]});
  assert.equal(validateSliceEvidence(root, episode).ok, false, "duplicate/case-alias slice entries are rejected");
  write(sliceManifestRel, sliceDoc);
  write(`${chapterRel}/input-video.mp4`, "stale alternate slice\n");
  assert.equal(validateSliceEvidence(root, episode).ok, false, "extra stale alternate slice media violates the exact current slice set");
  fs.rmSync(path.join(root, ...`${chapterRel}/input-video.mp4`.split("/")));
  assert.equal(validateSliceEvidence(root, episode).ok, true);

  // Junction substitution of the owned chapter path must fail even though lexical paths remain under root.
  const chapterAbs = path.join(root, ...chapterRel.split("/")), replacement = path.join(root, "build", "replacement-chapter");
  fs.mkdirSync(replacement, {recursive:true});
  fs.writeFileSync(path.join(replacement, "index.html"), exactIndexBytes);
  fs.writeFileSync(path.join(replacement, "input-audio.mp3"), fs.readFileSync(path.join(root, ...sliceRel.split("/"))));
  fs.rmSync(chapterAbs, {recursive:true, force:true});
  fs.symlinkSync(replacement, chapterAbs, "junction");
  assert.equal(validateCompositionEvidence(root, episode).ok, false, "S23 rejects junction ancestry for manifest-owned index bytes");
  assert.equal(validateSliceEvidence(root, episode).ok, false, "S24 rejects junction ancestry for manifest-owned slice bytes");
  fs.unlinkSync(chapterAbs); fs.mkdirSync(chapterAbs, {recursive:true});
  fs.writeFileSync(path.join(chapterAbs, "index.html"), exactIndexBytes);
  fs.writeFileSync(path.join(chapterAbs, "input-audio.mp3"), wavBytes(duration));
  write(manifestRel, canonicalComposition()); write(sliceManifestRel, canonicalSlice());

  write("ordinary/nested-proof.json", "ordinary raw proof\n");
  const ordinary=beginStage("ordinary-path-probe", {root, episode, command:["fixture"]});
  ordinary.complete({evidence:["ordinary/nested-proof.json"]});
  const ordinaryEvent=[...readStageJournal(root).history].reverse().find(row=>row.stage==="ordinary-path-probe"&&row.event==="completed");
  assert.equal(ordinaryEvent.evidence[0].path, path.relative(root, path.join(root,"ordinary","nested-proof.json")),
    "ordinary stage-journal evidence keeps native Windows path.relative serialization exactly");
  assert.equal(ordinaryEvent.evidence[0].bindingKind, undefined, "ordinary stage evidence remains raw even when scoped semantic ownership exists elsewhere");
  const malformedAbsoluteRawProof={path:path.join(root,renderPlanRel),exists:true,sha256:sha(renderPlanRel)};
  assert.equal(validateJournalProof(root,episode,malformedAbsoluteRawProof,hashPath).ok,false,
    "scoped recovery validation rejects malformed absolute raw journal proof without changing generic beginStage serialization");
} finally {
  fs.rmSync(root, {recursive:true, force:true});
}
console.log("stage evidence ownership: PASS (real EP901 ch0_fixture, exact S23/S24 bytes, S25 semantic reissue)");