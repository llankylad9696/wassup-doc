import test, {after} from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {createP12ProductionRepairSeams} from "./lib/p12_repair_production.mjs";
import {declaredDwellBounds, declaresSafeArea, planOperationTarget, selectOperationRepair} from "./lib/p12_repair_seams.mjs";
import {defectMapFromWatchthrough, repairHistory, repairLedgerPath, runP12TargetedRepairLoop} from "./lib/p12_targeted_repair.mjs";
import {loadTreatmentRegistry} from "./lib/treatment_registry.mjs";
import {removeTempDirSafe} from "./lib/test_temp.mjs";
import {renderGraphHash} from "./lib/render_graph.mjs";

// W519: deterministic retime / reframe repairs end to end through the W515 production seams, with the same stubbed heavy collaborators
// (search kit, P10 compile, P11 render, stage commit). The beat keeps its media; only its treatment changes through the normal generation commit.

const hex = value => crypto.createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex");
const temps = [];
after(() => temps.forEach(dir => removeTempDirSafe(dir)));
const EPISODE = "EP901";
const wt = () => Object.assign(new Error("P12 final watch-through failed: final watch-through failed for beat b1"), {code: "QA_BLOCK"});
const BEATS = [["b1", "chapter-one", 0], ["b2", "chapter-two", 1]];
const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));

const insets = {type: "object", properties: Object.fromEntries(["left", "right", "top", "bottom"].map(side => [side, {type: "number", minimum: 0.06, maximum: 0.18}]))};
const entry = (id, extra = {}) => ({id, status: "qualified", assetClasses: ["image", "photo"], paramsSchema: {type: "object", properties: {}}, ...extra});
const REGISTRY = {treatments: [
  entry("still-motion"),
  entry("plain"),                                                                                          // no safeArea, no timing field
  entry("held", {status: "blocked", paramsSchema: {type: "object", properties: {safeArea: insets}}}),     // would fit but is not qualified
  entry("safe-frame", {paramsSchema: {type: "object", properties: {safeArea: insets}}}),                  // reframe capable
  entry("short-card", {paramsSchema: {type: "object", properties: {durationSec: {type: "number", minimum: 0.5, maximum: 2}}}}),
  entry("timed-card", {paramsSchema: {type: "object", properties: {durationSec: {type: "number", minimum: 2, maximum: 8}}}}),   // retime capable for a 4 s beat
  entry("video-only", {assetClasses: ["video"], paramsSchema: {type: "object", properties: {safeArea: insets}}}),
]};

const critic = (tag, defects = {}) => {
  const sheet = {schemaVersion: 1, episode: EPISODE, finalSha256: hex(`final-${tag}`),
    samples: BEATS.map(([beat, chapterId, start]) => ({beat, chapterId, window: [start, start + 1], narration: "A narrated sentence", intent: {sourceCandidateId: `cand-${beat}`}, frames: [{sha256: "a"}]}))};
  const review = {schemaVersion: 1, episode: EPISODE, finalSha256: sheet.finalSha256, reviewerRunId: `critic-${tag}`, inputHashes: Object.fromEntries(BEATS.map(([beat]) => [beat, `h-${beat}`])),
    verdicts: BEATS.map(([beat]) => {
      const spec = defects[beat];
      return {beat, verdict: spec ? "FAIL" : "PASS", narrationVisualMatch: true, textOverflow: spec?.cause === "text-overflow", reviewInputSha256: `h-${beat}`,
        note: "shows: some scene | narration: the sentence | verdict because: reasons are given here",
        ...(spec ? {defect: {problem: spec.cause === "pacing" ? "The shot lingers far too long" : "The caption runs off the safe area", severity: spec.severity || "major", cause: spec.cause,
          recommendedAction: spec.cause === "pacing" ? "retime" : "retime-or-reframe", replacementConstraints: {}}} : {})};
    })};
  return {sheet, review, defects: defectMapFromWatchthrough({sheet, review})};
};

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "w519-p12-ops-"));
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

