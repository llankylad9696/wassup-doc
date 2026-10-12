import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {defectMapFromWatchthrough, repairLedgerPath, resolveMaxRounds, runP12TargetedRepairLoop, scoreCritic} from "./lib/p12_targeted_repair.mjs";
import {createRepairSeams, reallocateBeat, restoreBeat, selectNextShortlisted, selectOperationRepair, selectP08Repair} from "./lib/p12_repair_seams.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "w509-p12-repair-"));
let counter = 0;
const freshContext = () => ({root, episode: "EP901", runId: `test-run-${++counter}`});
const readLedger = context => JSON.parse(fs.readFileSync(path.join(root, repairLedgerPath(context)), "utf8"));
const wt = () => Object.assign(new Error("P12 final watch-through failed: final watch-through failed for beat b1"), {code: "QA_BLOCK"});
const BEATS = [["b1", "chapter-one", 0], ["b2", "chapter-two", 1], ["b3", "chapter-two", 2]];
const editorial = requestId => ({model: "claude-opus-5-5", requestId});

/** failures: {beat: row overrides}. Beats absent from failures PASS. */
const critic = (finalHash, failures = {}) => {
  const sheet = {schemaVersion: 1, episode: "EP901", finalSha256: finalHash.repeat(64).slice(0, 64),
    samples: BEATS.map(([beat, chapterId, start]) => ({beat, chapterId, window: [start, start + 1], narration: "A narrated sentence", intent: {sourceCandidateId: `cand-${beat}`}, frames: [{sha256: "a"}]}))};
  const review = {schemaVersion: 1, episode: "EP901", finalSha256: sheet.finalSha256, reviewerRunId: `critic-${finalHash}`,
    inputHashes: Object.fromEntries(BEATS.map(([beat]) => [beat, `h-${beat}`])), verdicts: BEATS.map(([beat]) => {
      const fail = failures[beat];
      return {beat, verdict: fail ? "FAIL" : "PASS", narrationVisualMatch: fail ? fail.match ?? false : true, textOverflow: fail?.overflow ?? false, reviewInputSha256: `h-${beat}`,
        note: "shows: some scene | narration: the sentence | verdict because: reasons are given here", ...(fail?.defect ? {defect: fail.defect} : {})};
    })};
  return {sheet, review, defects: defectMapFromWatchthrough({sheet, review})};
};
const defectOf = (cause, severity = "major") => ({problem: `defect ${cause}`, severity, cause,
  recommendedAction: {retrieval: "re-search", continuity: "next-shortlist", pacing: "retime", "text-overflow": "retime-or-reframe", ambiguous: "human-review"}[cause], replacementConstraints: {excludeCandidateIds: ["banned"]}});

/** Stub seams; `state.catalog` tracks which chapter inputs changed so tests can prove untouched chapters stay untouched. */
const makeSeams = (state, {receipt = "sel", candidate = "new"} = {}) => ({
  select: async ({defect}) => { state.calls.push(`select:${defect.beatId}`); return {chapterId: defect.chapterId, beatId: defect.beatId, candidateId: `${candidate}-${defect.beatId}`, selectorReceipt: editorial(`${receipt}-${defect.beatId}`)}; },
  apply: async ({defect}) => { state.calls.push(`apply:${defect.beatId}`); state.hashes[defect.chapterId] = "changed"; return {undoToken: `undo-${defect.beatId}`, beforeHash: "old", afterHash: "new"}; },
  rerender: async ({chapters}) => { state.calls.push(`rerender:${chapters.join(",")}`); state.rendered.push(...chapters); return {chapters}; },
  revert: async ({changes, chapters}) => { state.calls.push(`revert:${chapters.join(",")}:${changes.length}`); for (const chapter of chapters) state.hashes[chapter] = "old"; },
});
const makeState = () => ({calls: [], rendered: [], hashes: {"chapter-one": "old", "chapter-two": "old"}});

