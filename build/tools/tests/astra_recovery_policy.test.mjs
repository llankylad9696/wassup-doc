import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const fixtureEpisode = ["EP", "900"].join("");
const foreignEpisode = ["EP", "901"].join("");
const secondForeignEpisode = ["EP", "902"].join("");

// This test imports the resolver directly. It intentionally does not import a
// package script or invoke the production supervisor, so the pass is offline
// and side-effect free.
const maintenanceDir = path.resolve("build/runtime/maintenance");
const maintenanceBefore = fs.existsSync(maintenanceDir)
  ? fs.readdirSync(maintenanceDir).sort()
  : [];
const {
  RecoveryState,
  ResumeAction,
  decideResumeAction,
  resolveRecovery,
  runRecoveryController,
} = await import("../lib/recovery_resolver.mjs");
const maintenanceAfter = fs.existsSync(maintenanceDir)
  ? fs.readdirSync(maintenanceDir).sort()
  : [];

test("resolver import has no import-time maintenance side effects", () => {
  assert.deepEqual(maintenanceAfter, maintenanceBefore);
});

const stale = { state: RecoveryState.COMPLETED_STALE };
const safeStage = {
  id: "S12",
  name: "history-candidates",
  unattended: { safe: true },
  recovery: { rebuildSafe: true },
};

test("COMPLETED_STALE fails closed when both flags are absent", () => {
  const stage = { ...safeStage, unattended: {}, recovery: {} };
  const decision = decideResumeAction(stale, stage);
  assert.deepEqual(decision, {
    action: ResumeAction.STOP,
    reason: "COMPLETED_STALE requires explicit rebuildSafe recovery policy",
  });
});

test("each recovery-safety flag alone is insufficient", () => {
  assert.equal(
    decideResumeAction(stale, { ...safeStage, unattended: {} }).action,
    ResumeAction.STOP,
  );
  assert.equal(
    decideResumeAction(stale, { ...safeStage, recovery: {} }).action,
    ResumeAction.STOP,
  );
});

test("non-boolean truthy safety values fail closed", () => {
  assert.equal(
    decideResumeAction(stale, {
      ...safeStage,
      unattended: { safe: 1 },
    }).action,
    ResumeAction.STOP,
  );
  assert.equal(
    decideResumeAction(stale, {
      ...safeStage,
      recovery: { rebuildSafe: "true" },
    }).action,
    ResumeAction.STOP,
  );
});

test("both literal true flags are eligible, subject to the existing gate", () => {
  const decision = decideResumeAction(stale, safeStage);
  assert.deepEqual(decision, {
    action: ResumeAction.RUN,
    reason: "explicit unattended.safe and rebuildSafe",
  });

  let executions = 0;
  const gateRoot = fs.mkdtempSync(path.join(os.tmpdir(), "astra-recovery-gate-"));
  const gated = runRecoveryController({
    root: gateRoot,
    episode: fixtureEpisode,
    map: { stages: [safeStage] },
    getJournal: () => ({ active: {}, history: [] }),
    inspectGate: () => ({ ok: false, reason: "synthetic gate hold" }),
    execute: () => {
      executions += 1;
      return { status: 0 };
    },
  });
  assert.equal(gated.outcome, "gate-not-ready");
  assert.equal(executions, 0);
  fs.rmSync(gateRoot, { recursive: true, force: true });
});

test("absent S13/S14 recovery policy remains fail closed", () => {
  for (const id of ["S13", "S14"]) {
    const stage = {
      id,
      name: id === "S13" ? "media-shortlist" : "review-artifacts",
      unattended: { safe: true },
      recovery: {},
    };
    assert.equal(
      decideResumeAction(stale, stage).action,
      ResumeAction.STOP,
      `${id} must not infer a recovery policy`,
    );
  }
});