const receipt = {provider: "claude-local", model: "claude-opus-5-5", requestId: "opus-alloc-1", budgetReservationId: "budget-1", decisionHash: hex("alloc-decision")};
const beatRow = (beatId, index, extra = {}) => ({beatId, wordStartMs: index * 4000, wordEndMs: index * 4000 + 4000, candidateId: `cand-${beatId}`, treatmentId: "still-motion", opportunityIds: [`o${index + 1}`],
  rationale: "P07 base allocation", fallbackChain: [], parameterOptions: [{name: "variant", value: "push-in"}], opusDecisionReceipt: receipt, ...extra});
const chainOf = (...ids) => ids.map(treatmentId => ({candidateId: "cand-b1", treatmentId}));

function stubs(fx, {b1Chain = chainOf("plain", "held", "video-only", "safe-frame", "short-card", "timed-card"), maxRounds} = {}) {
  const log = [], memory = [], commits = [], written = new Map();
  const allocation = {schemaVersion: "StoryboardAllocationV1", allocationId: "alloc-0", beats: [beatRow("b1", 0, {fallbackChain: b1Chain}), beatRow("b2", 1)]};
  const p08 = {allocation,
    overlays: {schemaVersion: "OverlayResolutionV1", baseAllocationHash: renderGraphHash(allocation), overlays: []}, review: {schemaVersion: "PIndependentReviewV1"},
    assets: {assets: [{candidateId: "cand-b1", kind: "image", sourceHash: hex("media-b1"), recipe: {providerId: "wikimedia"}}, {candidateId: "cand-b2", kind: "image", sourceHash: hex("media-b2"), recipe: {providerId: "wikimedia"}}]}};
  const artifacts = {"P08:allocation": () => p08.allocation, "P08:overlays": () => p08.overlays, "P08:review": () => p08.review, "P08:assets": () => p08.assets, "P10:chapter-input": () => ({chapters: []})};
  const deps = {
    maxRounds,
    loadRegistry: () => REGISTRY,
    readArtifact: ({stageId, role}) => { const value = artifacts[`${stageId}:${role}`]; assert.ok(value, `unexpected read ${stageId}:${role}`); return value(); },
    loadInputs: () => { log.push("load-inputs"); return {opportunities: [{opportunityId: "o1", kind: "base", visualPlan: {subject: "Hoover Dam spillway"}}], candidates: [], sourceMaterializations: {assets: []}, inventorySummary: {usable: []}}; },
    createKit: () => ({
      selectRetrieval: async () => { log.push("retrieval"); throw new Error("an operation repair must never search for media"); },
      selectContinuity: async () => { log.push("continuity"); throw new Error("an operation repair must never search for media"); },
      prepare: async () => { log.push("prepare"); throw new Error("an operation repair must never replace media"); },
      rebuild: async ({allocation: revised}) => { log.push(`rebuild:${revised.beats[0].candidateId}:${revised.beats[0].treatmentId}`); return {manifest: {assets: []}, census: {censusHash: hex("census")}, closure: {closed: true}}; },
    }),
    writeArtifact: ({stageId, role, relativePath, payload}) => {
      const file = path.join(fx.root, relativePath); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, JSON.stringify(payload));
      if (stageId === "P08" && ["allocation", "overlays"].includes(role)) written.set(relativePath, payload);
      return {role, path: relativePath, sha256: hex(payload), manifestPath: `${relativePath}.manifest.json`, stageId};
    },
    commitPStage: async ({context, outputs}) => {
      commits.push({stageId: context.stageId, roles: outputs.map(row => row.role)});
      const allocationRow = outputs.find(row => context.stageId === "P08" && row.role === "allocation");
      if (allocationRow) p08.allocation = written.get(allocationRow.path);   // the committed P08 allocation is now the new generation
      const overlaysRow = outputs.find(row => context.stageId === "P08" && row.role === "overlays");
      if (overlaysRow) p08.overlays = written.get(overlaysRow.path);         // ... and so are its overlays, rebound to it
      const body = {stageId: context.stageId, stageRunId: context.stageRunId, outputs: outputs.map(({manifest, ...row}) => row), workUnits: []};
      fs.writeFileSync(path.join(fx.root, `build/runtime/pipeline/${EPISODE}/receipts/${context.stageId}.json`), JSON.stringify(body));
      return body;
    },
    readChapterInputs: () => [{chapterId: "chapter-one"}, {chapterId: "chapter-two"}],
    recompileP10: async (context, {generation, chapterIds}) => { log.push(`p10:g${generation}:${chapterIds.join(",")}`); return {outputs: [], changedChapterIds: ["chapter-one"]}; },
    produceP11: async (context, {generation, onlyChapterIds}) => {
      log.push(`p11:g${generation}:${onlyChapterIds.join(",")}`);
      for (const id of onlyChapterIds) { const dir = path.join(fx.root, `videos/${EPISODE}/chapters/${id}`); fs.mkdirSync(dir, {recursive: true}); fs.writeFileSync(path.join(dir, "render.mp4"), `repaired-${id}-g${generation}`); }
      fs.writeFileSync(path.join(fx.root, `videos/${EPISODE}/chapters/render_manifest.json`), `{"repaired":${generation}}\n`);
      return {outputs: []};
    },
    recordRepairDecision: row => { memory.push(row); return 1; },
  };
  return {deps, log, memory, commits, p08};
}
const generation = (fx, n) => JSON.parse(fx.read(`build/runtime/pipeline/${EPISODE}/runs/${fx.runId}/selection/g${n}/allocation.json`));
const b1Of = allocation => allocation.beats.find(row => row.beatId === "b1");

