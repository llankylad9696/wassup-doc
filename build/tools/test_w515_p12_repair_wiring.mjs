import test, {after} from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createP12ProductionRepairSeams, writeGenerationArtifact} from "./lib/p12_repair_production.mjs";
import {defectMapFromWatchthrough, repairLedgerPath, runP12TargetedRepairLoop} from "./lib/p12_targeted_repair.mjs";
import {removeTempDirSafe} from "./lib/test_temp.mjs";
import {renderGraphHash} from "./lib/render_graph.mjs";

// W515: the production P12 repair seams end to end with stubbed heavy collaborators (search, P10 compile, P11 render, stage commit):
// defect -> P08 replacement -> chapter-scoped P10 -> exactly one chapter re-rendered -> accepted + memory rows; worse -> snapshot restored + REJECT row.

const hex = value => crypto.createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex");
const temps = [];
after(() => temps.forEach(dir => removeTempDirSafe(dir)));
const EPISODE = "EP901";
const wt = () => Object.assign(new Error("P12 final watch-through failed: final watch-through failed for beat b1"), {code: "QA_BLOCK"});
const BEATS = [["b1", "chapter-one", 0], ["b2", "chapter-two", 1]];

const critic = (tag, failures = {}) => {
  const sheet = {schemaVersion: 1, episode: EPISODE, finalSha256: hex(`final-${tag}`),
    samples: BEATS.map(([beat, chapterId, start]) => ({beat, chapterId, window: [start, start + 1], narration: "A narrated sentence", intent: {sourceCandidateId: `cand-${beat}`}, frames: [{sha256: "a"}]}))};
  const review = {schemaVersion: 1, episode: EPISODE, finalSha256: sheet.finalSha256, reviewerRunId: `critic-${tag}`, inputHashes: Object.fromEntries(BEATS.map(([beat]) => [beat, `h-${beat}`])),
    verdicts: BEATS.map(([beat]) => ({beat, verdict: failures[beat] ? "FAIL" : "PASS", narrationVisualMatch: !failures[beat], textOverflow: false, reviewInputSha256: `h-${beat}`,
      note: "shows: some scene | narration: the sentence | verdict because: reasons are given here",
      ...(failures[beat] ? {defect: {problem: "The footage shows a modern highway, not the dam", severity: "major", cause: "retrieval", recommendedAction: "re-search", replacementConstraints: {}}} : {})}))};
  return {sheet, review, defects: defectMapFromWatchthrough({sheet, review})};
};

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "w515-p12-wiring-"));
  temps.push(root);
  const runId = `run-v1-${hex(root)}`, write = (relative, bytes) => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, bytes); };
  for (const stageId of ["P08", "P09", "P10", "P11"]) {
    const output = `build/runtime/pipeline/${EPISODE}/runs/${runId}/${stageId}/kept.json`;
    write(output, `{"stage":"${stageId}"}\n`);
    write(`${output}.manifest.json`, `{"kept":"${stageId}"}\n`);
    write(`build/runtime/pipeline/${EPISODE}/receipts/${stageId}.json`, `${JSON.stringify({stageId, stageRunId: `${stageId}-first`, outputs: [{role: "kept", path: output, manifestPath: `${output}.manifest.json`}], workUnits: []}, null, 2)}\n`);
  }
  write(`videos/${EPISODE}/chapters/chapter-one/render.mp4`, "original-one");
  write(`videos/${EPISODE}/chapters/chapter-two/render.mp4`, "original-two");
  write(`videos/${EPISODE}/chapters/render_manifest.json`, "{\"first\":true}\n");
  const context = {root, episode: EPISODE, runId, stageId: "P12", stageRunId: "p12-stage", profile: {channelId: "titanic-works"}, services: {}};
  return {root, runId, context, read: relative => fs.readFileSync(path.join(root, relative), "utf8")};
}