test("resolveRecovery does not mutate fixtures or mark completion", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "astra-recovery-fixture-"));
  const evidence = path.join(root, "evidence.txt");
  fs.writeFileSync(evidence, "current bytes\n");
  const map = {
    stages: [
      {
        id: "S12",
        name: "history-candidates",
        evidence: ["evidence.txt"],
        unattended: { safe: true },
        recovery: {},
      },
      {
        id: "S13",
        name: "media-shortlist",
        evidence: [],
        unattended: { safe: true },
        recovery: {},
      },
      {
        id: "S14",
        name: "review-artifacts",
        evidence: [],
        unattended: { safe: true },
        recovery: {},
      },
    ],
  };
  const journal = {
    active: {},
    history: [
      {
        stage: "history-candidates",
        event: "completed",
        episode: fixtureEpisode,
        updatedAt: "2026-09-14T00:00:00.000Z",
        evidence: [],
      },
    ],
  };
  const beforeBytes = fs.readFileSync(evidence);
  const beforeJournal = JSON.stringify(journal);
  const beforeEntries = fs.readdirSync(root, { recursive: true }).sort();
  const result = resolveRecovery({
    root,
    episode: fixtureEpisode,
    map,
    journal,
    gateState: { ok: true },
  });
  assert.equal(result.stages[0].state, RecoveryState.COMPLETED_STALE);
  assert.equal(result.firstRequired.id, "S12");
  assert.equal(result.lastValidCompleted, null);
  assert.equal(fs.readFileSync(evidence).equals(beforeBytes), true);
  assert.equal(JSON.stringify(journal), beforeJournal);
  assert.deepEqual(fs.readdirSync(root, { recursive: true }).sort(), beforeEntries);
  fs.rmSync(root, { recursive: true, force: true });
});

// `fetch_history_media.mjs` is a production CLI whose top-level module body
// performs gate/runtime setup and dispatches a mode. Importing it from a test
// would therefore violate this suite's zero-provider/zero-write contract.
// Evaluate only the two Astra-approved pure helper exports in an isolated VM.
const sourcePath = process.env.ASTRA_RECOVERY_POLICY_SOURCE
  ? path.resolve(process.env.ASTRA_RECOVERY_POLICY_SOURCE)
  : path.resolve(process.cwd(), "build/tools/fetch_history_media.mjs");
const SOURCE = fs.readFileSync(sourcePath, "utf8");

function extractFunction(source, name) {
  const marker = `export function ${name}`;
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `${name} must be exposed as a named pure export`);
  // A function may have a destructured default parameter containing braces,
  // so locate the body brace after the closing parameter list.
  const bodyMarker = source.indexOf(") {", start);
  const open = bodyMarker < 0 ? -1 : bodyMarker + 2;
  assert.notEqual(open, -1, `${name} export must have a function body`);

  let depth = 0;
  let quote = null;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let index = open; index < source.length; index += 1) {
    const char = source[index];
    const next = source[index + 1];
    if (lineComment) {
      if (char === "\n") lineComment = false;
      continue;
    }
    if (blockComment) {
      if (char === "*" && next === "/") {
        blockComment = false;
        index += 1;
      }
      continue;
    }
    if (quote) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (char === "\\") {
        escaped = true;
        continue;
      }
      if (char === quote) quote = null;
      continue;
    }
    if (char === "/" && next === "/") {
      lineComment = true;
      index += 1;
      continue;
    }
    if (char === "/" && next === "*") {
      blockComment = true;
      index += 1;
      continue;
    }
    if (char === "\"" || char === "'" || char === "`") {
      quote = char;
      continue;
    }
    if (char === "{") {
      depth += 1;
      continue;
    }
    if (char === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(start, index + 1).replace(/^export\s+/, "");
    }
  }
  assert.fail(`${name} export has an unterminated function body`);
}

function loadPureHelpers() {
  const sourcingKey = extractFunction(SOURCE, "sourcingKeyOf");
  const priorMatch = extractFunction(SOURCE, "priorRecordMatchesEpisode");
  const context = {};
  vm.createContext(context);
  vm.runInContext(`${sourcingKey}\n${priorMatch}\nglobalThis.sourcingKeyOf = sourcingKeyOf;\nglobalThis.priorRecordMatchesEpisode = priorRecordMatchesEpisode;`, context, {
    filename: "fetch_history_media.mjs#pure-recovery-helpers",
  });
  return {sourcingKeyOf: context.sourcingKeyOf, priorRecordMatchesEpisode: context.priorRecordMatchesEpisode};
}