test("text-overflow: reframe to the first safeArea-capable chain treatment, one chapter re-rendered, accepted, no media memory", async () => {
  const fx = fixture(), {deps, log, memory, commits} = stubs(fx), seams = createP12ProductionRepairSeams({context: fx.context, deps});
  let attempts = 0;
  const result = await runP12TargetedRepairLoop({context: fx.context, attempt: async () => { attempts++; if (attempts === 1) throw wt(); return "delivered"; },
    observe: async () => critic("first", {b1: {cause: "text-overflow"}}), ...seams});
  assert.equal(result, "delivered");
  assert.deepEqual(log, ["load-inputs", "rebuild:cand-b1:safe-frame", "p10:g1:chapter-one", "p11:g1:chapter-one"], "no search, no media replacement; exactly one chapter through P10 and P11");
  assert.deepEqual(commits.map(row => row.stageId), ["P08", "P09", "P10", "P11"]);
  const row = b1Of(generation(fx, 1));
  assert.equal(row.treatmentId, "safe-frame", "plain (no safeArea), held (not qualified) and video-only (wrong media) are skipped");
  assert.equal(row.candidateId, "cand-b1", "the beat keeps its media");
  assert.deepEqual(row.parameterOptions, [], "parameterOptions reset to the new treatment's defaults");
  assert.deepEqual(row.fallbackChain.map(item => item.treatmentId), ["plain", "held", "video-only", "short-card", "timed-card"], "the chosen treatment leaves the chain and the old one is not re-offered");
  assert.deepEqual(row.opusDecisionReceipt, receipt);
  assert.equal(generation(fx, 1).beats.find(item => item.beatId === "b2").treatmentId, "still-motion", "other beats are untouched");
  assert.equal(fx.read(`videos/${EPISODE}/chapters/chapter-one/render.mp4`), "repaired-chapter-one-g1");
  assert.equal(fx.read(`videos/${EPISODE}/chapters/chapter-two/render.mp4`), "original-two");
  assert.deepEqual(memory, [], "operations change no media identity, so they write no media-memory rows");
  const ledger = JSON.parse(fx.read(repairLedgerPath(fx.context)));
  assert.equal(ledger.status, "PASS");
  assert.equal(ledger.rounds[0].status, "ACCEPTED");
  assert.deepEqual(ledger.rounds[0].chapters, ["chapter-one"]);
  const decision = ledger.rounds[0].decisions[0];
  assert.equal(decision.choice.operation, "reframe");
  assert.equal(decision.choice.candidateId, undefined, "operation choices carry no candidateId");
  assert.equal(decision.choice.parameters.treatmentId, "safe-frame");
  assert.deepEqual(ledger.rounds[0].settlement, {status: "RECORDED", decisions: 0, appended: 0});
});