function stubs(fx) {
  const log = [], memory = [], commits = [];
  const allocation = {schemaVersion: "StoryboardAllocationV1", beats: [{beatId: "b1", candidateId: "cand-b1", treatmentId: "t", opportunityIds: ["o1"]}, {beatId: "b2", candidateId: "cand-b2", treatmentId: "t", opportunityIds: ["o2"]}]};
  const p08 = {allocation, overlays: {schemaVersion: "OverlayResolutionV1", baseAllocationHash: renderGraphHash(allocation), overlays: []}, review: {schemaVersion: "PIndependentReviewV1"}, assets: {assets: [{candidateId: "cand-b1", sourceHash: hex("old-media"), recipe: {providerId: "wikimedia"}}]}};
  const artifacts = {"P08:allocation": () => p08.allocation, "P08:overlays": () => p08.overlays, "P08:review": () => p08.review, "P08:assets": () => p08.assets, "P10:chapter-input": () => ({chapters: []})};
  const deps = {
    readArtifact: ({stageId, role}) => { const value = artifacts[`${stageId}:${role}`]; assert.ok(value, `unexpected read ${stageId}:${role}`); return value(); },
    loadInputs: () => { log.push("load-inputs"); return {opportunities: [{opportunityId: "o1", kind: "base", visualPlan: {subject: "Hoover Dam spillway"}}], candidates: [], sourceMaterializations: {assets: []}, inventorySummary: {usable: []}}; },
    createKit: () => ({
      selectRetrieval: async ({defect}) => { log.push(`retrieval:${defect.beatId}:${defect.currentCandidateIds.join(",")}`); return {chapterId: defect.chapterId, beatId: defect.beatId, candidateId: "cand-new", selectorReceipt: {model: "claude-opus-5-5", requestId: "opus-pick-1"}}; },
      selectContinuity: async () => { throw new Error("continuity is not expected here"); },
      prepare: async ({choice, allocation: current, sourceMaterializations, inventorySummary}) => {
        log.push(`prepare:${choice.candidateId}`);
        const next = {...current, beats: current.beats.map(row => row.beatId === choice.beatId ? {...row, candidateId: choice.candidateId} : row)};
        return {allocation: next, undo: {}, beforeHash: hex(current), afterHash: hex(next), sourceMaterializations, inventorySummary, previous: {candidateId: "cand-b1"}, next: {candidateId: choice.candidateId},
          asset: {candidateId: choice.candidateId, sourceHash: hex("new-media"), recipe: {providerId: "pexels"}}, candidate: {providerId: "pexels"}};
      },
      rebuild: async ({allocation: revised}) => { log.push(`rebuild:${revised.beats[0].candidateId}`); return {manifest: {assets: []}, census: {censusHash: hex("census")}, closure: {closed: true}}; },
    }),
    writeArtifact: ({stageId, role, relativePath, payload}) => {
      const file = path.join(fx.root, relativePath); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, JSON.stringify(payload));
      return {role, path: relativePath, sha256: hex(payload), manifestPath: `${relativePath}.manifest.json`, stageId};
    },
    commitPStage: async ({context, outputs}) => {
      commits.push({stageId: context.stageId, stageRunId: context.stageRunId, roles: outputs.map(row => row.role)});
      const receipt = {stageId: context.stageId, stageRunId: context.stageRunId, outputs: outputs.map(({manifest, ...row}) => row), workUnits: []};
      fs.writeFileSync(path.join(fx.root, `build/runtime/pipeline/${EPISODE}/receipts/${context.stageId}.json`), JSON.stringify(receipt));
      return receipt;
    },
    readChapterInputs: () => [{chapterId: "chapter-one"}, {chapterId: "chapter-two"}],
    recompileP10: async (context, {generation, chapterIds}) => { log.push(`p10:g${generation}:${chapterIds.join(",")}:${context.stageId}`); return {outputs: [], changedChapterIds: ["chapter-one"]}; },
    produceP11: async (context, {generation, onlyChapterIds}) => {
      log.push(`p11:g${generation}:${onlyChapterIds.join(",")}:${context.stageId}`);
      assert.ok(!fs.existsSync(path.join(fx.root, `videos/${EPISODE}/chapters/chapter-one`)), "the chapter being re-rendered is moved aside first");
      for (const id of onlyChapterIds) { const dir = path.join(fx.root, `videos/${EPISODE}/chapters/${id}`); fs.mkdirSync(dir, {recursive: true}); fs.writeFileSync(path.join(dir, "render.mp4"), `repaired-${id}`); }
      fs.writeFileSync(path.join(fx.root, `videos/${EPISODE}/chapters/render_manifest.json`), "{\"repaired\":true}\n");
      return {outputs: []};
    },
    recordRepairDecision: row => { memory.push(row); return 1; },
  };
  return {deps, log, memory, commits};
}

