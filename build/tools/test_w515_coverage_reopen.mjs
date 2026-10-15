import test, {after} from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {openStageRetryStore} from "./lib/stage_retry_store.mjs";
import {MAX_P10_OVERLAY_REOPENS, attemptCoverageReopen, decideCoverageReopen} from "./lib/p_coverage_reopen.mjs";
import {REOPEN_CAUSES, flaggedCandidateIds, readReopenLedger, reopenLedgerPath, replacementFlagsPath} from "./lib/p_replacement_flags.mjs";
import {emitCoverageFeedback} from "./lib/coverage_feedback.mjs";
import {reopenPStages} from "./lib/p_engine_rebind.mjs";
import {removeTempDirSafe} from "./lib/test_temp.mjs";

// W515: the two self-describing COVERAGE_BLOCKs reopen the right stage automatically (bounded, fail closed); everything else still parks.

const hex = value => crypto.createHash("sha256").update(String(value)).digest("hex");
const temps = [];
after(() => temps.forEach(dir => removeTempDirSafe(dir)));
const EPISODE = "EP901";
const POLICY = fs.readFileSync(new URL("../config/coverage_feedback.json", import.meta.url));

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "w515-reopen-"));
  temps.push(root);
  const runId = `run-v1-${hex(root)}`, base = `build/runtime/pipeline/${EPISODE}`;
  const write = (relative, bytes) => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, bytes); return relative; };
  write("build/config/coverage_feedback.json", POLICY);
  write(`${base}/current.json`, JSON.stringify({runId}));
  const opportunities = [
    {opportunityId: "o1", kind: "base", chapterId: "c1", beatId: "b1", sourceSpan: {wordIds: ["w1"]}, visualPlan: {idealShot: "The dam wall from the canyon floor"}},
    {opportunityId: "o2", kind: "base", chapterId: "c1", beatId: "b2", sourceSpan: {wordIds: ["w2"]}, visualPlan: {idealShot: "Workers pouring concrete in 1933"}},
  ];
  const stageOutput = (stageId, role, payload) => {
    const relative = write(`${base}/runs/${runId}/${stageId}/${role}.json`, JSON.stringify(payload));
    write(`${relative}.manifest.json`, "{}");
    return {role, path: relative, manifestPath: `${relative}.manifest.json`, sha256: `sha256:${crypto.createHash("sha256").update(fs.readFileSync(path.join(root, relative))).digest("hex")}`};
  };
  for (const stageId of ["P02", "P03", "P06", "P08"]) {
    const outputs = [stageOutput(stageId, stageId === "P03" ? "opportunities" : "main", stageId === "P03" ? {items: opportunities} : {stageId})];
    write(`${base}/receipts/${stageId}.json`, JSON.stringify({runId, stageId, outputs, workUnits: []}));
  }
  write("build/runtime/pipeline/stage_retries.json", JSON.stringify({schemaVersion: "StageRetryStoreV1", stages: {}, workUnits: {[`${runId}:P06:unit-a`]: {status: "complete"}, [`${runId}:P02:unit-b`]: {status: "complete"}}}));
  const checkpoint = write(`build/runtime/checkpoints/${runId}/work-v1-${hex("cp")}.json`, JSON.stringify({runId, workUnitId: `work-v1-${hex("cp")}`, stageId: "P05"}));
  return {root, runId, base, opportunities, checkpoint, exists: relative => fs.existsSync(path.join(root, relative))};
}
const weakFeedback = (fx, planTag = "plan-1") => emitCoverageFeedback({context: {root: fx.root, episode: EPISODE, runId: fx.runId}, opportunities: fx.opportunities,
  summary: {planHash: hex(planTag), usable: [{opportunityId: "o1", candidateId: "cand-o1", treatmentOptions: ["ken-burns"]}]}});
const writeFlags = fx => {
  const file = replacementFlagsPath({root: fx.root, episode: EPISODE, runId: fx.runId});
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, JSON.stringify({schemaVersion: "MediaReplacementFlagsV1", episodeId: EPISODE, runId: fx.runId, findings: [{candidateId: "cand-bug", assetId: "asset-bug", reason: "persistent broadcaster bug over the subject"}]}));
};
const P10_MESSAGE = "P10 media enhancement: replacement required for asset-bug (persistent broadcaster bug over the subject)";

