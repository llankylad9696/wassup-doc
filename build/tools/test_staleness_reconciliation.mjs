import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {AutopilotSupervisor, classifyStaleStage, loadStalenessReconciliation, staleProviderAuthorization} from "./lib/autopilot_supervisor.mjs";
import {hashPath, readStageJournal} from "./lib/stage_journal.mjs";
import {standingProviderRefreshAuthority, STANDING_USER_AUTHORIZATIONS_FILE} from "./lib/build_delegation.mjs";
import {computeBatchHash} from "./lib/batch_hash.mjs";
import {resolveRecovery} from "./lib/recovery_resolver.mjs";

const repo = process.cwd();
const EPISODE = ["EP", "777"].join("");
const config = fs.readFileSync(path.join(repo, "build/config/staleness_reconciliation.json"));
const write = (root, relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, Buffer.isBuffer(value) || typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
};
const REAL_POLICY = JSON.parse(fs.readFileSync(path.resolve("production/SUPERVISOR_POLICY.json"), "utf8"));
const REAL_ROUTING = JSON.parse(fs.readFileSync(path.resolve("build/config/llm_routing.json"), "utf8"));
const rootFixture = (id, stages) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `staleness-${id}-`));
  write(root, "build/config/staleness_reconciliation.json", config);
  write(root, "build/config/failure_policy.json", fs.readFileSync(path.resolve("build/config/failure_policy.json")));
  write(root, "build/schemas/failure_policy.schema.json", fs.readFileSync(path.resolve("build/schemas/failure_policy.schema.json")));
  write(root, "production/SUPERVISOR_POLICY.json", {schemaVersion: 1, productionMode: "codex-only", intakeRoot: "production/inbox", activeRoot: "production/jobs", completedRoot: "production/completed", retryLimit: 3, noProgressLimit: 2, leaseTimeoutSeconds: 30, creativeAuthor: REAL_POLICY.creativeAuthor});
  // The supervisor validates the creative-author route (W62) against its schema and routing table.
  write(root, "build/schemas/creative_author_policy.schema.json", fs.readFileSync(path.resolve("build/schemas/creative_author_policy.schema.json")));
  write(root, "build/config/llm_routing.json", {creativeAuthorRouteAllowlist: REAL_ROUTING.creativeAuthorRouteAllowlist, tasks: REAL_ROUTING.tasks});
  write(root, "production/EXECUTION_MAP.json", {stages});
  write(root, `production/inbox/${id}/job.json`, {jobId: id, episode: EPISODE, inputs: {audio: "n.mp3", script: "s.md"}});
  write(root, `production/inbox/${id}/n.mp3`, "audio");
  write(root, `production/inbox/${id}/s.md`, "x".repeat(600));
  return root;
};
const stage = (id, reason, evidence, extra = {}) => ({id, name: id, state: "COMPLETED_STALE", reason, evidence, ...extra});
const standing = JSON.parse(fs.readFileSync(path.join(repo, STANDING_USER_AUTHORIZATIONS_FILE), "utf8"));