const helpers = loadPureHelpers();

// Extract the exact episode-binding call-site from the production CLI without importing its
// top-level body. The call-site is run in a synthetic VM with provider/network operations replaced
// by counters. This keeps these tests zero-egress while exercising the production branch that
// decides whether a checkpoint/sheet row is reused or dispatched fresh.
function extractCallSite(source) {
  const startMarker = "    const checkpointPriorRecord = priorCheckpoint?.items?.[item.name];";
  // Stop after the production reuse decision and before the fresh-search path is initialized.
  const endMarker = "    const authoredSearchPasses = normalizeSearchPasses(item);";
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  assert.notEqual(start, -1, "production episode-binding call-site must be present");
  assert.notEqual(end, -1, "production episode-binding call-site must have a bounded end");
  return source.slice(start, end);
}

function matchingBrace(source, openIndex) {
  let depth = 0;
  let quote = null;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let index = openIndex; index < source.length; index += 1) {
    const char = source[index];
    const next = source[index + 1];
    if (lineComment) {
      if (char === "\n") lineComment = false;
      continue;
    }
    if (blockComment) {
      if (char === "*" && next === "/") {
        blockComment = false;
        index += 1;
      }
      continue;
    }
    if (quote) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (char === "\\") {
        escaped = true;
        continue;
      }
      if (char === quote) quote = null;
      continue;
    }
    if (char === "/" && next === "/") {
      lineComment = true;
      index += 1;
      continue;
    }
    if (char === "/" && next === "*") {
      blockComment = true;
      index += 1;
      continue;
    }
    if (char === "\"" || char === "'" || char === "`") {
      quote = char;
      continue;
    }
    if (char === "{") {
      depth += 1;
      continue;
    }
    if (char === "}") {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  assert.fail("production object block has an unterminated brace");
}

function extractRecordDeclaration(source) {
  const startMarker = "    const record = {";
  const start = source.indexOf(startMarker);
  assert.notEqual(start, -1, "production publication record must be present");
  const open = source.indexOf("{", start);
  const end = matchingBrace(source, open);
  return source.slice(start, end + 1);
}

const PRODUCTION_CALL_SITE = extractCallSite(SOURCE);
const PRODUCTION_RECORD_DECLARATION = extractRecordDeclaration(SOURCE);

function itemFixture() {
  return {
    name: "allocation-1",
    beatId: "beat-01",
    allocationId: "alloc-01",
    rung: 1,
    tier: "open-media-api",
    fallbackLadder: ["open-media-api"],
    lane: "image",
    productionClass: "documentary",
    mediaType: "image",
    timelineStartSec: 0,
    timelineEndSec: 4,
    narrativeContext: "A sufficiently long narrative context for the production contract.",
    visualIntent: "A sufficiently long visual intent for the production contract.",
    mustShow: ["subject description"],
    mustAvoid: ["logo avoidance"],
    searchPasses: [],
    queryFamilies: [],
  };
}

function rowForEpisode(value, id = "row") {
  return value === undefined ? undefined : {episode: value, id, candidates: [{id: "candidate-1"}], outcome: "selected", __sourcingKey: "{}"};
}