test("P06 coverage feedback reopens P03 through the archive; input-keyed checkpoints stay for reuse; the same state is not re-planned twice", () => {
  const fx = fixture();
  assert.ok(weakFeedback(fx), "fixture feedback was written");
  const first = attemptCoverageReopen({root: fx.root, episode: EPISODE, failedStage: "P06", errorCode: "COVERAGE_BLOCK", errorMessage: "P06 coverage below threshold"});
  assert.equal(first.reopened, true, first.reason);
  assert.equal(first.record.cause, REOPEN_CAUSES.P06_COVERAGE);
  assert.equal(first.record.firstStage, "P03");
  assert.deepEqual(first.record.reopenedStages, ["P03", "P06", "P08"]);
  assert.deepEqual(first.record.replanOpportunityIds, ["o2"]);
  for (const stageId of ["P03", "P06", "P08"]) {
    assert.ok(!fx.exists(`${fx.base}/receipts/${stageId}.json`), `${stageId} receipt moved aside`);
    assert.ok(fx.exists(`${fx.base}/runs/${fx.runId}/reopen_archive/1/files/${fx.base}/receipts/${stageId}.json`), `${stageId} receipt archived, not deleted`);
  }
  assert.ok(fx.exists(`${fx.base}/receipts/P02.json`), "stages before the reopen are untouched");
  assert.ok(fx.exists(fx.checkpoint), "checkpoints are keyed by their inputs and stay for reuse");
  const store = {workUnits: openStageRetryStore({root:fx.root}).listWorkUnits({prefix:`${fx.runId}:`})};
  assert.deepEqual(Object.keys(store.workUnits), [`${fx.runId}:P02:unit-b`], "only the reopened stages' run work units are archived");
  assert.equal(readReopenLedger({root: fx.root, episode: EPISODE, runId: fx.runId}).length, 1);
  // P03 re-runs (its receipt is back) and P06 blocks again on the very same coverage state: no second reopen
  fs.copyFileSync(path.join(fx.root, `${fx.base}/runs/${fx.runId}/reopen_archive/1/files/${fx.base}/receipts/P03.json`), path.join(fx.root, `${fx.base}/receipts/P03.json`));
  fs.mkdirSync(path.join(fx.root, `${fx.base}/runs/${fx.runId}/P03`), {recursive: true});
  fs.copyFileSync(path.join(fx.root, `${fx.base}/runs/${fx.runId}/reopen_archive/1/files/${fx.base}/runs/${fx.runId}/P03/opportunities.json`), path.join(fx.root, `${fx.base}/runs/${fx.runId}/P03/opportunities.json`));
  assert.match(decideCoverageReopen({root: fx.root, episode: EPISODE, runId: fx.runId, failedStage: "P06", errorCode: "COVERAGE_BLOCK"}).reason, /already re-planned/);
  // a changed plan that is still weak is a new attempt (until the cap)
  weakFeedback(fx, "plan-2");
  assert.equal(decideCoverageReopen({root: fx.root, episode: EPISODE, runId: fx.runId, failedStage: "P06", errorCode: "COVERAGE_BLOCK"}).reopen, true);
});

test("P06 reopen is bounded by the feedback attempt cap and needs a request from this run", () => {
  const fx = fixture();
  weakFeedback(fx, "plan-1");
  const decide = () => decideCoverageReopen({root: fx.root, episode: EPISODE, runId: fx.runId, failedStage: "P06", errorCode: "COVERAGE_BLOCK"});
  assert.equal(decide().reopen, true);
  const ledger = reopenLedgerPath({root: fx.root, episode: EPISODE, runId: fx.runId});
  fs.mkdirSync(path.dirname(ledger), {recursive: true});
  const rows = [1, 2].map(seq => JSON.stringify({schemaVersion: "PStageReopenV1", seq, cause: REOPEN_CAUSES.P06_COVERAGE, firstStage: "P03", feedbackSignature: hex(`old-${seq}`)}));
  fs.writeFileSync(ledger, `${rows.join("\n")}\n`);
  assert.match(decide().reason, /re-plan budget/);
  const other = fixture();
  weakFeedback(other);
  assert.match(decideCoverageReopen({root: other.root, episode: EPISODE, runId: `run-v1-${hex("later-run")}`, failedStage: "P06", errorCode: "COVERAGE_BLOCK"}).reason, /no replan request is newer/);
});