test("the production seams are lazy: building them reads, searches and writes nothing", () => {
  const fx = fixture(), {deps, log, commits} = stubs(fx);
  const seams = createP12ProductionRepairSeams({context: fx.context, deps});
  for (const name of ["select", "apply", "rerender", "revert", "settle"]) assert.equal(typeof seams[name], "function", name);
  assert.deepEqual(log, []);
  assert.deepEqual(commits, []);
});

test("accepted repair: P08 replacement, chapter-scoped P10, exactly one chapter re-rendered, memory rows written", async () => {
  const fx = fixture(), {deps, log, memory, commits} = stubs(fx), seams = createP12ProductionRepairSeams({context: fx.context, deps});
  let attempts = 0;
  const result = await runP12TargetedRepairLoop({context: fx.context, attempt: async () => { attempts++; if (attempts === 1) throw wt(); return "delivered"; },
    observe: async () => critic("first", {b1: true}), ...seams});
  assert.equal(result, "delivered");
  assert.deepEqual(log, ["load-inputs", "retrieval:b1:cand-b1", "prepare:cand-new", "rebuild:cand-new", "p10:g1:chapter-one:P10", "p11:g1:chapter-one:P11"]);
  assert.deepEqual(commits.map(row => [row.stageId, row.roles.sort().join(",")]), [["P08", "allocation,assets,census,closure,kept,overlays"], ["P09", "kept"], ["P10", "kept"], ["P11", "kept"]]);
  assert.deepEqual(commits.slice(0, 2).map(row => row.stageRunId), ["P08-first", "P09-first"], "P08/P09 keep the attempt identity their evidence is bound to");
  assert.equal(fx.read(`videos/${EPISODE}/chapters/chapter-one/render.mp4`), "repaired-chapter-one");
  assert.equal(fx.read(`videos/${EPISODE}/chapters/chapter-two/render.mp4`), "original-two", "the unaffected chapter is never touched");
  const allocation = JSON.parse(fx.read(`build/runtime/pipeline/${EPISODE}/runs/${fx.runId}/selection/g1/allocation.json`));
  assert.equal(allocation.beats.find(row => row.beatId === "b1").candidateId, "cand-new", "the repaired allocation is published as a new generation");
  assert.deepEqual(memory.map(row => [row.verdict, row.providerId, row.itemId, row.contentHash, row.subject]),
    [["ACCEPT", "pexels", "cand-new", hex("new-media"), "Hoover Dam spillway"], ["REJECT", "wikimedia", "cand-b1", hex("old-media"), "Hoover Dam spillway"]]);
  const ledger = JSON.parse(fx.read(repairLedgerPath(fx.context)));
  assert.equal(ledger.status, "PASS");
  assert.equal(ledger.rounds[0].status, "ACCEPTED");
  assert.deepEqual(ledger.rounds[0].settlement, {status: "RECORDED", decisions: 2, appended: 2});
});