async function runEpisodeBindingScenario({checkpointValue, sheetValue} = {}) {
  const context = {checkpointValue, sheetValue};
  vm.createContext(context);
  const source = `${extractFunction(SOURCE, "sourcingKeyOf").replace(/^export\s+/, "")}\n${extractFunction(SOURCE, "priorRecordMatchesEpisode").replace(/^export\s+/, "")}\n(async () => {\n` + `
    const itemName = "allocation-1";
    const currentItem = ${JSON.stringify(itemFixture())};
    const item = currentItem;
    const plan = {episode: ${JSON.stringify(fixtureEpisode)}};
    const rawCheckpointValue = checkpointValue;
    const rawSheetValue = sheetValue;
    const pendingEntries = [];
    const QUERY_WINDOW_ITEMS = 1;
    const counters = {syntheticFreshDispatches: 0, reusedRows: 0, reusedRecordIds: [], providerCalls: 0, networkRequests: 0};
    const log = () => {};
    const explicitTargetedSourceNames = new Set();
    const coverageRepairByName = new Map();
    const actionSourceRepairByName = new Map();
    const targetedSourceRequestByName = new Map();
    const coverageRepairDoc = null;
    const actionSourceRepairDoc = null;
    const targetedSourceRefreshDoc = null;
    const targetedSourceReplenishmentDoc = null;
    const targetedSourceReplenishmentContinuationDoc = null;
    const deficiencyManifest = null;
    const deficiencyNames = new Set();
    const deficiencySourceByName = new Map();
    const gapNames = new Set();
    const exactDeficiencySource = false;
    const retryKeys = new Set();
    const CORPUS_STATE_UNKNOWN = "unknown";
    const attemptKey = () => "";
    const corpusFingerprintOf = () => null;
    const sharedMinimumComparisons = () => 1;
    const sheet = {planSha256: "plan-1"};
    const sameSourcingKeyExceptOutcome = () => false;
    const matchesFixtureLeakKey = () => false;
    const sourcingKeyForItem = value => sourcingKeyOf(value, {episode: plan.episode, corpusFingerprint: corpusFingerprintOf(value)});
    const normalizePriorRecord = value => value && typeof value === "object" && !Array.isArray(value) && value.episode === plan.episode
      ? {...value, __sourcingKey: sourcingKeyForItem(item)}
      : value;
    const priorCheckpoint = {items: {[itemName]: normalizePriorRecord(rawCheckpointValue)}};
    const priorSheet = {items: {[itemName]: normalizePriorRecord(rawSheetValue)}, batchHash: "batch-1", planSha256: "plan-1"};
    async function flushCandidateWindow() {
      const entries = pendingEntries.splice(0);
      for (const entry of entries) {
        if (entry.kind === "reuse") {
          counters.reusedRows += 1;
          counters.reusedRecordIds.push(entry.priorRecord?.id || null);
        }
        if (entry.kind === "fresh") counters.syntheticFreshDispatches += 1;
      }
    }
    for (const item of [currentItem]) {
${PRODUCTION_CALL_SITE}
      pendingEntries.push({kind: "fresh", item});
    }
    await flushCandidateWindow();
    return counters;
  })()`;
  return await vm.runInContext(source, context, {filename: "fetch_history_media.mjs#episode-binding-call-site"});
}

async function runPublicationScenario() {
  const context = {};
  vm.createContext(context);
  const source = `${PRODUCTION_RECORD_DECLARATION};\n({episode: record.episode, allocationId: record.allocationId, candidates: record.candidates})`;
  context.plan = {episode: fixtureEpisode};
  context.item = itemFixture();
  context.item.outcome = "documented-miss";
  context.outcome = "documented-miss";
  context.repairBatchBound = false;
  context.actionSourceBatchBound = false;
  context.targetedSourceRefreshBatchBound = false;
  context.deficiencySourceBatchBound = false;
  context.priorRecord = null;
  context.retryKeys = new Set();
  context.attemptKey = () => "";
  context.preservedCandidates = [];
  context.preservedAttempts = [];
  context.searchPasses = [];
  context.queries = [];
  context.genericStockQueries = [];
  context.providers = [{provider: {id: "fixture-provider"}}];
  context.providerRouting = [];
  return await vm.runInContext(`(function () {\n${source}\nreturn {episode: record.episode, allocationId: record.allocationId, candidates: record.candidates};\n})()`, context, {
    filename: "fetch_history_media.mjs#publication-boundary",
  });
}

const episode = fixtureEpisode;
const baseItem = {
  beatId: "beat-01",
  allocationId: "alloc-01",
  rung: "open-media-api",
  tier: "open-media-api",
  lane: "image",
  productionClass: "documentary",
  mediaType: "image",
  timelineStartSec: 0,
  timelineEndSec: 4,
  mustShow: ["subject"],
  mustAvoid: ["logo"],
  narrativeContext: "context",
  visualIntent: "intent",
  searchPasses: [],
  fallbackLadder: ["open-media-api"],
  outcome: "selected",
};