test("P10 un-removable overlay reopens P08 with the flagged media, bounded; the flags stay excluded after the reopen", () => {
  const fx = fixture();
  const calls = [], reopen = args => { calls.push(args); return {seq: calls.length, ...args}; };
  assert.match(attemptCoverageReopen({root: fx.root, episode: EPISODE, failedStage: "P10", errorCode: "COVERAGE_BLOCK", errorMessage: P10_MESSAGE, reopen}).reason, /no replacement flags/);
  writeFlags(fx);
  const done = attemptCoverageReopen({root: fx.root, episode: EPISODE, failedStage: "P10", errorCode: "COVERAGE_BLOCK", errorMessage: P10_MESSAGE, reopen});
  assert.equal(done.reopened, true);
  assert.deepEqual([calls[0].firstStage, calls[0].cause, calls[0].details.flaggedCandidateIds, calls[0].details.attempt], ["P08", REOPEN_CAUSES.P10_OVERLAY, ["cand-bug"], 1]);
  const real = reopenPStages({root: fx.root, episode: EPISODE, firstStage: "P08", cause: REOPEN_CAUSES.P10_OVERLAY, details: calls[0].details});
  assert.deepEqual(real.reopenedStages, ["P08"]);
  assert.deepEqual([...flaggedCandidateIds({root: fx.root, episode: EPISODE, runId: fx.runId})], ["cand-bug"]);
  const ledger = reopenLedgerPath({root: fx.root, episode: EPISODE, runId: fx.runId});
  for (let seq = 2; seq <= MAX_P10_OVERLAY_REOPENS; seq += 1) fs.appendFileSync(ledger, `${JSON.stringify({schemaVersion: "PStageReopenV1", seq, cause: REOPEN_CAUSES.P10_OVERLAY, firstStage: "P08", flaggedCandidateIds: ["cand-bug"]})}\n`);
  assert.match(decideCoverageReopen({root: fx.root, episode: EPISODE, runId: fx.runId, failedStage: "P10", errorCode: "COVERAGE_BLOCK", errorMessage: P10_MESSAGE}).reason, /replacement budget/);
});

test("every other block stands: other codes, other stages, other P10 messages, unreadable evidence", () => {
  const fx = fixture();
  writeFlags(fx);
  const decide = args => decideCoverageReopen({root: fx.root, episode: EPISODE, runId: fx.runId, ...args});
  assert.equal(decide({failedStage: "P10", errorCode: "QA_BLOCK", errorMessage: P10_MESSAGE}).reopen, false);
  assert.equal(decide({failedStage: "P10", errorCode: "COVERAGE_BLOCK", errorMessage: "P10 visual sequence has a gap"}).reopen, false);
  assert.equal(decide({failedStage: "P07", errorCode: "COVERAGE_BLOCK"}).reopen, false);
  fs.writeFileSync(replacementFlagsPath({root: fx.root, episode: EPISODE, runId: fx.runId}), "{not json");
  const broken = attemptCoverageReopen({root: fx.root, episode: EPISODE, failedStage: "P10", errorCode: "COVERAGE_BLOCK", errorMessage: P10_MESSAGE, reopen: () => assert.fail("must not reopen")});
  assert.equal(broken.reopened, false);
  assert.match(broken.reason, /automatic reopen unavailable/);
  fs.rmSync(path.join(fx.root, `${fx.base}/current.json`));
  assert.equal(attemptCoverageReopen({root: fx.root, episode: EPISODE, failedStage: "P06", errorCode: "COVERAGE_BLOCK", reopen: () => assert.fail("must not reopen")}).reopened, false);
});

test("the supervisor routes only a valid, non-deferred COVERAGE_BLOCK through the reopen and keeps the job claimed", () => {
  const source = fs.readFileSync(new URL("./lib/autopilot_supervisor.mjs", import.meta.url), "utf8");
  assert.match(source, /if\(!deferred&&validResult&&code==="COVERAGE_BLOCK"\)\{\s*const reopened=this\.coverageReopen\(/);
  assert.match(source, /if\(reopened\.reopened\)\{[\s\S]{0,400}status:"claimed",failure:null/);
  assert.match(source, /coverageReopen = attemptCoverageReopen/);
  const p08 = fs.readFileSync(new URL("./p08_gap_resolution.mjs", import.meta.url), "utf8");
  assert.match(p08, /flaggedCandidateIds\(\{root:context\.root,episode:context\.episode,runId:context\.runId\}\)/, "P08 replaces media P10 flagged");
});