test("pacing: retime to the first chain treatment whose declared timing envelope fits the beat span", async () => {
  const fx = fixture(), {deps, log, memory} = stubs(fx), seams = createP12ProductionRepairSeams({context: fx.context, deps});
  let attempts = 0;
  await runP12TargetedRepairLoop({context: fx.context, attempt: async () => { attempts++; if (attempts === 1) throw wt(); return "delivered"; },
    observe: async () => critic("first", {b1: {cause: "pacing"}}), ...seams});
  assert.deepEqual(log, ["load-inputs", "rebuild:cand-b1:timed-card", "p10:g1:chapter-one", "p11:g1:chapter-one"]);
  const row = b1Of(generation(fx, 1));
  assert.equal(row.treatmentId, "timed-card", "safe-frame declares no timing, short-card's 0.5-2 s envelope cannot hold a 4 s beat");
  assert.equal(row.candidateId, "cand-b1");
  assert.deepEqual(row.parameterOptions, []);
  assert.deepEqual(memory, []);
  const decision = JSON.parse(fx.read(repairLedgerPath(fx.context))).rounds[0].decisions[0];
  assert.deepEqual([decision.choice.operation, decision.choice.parameters.basis, decision.choice.parameters.spanMs], ["retime", "dwell", 4000]);
});

test("pacing with no eligible treatment: the defect escalates to human review and nothing is applied or rendered", async () => {
  for (const chain of [chainOf("plain", "safe-frame", "short-card"), []]) {
    const fx = fixture(), {deps, log, commits} = stubs(fx, {b1Chain: chain}), seams = createP12ProductionRepairSeams({context: fx.context, deps});
    const error = await runP12TargetedRepairLoop({context: fx.context, attempt: async () => { throw wt(); }, observe: async () => critic("first", {b1: {cause: "pacing"}}), ...seams}).then(() => null, e => e);
    assert.equal(error.repairStatus, "HUMAN_REVIEW");
    assert.equal(error.humanReview.length, 1);
    assert.deepEqual(log, [], "nothing was loaded, searched, compiled or rendered");
    assert.deepEqual(commits, []);
    assert.match(JSON.parse(fx.read(repairLedgerPath(fx.context))).escalations[0].reason, /no eligible pacing operation/);
    assert.equal(fx.read(`videos/${EPISODE}/chapters/chapter-one/render.mp4`), "original-one");
  }
});

test("no eligible reframe and no eligible retime escalates a text-overflow defect", async () => {
  const fx = fixture(), {deps, log, commits} = stubs(fx, {b1Chain: chainOf("plain", "held", "video-only", "short-card")}), seams = createP12ProductionRepairSeams({context: fx.context, deps});
  const error = await runP12TargetedRepairLoop({context: fx.context, attempt: async () => { throw wt(); }, observe: async () => critic("first", {b1: {cause: "text-overflow"}}), ...seams}).then(() => null, e => e);
  assert.equal(error.repairStatus, "HUMAN_REVIEW");
  assert.deepEqual([log, commits], [[], []]);
  const reason = JSON.parse(fx.read(repairLedgerPath(fx.context))).escalations[0].reason;
  assert.ok(reason.includes("reframe: plain: declares no safeArea capability (+3 more)"), reason);
  assert.ok(reason.includes("retime: plain: declares no timing field (+3 more)"), reason);
});