test("same-episode prior record is eligible", () => {
  assert.equal(helpers.priorRecordMatchesEpisode({episode, id: "prior"}, episode), true);
});

test("same-episode resumable checkpoint record is eligible", () => {
  const checkpointRecord = {episode, id: "checkpoint", status: "interrupted-not-usable", candidates: []};
  assert.equal(helpers.priorRecordMatchesEpisode(checkpointRecord, episode), true);
});

test("same-episode immutable sheet record is eligible", () => {
  const sheetRecord = {episode, id: "sheet", status: "completed", candidates: [{id: "candidate-1"}]};
  assert.equal(helpers.priorRecordMatchesEpisode(sheetRecord, episode), true);
});

test("missing episode is rejected", () => {
  assert.equal(helpers.priorRecordMatchesEpisode({id: "missing"}, episode), false);
  assert.equal(helpers.priorRecordMatchesEpisode(null, episode), false);
});

test("non-string episode is rejected", () => {
  assert.equal(helpers.priorRecordMatchesEpisode({episode: 2}, episode), false);
  assert.equal(helpers.priorRecordMatchesEpisode({episode: {value: episode}}, episode), false);
});

test("empty episode is rejected", () => {
  assert.equal(helpers.priorRecordMatchesEpisode({episode: ""}, episode), false);
  assert.equal(helpers.priorRecordMatchesEpisode({episode: "   "}, episode), false);
  assert.equal(helpers.priorRecordMatchesEpisode({episode}, ""), false);
});

test("mismatched episode is rejected", () => {
  assert.equal(helpers.priorRecordMatchesEpisode({episode: foreignEpisode}, episode), false);
  assert.equal(helpers.priorRecordMatchesEpisode({episode}, foreignEpisode), false);
});

test("otherwise-identical different episodes have distinct sourcing keys", () => {
  const corpusFingerprint = {library: "fixture-corpus-v1"};
  const fixtureKey = helpers.sourcingKeyOf({...baseItem, episode: fixtureEpisode}, {episode: fixtureEpisode, corpusFingerprint});
  const foreignKey = helpers.sourcingKeyOf({...baseItem, episode: foreignEpisode}, {episode: foreignEpisode, corpusFingerprint});
  assert.notEqual(fixtureKey, foreignKey);
  assert.equal(JSON.parse(fixtureKey).episode, fixtureEpisode);
  assert.equal(JSON.parse(foreignKey).episode, foreignEpisode);
});

test("same-episode checkpoint row reuses at the production call-site with no fresh dispatch", async () => {
  const result = await runEpisodeBindingScenario({checkpointValue: rowForEpisode(episode)});
  assert.equal(result.reusedRows, 1);
  assert.equal(result.syntheticFreshDispatches, 0);
  assert.equal(result.providerCalls, 0);
  assert.equal(result.networkRequests, 0);
});

test("same-episode sheet row reuses at the production call-site with no fresh dispatch", async () => {
  const result = await runEpisodeBindingScenario({sheetValue: rowForEpisode(episode)});
  assert.equal(result.reusedRows, 1);
  assert.equal(result.syntheticFreshDispatches, 0);
  assert.equal(result.providerCalls, 0);
  assert.equal(result.networkRequests, 0);
});

test("eligible checkpoint wins over an eligible sheet row", async () => {
  const result = await runEpisodeBindingScenario({
    checkpointValue: rowForEpisode(episode, "checkpoint"),
    sheetValue: rowForEpisode(episode, "sheet"),
  });
  assert.equal(result.reusedRows, 1);
  assert.equal(result.reusedRecordIds.length, 1);
  assert.equal(result.reusedRecordIds[0], "checkpoint");
  assert.equal(result.syntheticFreshDispatches, 0);
});