try {
  // ---- defect map: critic-supplied, inferred, malformed
  const supplied = critic("1", {b1: {defect: {...defectOf("continuity"), severity: "critical"}}});
  assert.deepEqual(supplied.defects.map(row => [row.beatId, row.chapterId, row.timestamp, row.timestampEnd, row.cause, row.recommendedAction, row.severity]), [["b1", "chapter-one", 0, 1, "continuity", "next-shortlist", "critical"]]);
  assert.deepEqual(supplied.defects[0].currentCandidateIds, ["cand-b1"]);
  assert.match(supplied.defects[0].defectId, /^[a-f0-9]{16}$/);
  const inferred = critic("2", {b1: {overflow: true, match: true}, b2: {match: false}, b3: {match: true}});
  assert.deepEqual(inferred.defects.map(row => row.cause), ["text-overflow", "retrieval", "ambiguous"]);
  assert.throws(() => critic("3", {b1: {defect: {...defectOf("retrieval"), recommendedAction: "retime"}}}), /malformed/);
  assert.throws(() => critic("3", {b1: {defect: {...defectOf("retrieval"), severity: "huge"}}}), /malformed/);
  assert.equal(scoreCritic(critic("4")).score, 1);
  assert.ok(scoreCritic(critic("4", {b1: {}, b2: {}})).score < scoreCritic(critic("4", {b1: {}})).score);

  // ---- accepted: defect -> targeted replacement -> only that chapter re-renders -> full pass re-run
  {
    const context = freshContext(), state = makeState(), original = critic("1", {b1: {defect: defectOf("continuity")}});
    let attempts = 0;
    const result = await runP12TargetedRepairLoop({context, attempt: async () => { attempts++; if (attempts === 1) throw wt(); return {outputs: ["delivered"]}; },
      observe: async () => original, ...makeSeams(state)});
    assert.deepEqual(result.outputs, ["delivered"]);
    assert.deepEqual(state.calls, ["select:b1", "apply:b1", "rerender:chapter-one"]);
    assert.deepEqual(state.rendered, ["chapter-one"]);
    assert.equal(state.hashes["chapter-two"], "old", "unaffected chapter is never touched");
    assert.equal(attempts, 2, "full P12 watchthrough runs again after repair");
    const ledger = readLedger(context);
    assert.equal(ledger.status, "PASS");
    assert.equal(ledger.rounds[0].status, "ACCEPTED");
    assert.deepEqual(ledger.rounds[0].unchangedChapters, ["chapter-two"]);
    assert.equal(ledger.rounds[0].decisions[0].status, "ACCEPTED");
    assert.equal(ledger.rounds[0].decisions[0].choice.selectorReceipt.requestId, "sel-b1");
    assert.equal(ledger.rounds[0].afterScore, 1);
  }

  // ---- partial improvement is accepted, next round repairs the remainder, bound honoured
  {
    const context = freshContext(), state = makeState(), c1 = critic("1", {b1: {}, b2: {}}), c2 = critic("2", {b2: {}});
    const seen = [c1, c2]; let attempts = 0;
    const result = await runP12TargetedRepairLoop({context, attempt: async () => { attempts++; if (attempts <= 2) throw wt(); return "ok"; },
      observe: async () => seen.shift(), ...makeSeams(state)});
    assert.equal(result, "ok");
    assert.deepEqual(state.calls, ["select:b1", "select:b2", "apply:b1", "apply:b2", "rerender:chapter-one,chapter-two", "select:b2", "apply:b2", "rerender:chapter-two"]);
    const ledger = readLedger(context);
    assert.deepEqual(ledger.rounds.map(row => row.status), ["ACCEPTED", "ACCEPTED"]);
    assert.ok(ledger.rounds[0].afterScore > ledger.rounds[0].beforeScore);
    assert.deepEqual(ledger.rounds[0].regressions, []);
    // second round must not re-offer the candidate that is currently on b2
    assert.equal(ledger.rounds[1].decisions.length, 1);
  }

  // ---- worse after repair -> reverted, loop stops, original block rethrown
  {
    const context = freshContext(), state = makeState(), before = critic("1", {b1: {}}), worse = critic("2", {b1: {}, b2: {}});
    const seen = [before, worse];
    await assert.rejects(runP12TargetedRepairLoop({context, attempt: async () => { throw wt(); }, observe: async () => seen.shift(), ...makeSeams(state)}), /final watch-through failed/);
    assert.deepEqual(state.calls.filter(row => row.startsWith("revert")), ["revert:chapter-one:1"]);
    assert.equal(state.hashes["chapter-one"], "old", "reverted input restored");
    const ledger = readLedger(context);
    assert.equal(ledger.status, "NO_IMPROVEMENT");
    assert.equal(ledger.rounds[0].status, "REVERTED");
    assert.deepEqual(ledger.rounds[0].regressions, ["b2"]);
    assert.equal(ledger.rounds[0].decisions[0].status, "REVERTED");
  }

  // ---- equal score is not "better": reverted
  {
    const context = freshContext(), state = makeState(), seen = [critic("1", {b1: {}}), critic("2", {b2: {}})];
    await assert.rejects(runP12TargetedRepairLoop({context, attempt: async () => { throw wt(); }, observe: async () => seen.shift(), ...makeSeams(state)}), /final watch-through failed/);
    assert.equal(readLedger(context).rounds[0].status, "REVERTED");
  }

  // ---- bound: improving but never passing stops at maxRounds without reverting accepted work
  {
    const context = freshContext(), state = makeState(), seen = [critic("1", {b1: {}, b2: {}, b3: {}}), critic("2", {b2: {}, b3: {}})];
    await assert.rejects(runP12TargetedRepairLoop({context, maxRounds: 1, attempt: async () => { throw wt(); }, observe: async () => seen.shift(), ...makeSeams(state)}), error => {
      assert.equal(error.repairStatus, "BOUND_REACHED"); return /final watch-through failed/.test(error.message);
    });
    assert.equal(state.calls.filter(row => row.startsWith("revert")).length, 0);
    const ledger = readLedger(context);
    assert.equal(ledger.status, "BOUND_REACHED");
    assert.deepEqual(ledger.rounds.map(row => row.status), ["ACCEPTED", "BOUND_REACHED"]);
    let boundAttempts = 0;
    await assert.rejects(runP12TargetedRepairLoop({context: freshContext(), maxRounds: 0, attempt: async () => { boundAttempts++; throw wt(); }, observe: async () => critic("1", {b1: {}})}), /final watch-through failed/);
    assert.equal(boundAttempts, 1);
  }

  // ---- ambiguous defects escalate to a human; mixed rounds repair what is repairable
  {
    const context = freshContext(), state = makeState();
    await assert.rejects(runP12TargetedRepairLoop({context, attempt: async () => { throw wt(); }, observe: async () => critic("1", {b1: {match: true}}), ...makeSeams(state)}), error => error.repairStatus === "HUMAN_REVIEW" && error.humanReview.length === 1);
    assert.deepEqual(state.calls, [], "ambiguous defects are never guessed at");
    assert.equal(readLedger(context).status, "HUMAN_REVIEW");
    const mixedContext = freshContext(), mixedState = makeState(); let attempts = 0;
    await assert.rejects(runP12TargetedRepairLoop({context: mixedContext, maxRounds: 1, attempt: async () => { attempts++; throw wt(); },
      observe: (() => { const seen = [critic("1", {b1: {match: true}, b2: {}}), critic("2", {b1: {match: true}})]; return async () => seen.shift(); })(), ...makeSeams(mixedState)}), /final watch-through failed/);
    assert.deepEqual(mixedState.rendered, ["chapter-two"]);
    const ledger = readLedger(mixedContext);
    assert.equal(ledger.escalations.length, 1);
    assert.equal(ledger.escalations[0].beatId, "b1");
    assert.equal(ledger.rounds[0].status, "ACCEPTED");
  }

  // ---- selector re-choosing an excluded/current candidate or lacking an independent receipt is escalated, never applied
  {
    for (const bad of [{candidateId: "cand-b1"}, {candidateId: "banned"}, {candidateId: "fresh", selectorReceipt: {model: "gpt-5-nano", requestId: "x"}}, {candidateId: "fresh", selectorReceipt: editorial("critic-1")}]) {
      const context = freshContext(), state = makeState();
      const seams = makeSeams(state); seams.select = async ({defect}) => ({chapterId: defect.chapterId, beatId: defect.beatId, selectorReceipt: editorial("sel"), ...bad});
      await assert.rejects(runP12TargetedRepairLoop({context, attempt: async () => { throw wt(); }, observe: async () => critic("1", {b1: {defect: defectOf("retrieval")}}), ...seams}), error => error.repairStatus === "HUMAN_REVIEW");
      assert.deepEqual(state.calls, []);
    }
    // deferral from the selector propagates, nothing applied
    const context = freshContext(), state = makeState(), seams = makeSeams(state);
    seams.select = async () => { throw Object.assign(new Error("later"), {code: "QUOTA_EXHAUSTED"}); };
    await assert.rejects(runP12TargetedRepairLoop({context, attempt: async () => { throw wt(); }, observe: async () => critic("1", {b1: {}}), ...seams}), /later/);
    assert.deepEqual(state.calls, []);
    // non-watchthrough failures pass straight through
    await assert.rejects(runP12TargetedRepairLoop({context: freshContext(), attempt: async () => { throw Object.assign(new Error("disk"), {code: "RENDER_FAILURE"}); }}), /disk/);
  }

  // ---- apply failure after a partial apply reverts what was applied
  {
    const context = freshContext(), state = makeState(), seams = makeSeams(state);
    let n = 0; const apply = seams.apply;
    seams.apply = async args => { if (++n === 2) throw new Error("apply exploded"); return apply(args); };
    await assert.rejects(runP12TargetedRepairLoop({context, attempt: async () => { throw wt(); }, observe: async () => critic("1", {b1: {}, b2: {}}), ...seams}), /apply exploded/);
    assert.deepEqual(state.calls.filter(row => row.startsWith("revert")), ["revert:chapter-one,chapter-two:1"]);
    assert.equal(readLedger(context).status, "REPAIR_FAILED");
  }

  // ---- rerender touching the wrong chapter set is reverted (fail closed)
  {
    const context = freshContext(), state = makeState(), seams = makeSeams(state);
    seams.rerender = async () => ({chapters: ["chapter-one", "chapter-two"]});
    await assert.rejects(runP12TargetedRepairLoop({context, attempt: async () => { throw wt(); }, observe: async () => critic("1", {b1: {}}), ...seams}), /exactly the affected chapters/);
    assert.equal(state.calls.filter(row => row.startsWith("revert")).length, 1);
  }

  // ---- missing seams -> original block stands with a recorded reason
  await assert.rejects(runP12TargetedRepairLoop({context: freshContext(), attempt: async () => { throw wt(); }, observe: async () => critic("1", {b1: {}})}), error => error.repairStatus === "REPAIR_SEAM_UNAVAILABLE");

  // ---- resume: a provisional repair survives a deferred attempt and is scored by the next invocation
  {
    const context = freshContext(), state = makeState(); let attempts = 0;
    const run = () => runP12TargetedRepairLoop({context, attempt: async () => { attempts++; if (attempts === 1) throw wt(); if (attempts === 2) throw Object.assign(new Error("provider later"), {code: "AUTH_UNAVAILABLE"}); return "done"; },
      observe: async () => critic("1", {b1: {}}), ...makeSeams(state)});
    await assert.rejects(run(), /provider later/);
    assert.equal(readLedger(context).rounds[0].status, "PROVISIONAL");
    assert.equal(await run(), "done");
    assert.equal(readLedger(context).rounds[0].status, "ACCEPTED");
    assert.equal(state.calls.filter(row => row.startsWith("apply")).length, 1, "resume does not repair twice");
  }

  // ---- history carries reverted candidates into the next selection of the same run
  {
    const context = freshContext(), state = makeState(), histories = [];
    const seams = makeSeams(state), select = seams.select; seams.select = async args => { histories.push(structuredClone(args.history)); return select(args); };
    const seen = [critic("1", {b1: {}}), critic("2", {b1: {}, b2: {}})];
    await assert.rejects(runP12TargetedRepairLoop({context, attempt: async () => { throw wt(); }, observe: async () => seen.shift(), ...seams}), /final watch-through failed/);
    await assert.rejects(runP12TargetedRepairLoop({context, attempt: async () => { throw wt(); }, observe: async () => critic("1", {b1: {}}), ...seams}), /final watch-through failed/);
    assert.deepEqual(histories[1].excluded.b1, ["new-b1"]);
  }

  // ---- resolveMaxRounds
  assert.equal(resolveMaxRounds({}), 2);
  assert.equal(resolveMaxRounds({policy: {p12TargetedRepair: {maxRounds: 3}}}), 3);
  assert.equal(resolveMaxRounds({policy: {p12TargetedRepair: {maxRounds: 3}}}, {maxRounds: 1}), 1);
  assert.throws(() => resolveMaxRounds({}, {maxRounds: 9}), /rounds/);

  // ---- P08 retrieval seam: failure is a protected exclusion, critic constraints reach the editorial prompt, excluded ids never reach options
  {
    const defect = critic("1", {b1: {defect: defectOf("retrieval")}}).defects[0], seenGaps = [];
    const frontier = {queries: [], recordPage() {}, checkCandidate: async ({candidate}) => ({checked: candidate.candidateId})};
    const checked = [];
    const resolve = async ({gaps, frontier: guarded}) => {
      seenGaps.push(gaps[0]);
      checked.push(await guarded.checkCandidate({candidate: {candidateId: "banned"}}), await guarded.checkCandidate({candidate: {candidateId: "cand-b1"}}), await guarded.checkCandidate({candidate: {candidateId: "fine"}}));
      assert.equal(guarded.queries, frontier.queries);
      return {resolutions: [{gapId: "g1", terminalCode: "RESOLVED", selectedCandidateId: "fine", opusDecisionReceipt: {model: "claude-opus-5-5", requestId: "p08-1", decisionHash: "d"}}], deferred: []};
    };
    const gap = {gapId: "g1", originalRequirement: {requirementId: "r1"}, rejectionReasons: []};
    const choice = await selectP08Repair({defect, shot: {visualPlan: {shotType: "wide"}}, gap, frontier, opusClient: () => {}, policy: {}, history: {excluded: {b1: ["earlier"]}}, resolve});
    assert.deepEqual(checked, [false, false, {checked: "fine"}]);
    assert.equal(choice.candidateId, "fine");
    assert.equal(choice.chapterId, "chapter-one");
    assert.equal(gap.rejectionReasons.length, 0, "input gap is not mutated");
    const reason = JSON.parse(seenGaps[0].rejectionReasons[0].reason);
    assert.equal(seenGaps[0].rejectionReasons[0].code, "P12_CRITIC_REJECTION");
    assert.deepEqual(reason.excludeCandidateIds.sort(), ["banned", "cand-b1", "earlier"]);
    assert.deepEqual(reason.visualPlan, {shotType: "wide"});
    await assert.rejects(selectP08Repair({defect, shot: {visualPlan: {}}, gap, frontier, policy: {}, resolve: async () => ({resolutions: [{terminalCode: "NO_COVERAGE"}], deferred: []})}), /eligible replacement/);
    await assert.rejects(selectP08Repair({defect, shot: {visualPlan: {}}, gap, frontier, policy: {}, resolve: async () => ({resolutions: [], deferred: [{code: "RATE_LIMIT"}]})}), error => error.code === "RATE_LIMIT");
    await assert.rejects(selectP08Repair({defect, shot: {visualPlan: {}}, gap, frontier, policy: {}, resolve: async () => ({resolutions: [{gapId: "g", terminalCode: "RESOLVED", selectedCandidateId: "banned"}], deferred: []})}), /excluded/);
    await assert.rejects(selectP08Repair({defect: {...defect, cause: "pacing"}, shot: {visualPlan: {}}, gap, frontier, policy: {}, resolve}), /retrieval defect/);
  }

  // ---- continuity (next shortlisted) and deterministic operations
  {
    const defect = critic("1", {b1: {defect: defectOf("continuity")}}).defects[0];
    const shortlist = [{candidateId: "cand-b1"}, {candidateId: "banned"}, {candidateId: "next", treatmentId: "t2"}, {candidateId: "later", treatmentId: "t3"}];
    let offered;
    const choice = await selectNextShortlisted({defect, shortlist, history: {excluded: {b1: ["later"]}}, editorial: async ({options}) => { offered = options.map(row => row.candidateId); return {candidateId: "next", receipt: editorial("ed-1")}; }});
    assert.deepEqual(offered, ["next"]);
    assert.equal(choice.treatmentId, "t2");
    await assert.rejects(selectNextShortlisted({defect, shortlist, editorial: async () => ({candidateId: "outside", receipt: editorial("x")})}), /outside the enumerated shortlist/);
    await assert.rejects(selectNextShortlisted({defect, shortlist: [{candidateId: "banned"}], editorial: async () => ({})}), /exhausted/);
    const overflow = critic("1", {b1: {overflow: true}}).defects[0];
    const first = selectOperationRepair({defect: overflow, history: {}});
    assert.deepEqual([first.operation, first.deterministic], ["reframe", true]);
    assert.equal(selectOperationRepair({defect: overflow, history: {operations: {b1: ["reframe"]}}}).operation, "retime");
    assert.throws(() => selectOperationRepair({defect: overflow, history: {operations: {b1: ["reframe", "retime"]}}}), /no untried/);
    assert.throws(() => selectOperationRepair({defect: critic("1", {b1: {}}).defects[0]}), /no untried/);
  }

  // ---- allocation edit/undo is schema-checked and exactly reversible
  {
    const receipt = {provider: "claude-local", model: "claude-opus-5-5", requestId: "r1", budgetReservationId: "b1", decisionHash: "d".repeat(64)};
    const row = (beatId, candidateId) => ({beatId, wordStartMs: 0, wordEndMs: 1000, candidateId, treatmentId: "t1", opportunityIds: ["o1"], rationale: "why", fallbackChain: [], parameterOptions: [], opusDecisionReceipt: receipt});
    const allocation = {schemaVersion: "StoryboardAllocationV1", episodeId: "EP901", allocationId: "alloc-1", opusDecisionReceipt: receipt, beats: [row("b1", "cand-b1"), row("b2", "cand-b2")]};
    const edit = reallocateBeat({allocation, beatId: "b1", candidateId: "fresh", treatmentId: "t2", opusDecisionReceipt: {...receipt, requestId: "r2"}});
    assert.equal(edit.allocation.beats[0].candidateId, "fresh");
    assert.equal(edit.allocation.beats[1].candidateId, "cand-b2");
    assert.match(edit.allocation.allocationId, /^alloc-1\+p12-/);
    assert.notEqual(edit.beforeHash, edit.afterHash);
    assert.deepEqual(restoreBeat({allocation: edit.allocation, undo: edit.undo}), allocation);
    assert.throws(() => reallocateBeat({allocation, beatId: "b1", candidateId: "fresh", opusDecisionReceipt: {provider: "x"}}), /BeatAllocationV1/);
    assert.throws(() => reallocateBeat({allocation, beatId: "missing", candidateId: "fresh", opusDecisionReceipt: receipt}), /exactly one/);
    assert.throws(() => restoreBeat({allocation, undo: edit.undo}), /not present/);
  }

  // ---- seam factory orchestrates recompile -> render for exactly the affected chapters and restores on revert
  {
    const log = [];
    const seams = createRepairSeams({retrieval: async ({defect}) => ({chapterId: defect.chapterId, beatId: defect.beatId, candidateId: "x"}),
      applyChange: async () => ({undoToken: "u", beforeHash: "a", afterHash: "b"}), restoreChange: async ({change}) => { log.push(`restore:${change.applied.undoToken}`); },
      recompile: async ({chapters}) => { log.push(`recompile:${chapters}`); }, renderChapters: async ({chapters}) => { log.push(`render:${chapters}`); return {chapters, reused: ["chapter-two"]}; }});
    const [retrievalDefect, continuityDefect, pacingDefect] = [critic("1", {b1: {defect: defectOf("retrieval")}}).defects[0], critic("1", {b1: {defect: defectOf("continuity")}}).defects[0], critic("1", {b1: {defect: defectOf("pacing")}}).defects[0]];
    assert.equal((await seams.select({defect: retrievalDefect, history: {}})).candidateId, "x");
    await assert.rejects(seams.select({defect: continuityDefect, history: {}}), error => error.code === "QA_BLOCK" && /no continuity repair seam/.test(error.message));
    await assert.rejects(seams.select({defect: pacingDefect, history: {}}), /retime\/reframe seam is not wired|no pacing retime/);
    assert.deepEqual(await seams.rerender({context: {}, chapters: ["chapter-one"], changes: [], round: 1}), {chapters: ["chapter-one"], reused: ["chapter-two"]});
    await seams.revert({context: {}, changes: [{applied: {undoToken: "u2"}}, {applied: {undoToken: "u1"}}], chapters: ["chapter-one"], round: 1});
    assert.deepEqual(log, ["recompile:chapter-one", "render:chapter-one", "restore:u2", "restore:u1", "recompile:chapter-one", "render:chapter-one"]);
    const withOps = createRepairSeams({applyChange: async () => ({}), restoreChange: async () => {}, recompile: async () => {}, renderChapters: async () => ({}), supportsOperations: true});
    assert.equal((await withOps.select({defect: pacingDefect, history: {}})).operation, "retime");
    assert.throws(() => createRepairSeams({}), /applyChange is required/);
  }
  console.log("P12 targeted repair loop tests passed");
} finally {
  fs.rmSync(root, {recursive: true, force: true});
}