test("a beat never gets the same operation twice across rounds: reframe, then retime, then human review", async () => {
  const fx = fixture(), {deps, log} = stubs(fx, {maxRounds: 3}), seams = createP12ProductionRepairSeams({context: fx.context, deps});
  const seen = [critic("first", {b1: {cause: "text-overflow", severity: "critical"}}), critic("second", {b1: {cause: "text-overflow", severity: "major"}}), critic("third", {b1: {cause: "text-overflow", severity: "minor"}})];
  const error = await runP12TargetedRepairLoop({context: fx.context, attempt: async () => { throw wt(); }, observe: async () => seen.shift(), ...seams}).then(() => null, e => e);
  assert.equal(error.repairStatus, "HUMAN_REVIEW");
  const ledger = JSON.parse(fx.read(repairLedgerPath(fx.context)));
  assert.deepEqual(ledger.rounds.map(round => round.status), ["ACCEPTED", "ACCEPTED", "HUMAN_REVIEW"]);
  assert.deepEqual(ledger.rounds.slice(0, 2).map(round => [round.decisions[0].choice.operation, round.decisions[0].choice.parameters.treatmentId]), [["reframe", "safe-frame"], ["retime", "timed-card"]]);
  assert.deepEqual(log.filter(line => line.startsWith("rebuild")), ["rebuild:cand-b1:safe-frame", "rebuild:cand-b1:timed-card"]);
  assert.equal(b1Of(generation(fx, 2)).treatmentId, "timed-card", "round two worked from the round one generation");
  assert.deepEqual(repairHistory(ledger).operations, {b1: ["reframe", "retime"]}, "accepted operations count as tried");
  assert.match(ledger.escalations[0].reason, /no untried text-overflow operation/);
});

test("a worse watch-through reverts the operation: snapshot restored, no memory rows, the reverted treatment is never offered again", async () => {
  const fx = fixture(), {deps, memory} = stubs(fx), seams = createP12ProductionRepairSeams({context: fx.context, deps});
  const receiptsBefore = ["P08", "P09", "P10", "P11"].map(id => fx.read(`build/runtime/pipeline/${EPISODE}/receipts/${id}.json`));
  const seen = [critic("first", {b1: {cause: "text-overflow"}}), critic("second", {b1: {cause: "text-overflow"}, b2: {cause: "pacing"}})];
  const error = await runP12TargetedRepairLoop({context: fx.context, attempt: async () => { throw wt(); }, observe: async () => seen.shift(), ...seams}).then(() => null, e => e);
  assert.equal(error.repairStatus, "NO_IMPROVEMENT");
  assert.deepEqual(["P08", "P09", "P10", "P11"].map(id => fx.read(`build/runtime/pipeline/${EPISODE}/receipts/${id}.json`)), receiptsBefore);
  assert.equal(fx.read(`videos/${EPISODE}/chapters/render_manifest.json`), "{\"first\":true}\n");
  assert.equal(fx.read(`videos/${EPISODE}/chapters/chapter-one/render.mp4`), "original-one");
  assert.equal(fx.read(`videos/${EPISODE}/chapters/chapter-two/render.mp4`), "original-two");
  assert.deepEqual(memory, []);
  const ledger = JSON.parse(fx.read(repairLedgerPath(fx.context)));
  assert.equal(ledger.rounds[0].status, "REVERTED");
  assert.deepEqual(repairHistory(ledger), {excluded: {}, operations: {b1: ["reframe"]}, treatments: {b1: ["safe-frame"]}});
  // the next selection on this beat (a later run of the loop) moves on to retime and never offers safe-frame again
  const again = seams.select({context: fx.context, defect: critic("first", {b1: {cause: "text-overflow"}}).defects[0], round: 2, history: repairHistory(ledger)});
  const choice = await again;
  assert.deepEqual([choice.operation, choice.parameters.treatmentId], ["retime", "timed-card"]);
});

test("apply refuses an operation whose target is no longer eligible", async () => {
  const fx = fixture(), {deps} = stubs(fx), seams = createP12ProductionRepairSeams({context: fx.context, deps});
  const defect = critic("first", {b1: {cause: "text-overflow"}}).defects[0];
  const choice = await seams.select({context: fx.context, defect, round: 1, history: {}});
  await assert.rejects(seams.apply({context: fx.context, defect, choice: {...choice, parameters: {...choice.parameters, treatmentId: "plain"}}, round: 1}), error => error.code === "QA_BLOCK" && /no longer eligible/.test(error.message));
  await assert.rejects(seams.apply({context: fx.context, defect, choice: {...choice, parameters: {...choice.parameters, fromTreatmentId: "other"}}, round: 1}), error => error.code === "QA_BLOCK");
});