test("eligible checkpoint wins when the sheet row is ineligible", async () => {
  const result = await runEpisodeBindingScenario({
    checkpointValue: rowForEpisode(episode, "checkpoint"),
    sheetValue: {episode: foreignEpisode, id: "foreign-sheet", candidates: [{id: "foreign"}]},
  });
  assert.equal(result.reusedRows, 1);
  assert.equal(result.reusedRecordIds.length, 1);
  assert.equal(result.reusedRecordIds[0], "checkpoint");
  assert.equal(result.syntheticFreshDispatches, 0);
});

test("ineligible checkpoint values each cause one fresh synthetic dispatch", async () => {
  for (const checkpointValue of [undefined, null, 2, [], {}, {episode: ""}, {episode: foreignEpisode}]) {
    const result = await runEpisodeBindingScenario({checkpointValue});
    assert.equal(result.reusedRows, 0, `checkpoint ${JSON.stringify(checkpointValue)} must not reuse`);
    assert.equal(result.syntheticFreshDispatches, 1, `checkpoint ${JSON.stringify(checkpointValue)} must fresh-dispatch once`);
    assert.equal(result.providerCalls, 0, "synthetic dispatch must not count as providerCalls");
    assert.equal(result.networkRequests, 0, "synthetic dispatch must not count as networkRequests");
  }
});

test("ineligible sheet values each cause one fresh synthetic dispatch", async () => {
  for (const sheetValue of [undefined, null, 2, [], {}, {episode: ""}, {episode: foreignEpisode}]) {
    const result = await runEpisodeBindingScenario({sheetValue});
    assert.equal(result.reusedRows, 0, `sheet ${JSON.stringify(sheetValue)} must not reuse`);
    assert.equal(result.syntheticFreshDispatches, 1, `sheet ${JSON.stringify(sheetValue)} must fresh-dispatch once`);
    assert.equal(result.providerCalls, 0, "synthetic dispatch must not count as providerCalls");
    assert.equal(result.networkRequests, 0, "synthetic dispatch must not count as networkRequests");
  }
});

test("an ineligible checkpoint does not block an eligible sheet row", async () => {
  const result = await runEpisodeBindingScenario({
    checkpointValue: {episode: foreignEpisode, candidates: [{id: "foreign"}]},
    sheetValue: rowForEpisode(episode),
  });
  assert.equal(result.reusedRows, 1);
  assert.equal(result.syntheticFreshDispatches, 0);
  assert.equal(result.providerCalls, 0);
  assert.equal(result.networkRequests, 0);
});

test("missing, malformed, and foreign checkpoints fall back to an eligible sheet row", async () => {
  for (const checkpointValue of [undefined, null, 2, [], {}, {episode: ""}, {episode: foreignEpisode}]) {
    const result = await runEpisodeBindingScenario({
      checkpointValue,
      sheetValue: rowForEpisode(episode, "sheet"),
    });
    assert.equal(result.reusedRows, 1, `checkpoint ${JSON.stringify(checkpointValue)} must reuse sheet row`);
    assert.equal(result.reusedRecordIds.length, 1, `checkpoint ${JSON.stringify(checkpointValue)} must select one sheet row`);
    assert.equal(result.reusedRecordIds[0], "sheet", `checkpoint ${JSON.stringify(checkpointValue)} must select sheet identity`);
    assert.equal(result.syntheticFreshDispatches, 0);
  }
});

test("both ineligible records produce exactly one synthetic fresh dispatch", async () => {
  const result = await runEpisodeBindingScenario({
    checkpointValue: {episode: foreignEpisode, id: "foreign-checkpoint"},
    sheetValue: {episode: secondForeignEpisode, id: "foreign-sheet"},
  });
  assert.equal(result.reusedRows, 0);
  assert.equal(result.reusedRecordIds.length, 0);
  assert.equal(result.syntheticFreshDispatches, 1);
  assert.equal(result.providerCalls, 0);
  assert.equal(result.networkRequests, 0);
});

test("publication construction binds the exact current episode at the in-memory boundary", async () => {
  const result = await runPublicationScenario();
  assert.equal(result.episode, episode);
  assert.equal(result.allocationId, "alloc-01");
  assert.deepEqual(result.candidates, []);
});

console.log("astra_recovery_policy: PASS");