test("a worse watch-through reverts: committed receipts, render manifest and chapter bytes are restored, the new media is rejected", async () => {
  const fx = fixture(), {deps, memory} = stubs(fx), seams = createP12ProductionRepairSeams({context: fx.context, deps});
  const receiptsBefore = ["P08", "P09", "P10", "P11"].map(id => fx.read(`build/runtime/pipeline/${EPISODE}/receipts/${id}.json`));
  const seen = [critic("first", {b1: true}), critic("second", {b1: true, b2: true})];
  await assert.rejects(runP12TargetedRepairLoop({context: fx.context, attempt: async () => { throw wt(); }, observe: async () => seen.shift(), ...seams}),
    error => error.repairStatus === "NO_IMPROVEMENT");
  assert.deepEqual(["P08", "P09", "P10", "P11"].map(id => fx.read(`build/runtime/pipeline/${EPISODE}/receipts/${id}.json`)), receiptsBefore);
  assert.equal(fx.read(`videos/${EPISODE}/chapters/render_manifest.json`), "{\"first\":true}\n");
  assert.equal(fx.read(`videos/${EPISODE}/chapters/chapter-one/render.mp4`), "original-one");
  assert.equal(fx.read(`videos/${EPISODE}/chapters/chapter-two/render.mp4`), "original-two");
  assert.ok(!fs.existsSync(path.join(fx.root, `videos/${EPISODE}/_work/${fx.runId}/p12-repair/round-1/chapter-one`)), "the stashed chapter moved back");
  assert.deepEqual(memory.map(row => [row.verdict, row.itemId]), [["REJECT", "cand-new"]]);
  const ledger = JSON.parse(fx.read(repairLedgerPath(fx.context)));
  assert.equal(ledger.rounds[0].status, "REVERTED");
});

test("a failed render reverts and records the failing candidate with the failure code", async () => {
  const fx = fixture(), {deps, memory} = stubs(fx);
  deps.produceP11 = async () => { throw Object.assign(new Error("chapter render audit failed"), {code: "TECHNICAL_REJECT"}); };
  const seams = createP12ProductionRepairSeams({context: fx.context, deps});
  await assert.rejects(runP12TargetedRepairLoop({context: fx.context, attempt: async () => { throw wt(); }, observe: async () => critic("first", {b1: true}), ...seams}), /chapter render audit failed/);
  assert.equal(fx.read(`videos/${EPISODE}/chapters/chapter-one/render.mp4`), "original-one");
  assert.deepEqual(memory.map(row => [row.verdict, row.itemId, /TECHNICAL_REJECT/.test(row.reason)]), [["REJECT", "cand-new", true]]);
});

test("generation artifacts are schema-checked and never silently replace a different committed file", () => {
  const fx = fixture(), relativePath = `build/runtime/pipeline/${EPISODE}/runs/${fx.runId}/selection/g1/closure.json`;
  const closure = {schemaVersion: "PSelectionClosureV1", episodeId: EPISODE, runId: fx.runId, allocationHash: hex(1), overlayHash: hex(2), reviewHash: hex(3), assetsHash: hex(4), censusHash: hex(5), closed: true};
  const row = writeGenerationArtifact({context: fx.context, stageId: "P08", role: "closure", relativePath, payload: closure, schema: "PSelectionClosureV1"});
  assert.equal(row.path, relativePath);
  assert.ok(fs.existsSync(path.join(fx.root, `${relativePath}.manifest.json`)));
  assert.throws(() => writeGenerationArtifact({context: fx.context, stageId: "P08", role: "closure", relativePath, payload: {...closure, closed: false}, schema: "PSelectionClosureV1"}), error => error.code === "QA_BLOCK");
  assert.throws(() => writeGenerationArtifact({context: fx.context, stageId: "P08", role: "closure", relativePath, payload: {...closure, censusHash: hex(6)}, schema: "PSelectionClosureV1"}), error => error.code === "STALE_CHECKPOINT");
  writeGenerationArtifact({context: fx.context, stageId: "P08", role: "closure", relativePath, payload: {...closure, censusHash: hex(6)}, schema: "PSelectionClosureV1", overwrite: true});
});

test("P12 delivery builds the production seams and passes the settlement through", () => {
  const source = fs.readFileSync(new URL("./p12_delivery.mjs", import.meta.url), "utf8");
  assert.match(source, /context\.services\.p12\.targetedRepair = createP12ProductionRepairSeams\(\{context\}\)/);
  assert.match(source, /settle: repair\.settle/);
});