test("planner: fail closed on unknown media kind, missing registry, missing fields; eligibility reads the declared registry fields", () => {
  const row = beatRow("b1", 0, {fallbackChain: chainOf("safe-frame", "timed-card")});
  const plan = args => planOperationTarget({operation: "reframe", row, mediaKind: "image", registry: REGISTRY, ...args});
  assert.equal(plan().treatmentId, "safe-frame");
  assert.match(plan({mediaKind: undefined}).reason, /media kind null is unknown/);
  assert.match(plan({mediaKind: "video"}).reason, /does not accept video media/);
  assert.match(plan({registry: null}).reason, /registry is unavailable/);
  assert.match(plan({operation: "stretch"}).reason, /unsupported operation/);
  assert.match(plan({triedTreatments: ["safe-frame"]}).reason, /already tried and reverted/);
  assert.match(plan({row: {...row, fallbackChain: [{candidateId: "cand-other", treatmentId: "safe-frame"}]}}).reason, /names different media/);
  assert.match(plan({row: {...row, fallbackChain: []}}).reason, /empty fallback chain/);
  assert.match(plan({registry: {treatments: []}}).reason, /not in the registry/);
  assert.match(plan({operation: "retime", row: {...row, wordEndMs: row.wordStartMs}}).reason, /no word span/);
  assert.equal(plan({operation: "retime"}).treatmentId, "timed-card");
  assert.ok(plan({operation: "retime", row: {...row, wordEndMs: row.wordStartMs + 9000}}).skipped.some(line => line.includes("timed-card: span 9000 ms is outside its declared 2000-8000 ms")));
  assert.equal(declaresSafeArea(entry("x", {paramsSchema: {properties: {safeArea: {type: "object"}}}})), true, "the declared safeArea parameter is the capability; the renderer supplies default insets");
  assert.equal(declaresSafeArea(entry("x", {paramsSchema: {properties: {safeArea: {type: "object", properties: {left: {type: "number"}}}}}})), false, "spelled-out insets must be complete");
  assert.equal(declaresSafeArea(entry("x", {paramsSchema: {properties: {safeArea: {type: "string"}}}})), false);
  assert.equal(declaresSafeArea(entry("x")), false);
  assert.deepEqual(declaredDwellBounds(entry("x", {staticHold: {maxHoldSeconds: 3}})), {minMs: null, maxMs: 3000});
  assert.equal(declaredDwellBounds(entry("x")), null);
  assert.throws(() => selectOperationRepair({defect: critic("1", {b1: {cause: "pacing"}}).defects[0], history: {}, target: () => ({reason: "none"})}), /no eligible pacing operation for b1 \(retime: none\)/);
});

test("planner against the real treatment registry: only fields it actually declares make a treatment eligible", () => {
  const registry = loadTreatmentRegistry(REPO_ROOT);
  const row = beatRow("b1", 0, {fallbackChain: [{candidateId: "cand-b1", treatmentId: "push-in"}, {candidateId: "cand-b1", treatmentId: "stat-callout"}, {candidateId: "cand-b1", treatmentId: "video"}]});
  const reframe = planOperationTarget({operation: "reframe", row, mediaKind: "image", registry});
  assert.equal(reframe.treatmentId, "push-in", "push-in declares safeArea insets and accepts image media in the real registry");
  assert.match(planOperationTarget({operation: "reframe", row, mediaKind: "video", registry}).reason, /push-in: does not accept video media/);
  const retime = planOperationTarget({operation: "retime", row, mediaKind: "image", registry});
  assert.equal(retime.treatmentId, "stat-callout", "push-in declares no timing field; stat-callout declares durationSec 0.5-30 s");
  assert.ok(planOperationTarget({operation: "retime", row: {...row, wordEndMs: 40000}, mediaKind: "image", registry}).skipped.includes("stat-callout: span 40000 ms is outside its declared 500-30000 ms"));
});