// Standing authorization is hash-bound and restricted to existing routes and budgets.
{
  const s14 = stage("S14", "missing outcome", [], {staleCause: "review-artifact-materialization"});
  const s08 = stage("S08", "S08 provider preflight is stale: ttl", ["build/media_preflight_pass.json"], {staleCause: "provider-preflight-refresh"});
  const root = rootFixture("standing-grant", [s14]);
  const job = {episode: EPISODE};
  const authorized = (candidate = s14) => staleProviderAuthorization(job, candidate, {root});
  try {
    assert.equal(authorized(), false, "no implicit authorization from the host checkout");
    write(root, STANDING_USER_AUTHORIZATIONS_FILE, standing);
    assert.equal(authorized(), true, "standing authorization covers bounded media re-materialization");
    assert.equal(authorized(s08), true, "standing authorization covers bounded S08 TTL refresh");
    assert.equal(authorized(stage("S12", "source refresh", [], {staleCause: "candidate-source-refresh"})), true);
    assert.equal(authorized({...s14, staleCause: "unknown-cause"}), false);
    assert.equal(standingProviderRefreshAuthority(root, {stage: "S17", cause: "generation"}), null, "no generation grant");
    for (const override of [{enabled: false}, {userStatement: "changed statement"}, {userStatementSha256: "0".repeat(64)},
      {additionalBudgetUsd: 1}, {existingBudgetsOnly: false}, {fingerprintRepeatGuardRequired: false}, {allowedStageCauses: {S14: "review-artifact-materialization"}}]) {
      const invalid = structuredClone(standing);
      Object.assign(invalid.boundedProviderRefresh[0], override);
      write(root, STANDING_USER_AUTHORIZATIONS_FILE, invalid);
      assert.equal(authorized(), false, JSON.stringify(override));
    }
    write(root, STANDING_USER_AUTHORIZATIONS_FILE, "{malformed");
    assert.equal(authorized(), false);
    write(root, STANDING_USER_AUTHORIZATIONS_FILE, standing);
    const s15 = stage("S15", "review stale", [], {staleCause: "independent-review"});
    write(root, "build/config/llm_routing.json", REAL_ROUTING);
    assert.equal(authorized(s15), true, "configured review routes use their existing episode ceiling");
    write(root, "build/analytics/llm_spend.json", {entries: [{episode: EPISODE, priced: true, costUsd: REAL_ROUTING.ceilings.perEpisodeUsd}]});
    assert.equal(authorized(s15), false, "standing authorization cannot replenish exhausted spend");
    assert.equal(authorized(), true, "free media materialization needs no new review budget");
    write(root, "build/analytics/llm_spend.json", {entries: []});
    write(root, "build/config/llm_routing.json", {...REAL_ROUTING, ceilings: {perEpisodeUsd: 0}});
    assert.equal(authorized(s15), false, "an unlimited or absent ceiling is not a bounded existing budget");
    write(root, "build/config/llm_routing.json", {...REAL_ROUTING, tasks: {}});
    assert.equal(authorized(s15), false, "missing review routes fail closed");
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
}

// Adopted engine/config changes reopen the parked input-config failure through the canonical
// leased path. Recovery validates existing evidence first and materializes only if still stale.
for (const artifactsCurrent of [false, true]) {
  const id = `s14-adoption-${artifactsCurrent}`;
  const artifact = "assets/history/_review/strips/fixture.jpg";
  const s14 = {id: "S14", name: "history-review-artifacts", script: "history:strips", evidence: [artifact], recoveryValidator: "candidate-review-artifacts-current-v1"};
  const s15 = {id: "S15", name: "media-review", requires: ["S14"], evidence: []};
  const root = rootFixture(id, [s14, s15]);
  try {
    write(root, "build/media_plan.json", {episode: EPISODE});
    write(root, artifact, "fixture pixels");
    const sheet = {schemaVersion: 2, episode: EPISODE, plan: "build/media_plan.json", planSha256: hashPath(path.join(root, "build/media_plan.json")),
      items: {beat: {mediaType: "image", candidates: [{id: "fixture:one", provider: "archive", mediaType: "image"}]}}};
    sheet.batchHash = computeBatchHash(sheet);
    const publishOutcome = () => {
      Object.assign(sheet.items.beat.candidates[0], {localPreview: artifact, reviewEvidence: {
        batchHash: sheet.batchHash, candidateId: "fixture:one", artifactSha256: hashPath(path.join(root, artifact)),
      }});
      write(root, "assets/history/_review/candidates.json", sheet);
    };
    write(root, "assets/history/_review/candidates.json", sheet);
    write(root, "assets/history/_review/shortlist.json", {episode: EPISODE, producedBy: "author_media_shortlist.mjs", batchHash: sheet.batchHash, items: {beat: ["fixture:one"]}});
    write(root, "build/stage_journal.json", {schemaVersion: 1, active: {}, history: [{stage: s14.name, episode: EPISODE, event: "completed", updatedAt: "2026-09-28T23:13:12.000Z", evidence: [{path: artifact, exists: true, sha256: hashPath(path.join(root, artifact))}]}]});
    const calls = [];
    const supervisor = new AutopilotSupervisor({root, executor: {
      startup: () => ({ok: true}),
      resolve: ({map}) => {
        const recovery = resolveRecovery({root, episode: EPISODE, map, journal: readStageJournal(root)});
        const row = recovery.stages.find(row => row.state !== "COMPLETED_VALID");
        return row ? {...map.stages.find(stage => stage.id === row.id), ...row} : null;
      },
      runPackage: ({script}) => { calls.push(script); if (script === "history:strips") publishOutcome(); return {ok: true}; },
    }, reasoningAdapter: {run: () => { throw new Error("reconciliation must use the declared stage packages"); }}});
    assert.equal(supervisor.run().classification, "stale-reconciliation-provider-budget");
    assert.equal(calls.length, 0);
    const jobFile = path.join(root, `production/jobs/${id}/job.json`);
    const parked = JSON.parse(fs.readFileSync(jobFile, "utf8"));
    assert.equal(parked.state.status, "failed-nonretryable");
    assert(parked.state.failure.inputFingerprint.sha256, "parked failure has a real fingerprint");
    if (artifactsCurrent) publishOutcome();
    // A release sync carries this protected config; it changes the real stage input fingerprint.
    write(root, STANDING_USER_AUTHORIZATIONS_FILE, standing);
    const resumed = supervisor.run({stopBefore: "S15"});
    if (!artifactsCurrent) {
      assert.equal(resumed.status, "progressed", JSON.stringify(resumed));
      assert.deepEqual(calls, ["media:preflight:s14-refresh", "history:strips"]);
      assert.equal(supervisor.run({stopBefore: "S15"}).stage, "S15");
    } else {
      assert.equal(resumed.stage, "S15", JSON.stringify(resumed));
      assert.deepEqual(calls, [], "valid completed artifacts bypass S14 entirely");
    }
    const reopened = JSON.parse(fs.readFileSync(jobFile, "utf8"));
    assert.equal(reopened.state.failure, null);
    assert.equal(reopened.state.inputChangeRetryHistory.length, 1, "adoption reopens once through canonical persistence");
    assert(reopened.state.inputChangeRetryHistory[0].changedPaths.includes(`@engine/${STANDING_USER_AUTHORIZATIONS_FILE}`));
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
}

// A standing grant never bypasses W156's durable attempt marker, even if the producer crashes.
{
  const s14 = stage("S14", "missing outcome", ["assets/history/_review/strips"], {staleCause: "review-artifact-materialization"});
  const root = rootFixture("standing-repeat", [s14]);
  try {
    write(root, STANDING_USER_AUTHORIZATIONS_FILE, standing);
    let calls = 0;
    const supervisor = new AutopilotSupervisor({root, executor: {startup: () => ({ok: true}), resolve: () => s14, runPackage: () => { calls++; return {ok: true}; }}});
    assert.equal(supervisor.run().status, "progressed");
    assert.equal(supervisor.run().classification, "stale-reconciliation-repeat");
    assert.equal(calls, 2, "only one preflight/materialization pass for unchanged evidence");
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
}

// A policy-bound S02 drift is deterministic: its producer is rerun, the changed evidence is
// hash-recorded, and the supervisor moves to the next boundary without invoking reasoning.
{
  const s02 = stage("S02", "journal binding is stale: production/SUPERVISOR_POLICY.json", ["build/production_mode.json", "production/SUPERVISOR_POLICY.json"]);
  const s03 = stage("S03", "preflight hash changed", ["build/production_mode.json", "build/preflight_result.json", "build/preflight_pass.json"]);
  const s04 = {id: "S04", name: "S04", state: "NOT_STARTED", reason: "not started"};
  const root = rootFixture("s02-policy", [s02, s03, s04]);
  write(root, "build/production_mode.json", {episode: EPISODE, mode: "codex-only"});
  let position = 0;
  const calls = [];
  const supervisor = new AutopilotSupervisor({root, executor: {
    startup: () => ({ok: true}),
    resolve: () => position === 0 ? s02 : position === 1 ? s03 : s04,
    runPackage: ({script, args}) => { calls.push({script, args}); if (script === "mode") write(root, "build/production_mode.json", {episode: EPISODE, mode: "codex-only", reconciled: true}); else write(root, "build/preflight_result.json", {episode: EPISODE, status: "PASS", reconciled: true}); position += 1; return {ok: true}; },
  }, reasoningAdapter: {run: () => { throw new Error("deterministic stale reconciliation must not invoke reasoning"); }}});
  const result = supervisor.run();
  assert.equal(result.status, "progressed");
  assert.deepEqual(calls, [{script: "mode", args: ["codex-only", "--episode", EPISODE]}]);
  assert.equal(supervisor.run().status, "progressed");
  assert.deepEqual(calls.map(call => call.script), ["mode", "preflight"]);
  const events = readStageJournal(root).history.filter(event => event.event === "auto-reconciled");
  assert.deepEqual(events.map(event => event.reconciledStage), ["S02", "S03"]);
  assert.equal(events[0].cause, "production-mode-binding");
  assert.equal(events[1].cause, "preflight-binding");
  assert.notEqual(events[0].beforeHashes["build/production_mode.json"], events[0].afterHashes["build/production_mode.json"]);
  fs.rmSync(root, {recursive: true, force: true});
}

// S12/S13 deterministic enrichment/shortlist drift is a two-boundary chain. Each stage gets one
// exact producer pass, and both journal events remain separate and hash-bound.
{
  const s12 = stage("S12", "journal binding is stale: assets/history/_review/candidates.json", ["assets/history/_review/candidates.json"], {staleCause: "candidate-enrichment-binding"});
  const s13 = stage("S13", "journal binding is stale: assets/history/_review/shortlist.json", ["assets/history/_review/shortlist.json"], {staleCause: "shortlist-deterministic"});
  const root = rootFixture("s12-s13", [s12, s13]);
  write(root, "assets/history/_review/candidates.json", "old candidates");
  let position = 0;
  const calls = [];
  const executor = {
    startup: () => ({ok: true}),
    resolve: () => position === 0 ? s12 : s13,
    runPackage: ({script}) => { calls.push(script); write(root, script === "media:shortlist" && position === 0 ? "assets/history/_review/candidates.json" : "assets/history/_review/shortlist.json", `${script}-${calls.length}`); position += 1; return {ok: true}; },
  };
  const supervisor = new AutopilotSupervisor({root, executor, reasoningAdapter: {run: () => ({ok: true})}});
  assert.equal(supervisor.run().status, "progressed");
  assert.equal(supervisor.run().status, "progressed");
  assert.deepEqual(calls, ["media:shortlist", "media:shortlist"]);
  const events = readStageJournal(root).history.filter(event => event.event === "auto-reconciled");
  assert.deepEqual(events.map(event => event.reconciledStage), ["S12", "S13"]);
  fs.rmSync(root, {recursive: true, force: true});
}

// Provider-bound S12 drift is never silently treated as deterministic. Without a pre-existing
// budget/authorization it stops before the provider preflight or source producer is called.
{
  const s12 = stage("S12", "journal binding is stale: assets/history/_review/candidates.json", ["assets/history/_review/candidates.json"], {staleCause: "candidate-source-refresh"});
  const root = rootFixture("s12-provider", [s12]);
  let calls = 0;
  const supervisor = new AutopilotSupervisor({root, executor: {startup: () => ({ok: true}), resolve: () => s12, runPackage: () => { calls++; return {ok: true}; }}, reasoningAdapter: {run: () => ({ok: true})}});
  const result = supervisor.run();
  assert.equal(result.status, "failed-nonretryable", "input-config stale stops wait for a changed stage fingerprint");
  assert.equal(result.classification, "stale-reconciliation-provider-budget");
  assert.equal(calls, 0);
  const stoppedJob = JSON.parse(fs.readFileSync(path.join(root, "production/jobs/s12-provider/job.json"), "utf8"));
  assert.equal(stoppedJob.state.failureDisposition.class, "input-config");
  assert.equal(readStageJournal(root).history.some(event => event.event === "auto-reconciled"), false);
  fs.rmSync(root, {recursive: true, force: true});
}

// The same stage/cause cannot reopen a loop after its one permitted deterministic pass.
{
  const s13 = stage("S13", "shortlist is stale", ["assets/history/_review/shortlist.json"], {staleCause: "shortlist-deterministic"});
  const root = rootFixture("repeat", [s13]);
  write(root, "assets/history/_review/shortlist.json", "old shortlist");
  let calls = 0;
  const supervisor = new AutopilotSupervisor({root, executor: {startup: () => ({ok: true}), resolve: () => s13, runPackage: () => { calls++; return {ok: true}; }}, reasoningAdapter: {run: () => ({ok: true})}});
  assert.equal(supervisor.run().status, "progressed");
  const second = supervisor.run();
  assert.equal(second.status, "failed-nonretryable");
  assert.equal(second.classification, "stale-reconciliation-repeat");
  assert.equal(calls, 1);
  fs.rmSync(root, {recursive: true, force: true});
}

// The table itself is inspectable and unknown stages remain class-c/human by default.
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "staleness-config-"));
  write(root, "build/config/staleness_reconciliation.json", config);
  const loaded = loadStalenessReconciliation(root);
  assert.equal(classifyStaleStage(stage("S05", "artifact hash drift", []), loaded).class, "c");
  assert.equal(classifyStaleStage(stage("S03", "preflight hash drift", []), loaded).rebuildSafe, true);
  assert.equal(classifyStaleStage(stage("S12", "stale journal binding", [], {staleCause: "candidate-enrichment-binding"}), loaded).class, "a", "structured S12 enrichment cause is deterministic despite generic stale wording");
  assert.equal(classifyStaleStage(stage("S12", "candidate enrichment is stale", []), loaded).class, "c", "S12 reason keywords alone never authorize paid source refresh");
  assert.equal(classifyStaleStage(stage("S12", "candidate enrichment is stale", [], {staleCause: "candidate-source-refresh"}), loaded).class, "b", "real S12 source drift uses the explicit provider-bound cause");
  assert.equal(classifyStaleStage(stage("S13", "stale provider batch", [], {staleCause: "shortlist-deterministic"}), loaded).class, "a", "S13 cause code selects deterministic shortlist repair");
  assert.equal(classifyStaleStage(stage("S14", "stale candidate file", [], {staleCause: "review-artifact-materialization"}), loaded).class, "b", "S14 cause code retains materialization cost semantics");
  assert.equal(classifyStaleStage(stage("S15", "stale candidate file", [], {staleCause: "independent-review"}), loaded).class, "b", "S15 cause code retains independent review semantics");
  assert.equal(classifyStaleStage(stage("S14", "required canonical stage S13 is not valid", [], {staleCause: "upstream-prerequisite-invalid"}), loaded).class, "upstream-pending", "an invalid predecessor waits for upstream reconciliation without human input");
  fs.rmSync(root, {recursive: true, force: true});
}

console.log("test_staleness_reconciliation: PASS");
{
  // S08 provider preflight TTL/binding staleness is a bounded class-b refresh under its standing grant (Video 1 stalled as
  // unclassified-stale human-input on 2026-09-28).
  const config = loadStalenessReconciliation(process.cwd());
  const cause = classifyStaleStage({id: "S08", state: "COMPLETED_STALE", reason: "journal binding is stale: build\media_preflight_pass.json; S08 provider preflight is stale: ttl"}, config);
  assert.equal(cause.causeCode, "provider-preflight-refresh");
  assert.equal(cause.class, "b");
  assert.equal(cause.rebuildSafe, true);
  assert.equal(staleProviderAuthorization({episode: EPISODE}, {id: "S08"}, {root: repo, cause: "provider-preflight-refresh"}), true);
  console.log("test_staleness_reconciliation: PASS (S08 preflight refresh is bounded class b under standing authorization)");
}
{
  const config = loadStalenessReconciliation(process.cwd());
  const steps = config.stages.S08.causes.find(cause => cause.id === "provider-preflight-refresh").steps;
  assert.deepEqual(steps.map(step => step.kind), ["provider-health-probe"], "S08 refresh is a zero-cost health probe step");
  const supervisorSource = fs.readFileSync(path.join(process.cwd(), "build/tools/lib/autopilot_supervisor.mjs"), "utf8");
  const kinds = supervisorSource.match(/DETERMINISTIC_STALENESS_KINDS = new Set\(\[([\s\S]*?)\]\)/)[1];
  assert.match(kinds, /"provider-health-probe"/);
  assert.doesNotMatch(kinds, /"remote-producer"|"provider-preflight"/, "paid/remote producers never become class-a steps");
  console.log("test_staleness_reconciliation: PASS (class a allows only deterministic steps and zero-cost health probes)");
}

{
  // A newly adopted engine release permits one more bounded attempt for the same stale evidence (Video 1 S14 was stuck
  // behind the repeat guard after the media-sweep defect re-deleted identical artifacts, 2026-09-29).
  const supervisorSource = fs.readFileSync(new URL("./lib/autopilot_supervisor.mjs", import.meta.url), "utf8");
  const fingerprintFn = supervisorSource.slice(supervisorSource.indexOf("export function staleReconciliationFingerprint"), supervisorSource.indexOf("const hasRemainingBudget"));
  if (!/engineTreeHash: \(\(\) => \{ try \{ return adoptedEngineRelease\(root\)\?\.engineTreeHash/.test(fingerprintFn)) throw new Error("stale reconciliation fingerprint must bind the adopted engine tree hash");
}
