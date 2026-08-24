import assert from "node:assert/strict";
import {filterS15VerifierInadmissibleVerdicts, normalizeS15VerifierExclusionState, recordS15VerifierRejection, reconcileS15VerifierSummary, supersedeS15VerifierRejection, activeS15VerifierExclusionKeys} from "./lib/s15_verifier_exclusions.mjs";
import {semanticPassGraph, assignGlobally, assignPartial} from "./lib/selection_graph.mjs";
import {reconcileTerminalAssignment} from "./lib/terminal_assignment.mjs";

const hash = char => String(char).repeat(64);
const contract = "s15-image-semantic-v1";
const fixtureEpisode = "fixture-episode";
const edge = (allocationId = "thomas", candidateId = "invalid", artifactHash = hash("a"), reviewContract = contract) => ({allocationId, candidateId, artifactHash, reviewContract});
const verdict = (id, contentHash, weighted = 95, reviewContract = contract) => ({
  id,
  contentHash,
  artifactHash: contentHash,
  reviewContract,
  weighted,
  passesFloor: true,
  passesTolerance: true,
  selection: {pick: id, candidateId: id, scorecard: {semantic: 10, tone: 10, audienceFit: 10, editability: 10, quality: 10}, verifiedContent: "truthful evidence"},
});

let state = normalizeS15VerifierExclusionState({schemaVersion: 1, episode: fixtureEpisode, batchHash: hash("b"), entries: []});
const raw = {rawResponse: {mustAvoidEvidence: [{exclusion: "wrong brand", verifiedAbsent: false}]}};
const rawBefore = JSON.stringify(raw);
state = recordS15VerifierRejection(state, {identity: edge(), reason: "semantic-mismatch", errors: ["selected winner does not match the named subject"], evidence: raw, recordedAt: "fixture"});

// A. A verifier rejection becomes one active canonical exact edge.
assert.deepEqual(activeS15VerifierExclusionKeys(state), [`thomas\0invalid\0\0${contract}\0${hash("a")}`]);
// G. Recording the derived exclusion does not mutate or erase the historical raw payload.
assert.equal(JSON.stringify(raw), rawBefore);
assert.equal(state.entries[0].evidence.rawResponseHash.length, 64);

const candidates = {
  thomas: [verdict("invalid", hash("a"), 99), verdict("usable", hash("c"), 90)],
  unrelated: [verdict("invalid", hash("a"), 98)],
  contractChange: [verdict("invalid", hash("a"), 97, "s15-temporal-fallback-v1")],
};

// B. The immediate normal solver cannot select the rejected edge.
const graph = semanticPassGraph(candidates, ["thomas", "unrelated", "contractChange"], {verifierExclusions: state, defaultReviewContract: contract});
assert.deepEqual(graph[0].eligible.map(row => row.id), ["usable"]);
const solved = assignGlobally(graph.filter(row => row.eligible.length));
assert.equal(solved.status, "SEMANTIC_PASS_GRAPH_INFEASIBLE", "fixture intentionally shares one unrelated content hash under the reuse cap");
assert.equal(graph[0].eligible.some(row => row.id === "invalid"), false);
// F. Candidate/allocation/contract siblings remain usable; this is not a candidate-wide ban.
assert.deepEqual(graph[1].eligible.map(row => row.id), ["invalid"]);
assert.deepEqual(graph[2].eligible.map(row => row.id), ["invalid"]);

// C/I. Parent/exact frontier filtering is a graph subtraction, never a replacement or widening.
const filtered = filterS15VerifierInadmissibleVerdicts(candidates, ["thomas", "unrelated", "contractChange"], {verifierExclusions: state, defaultReviewContract: contract});
assert.equal(Object.keys(filtered).length, 3);
assert.equal(filtered.thomas.length, 1);
assert.equal(filtered.unrelated.length, 1);

// D/J. Restart normalization and reconstruction are byte-stable and keep the same graph.
const restarted = normalizeS15VerifierExclusionState(JSON.parse(JSON.stringify(state)), {episode: fixtureEpisode, batchHash: hash("b")});
assert.deepEqual(restarted, state);
assert.deepEqual(semanticPassGraph(candidates, ["thomas", "unrelated", "contractChange"], {verifierExclusions: restarted, defaultReviewContract: contract}), graph);
assert.deepEqual(assignPartial(graph).selections.map(row => row.assetId), assignPartial(graph).selections.map(row => row.assetId));

// E. Selected-winner reconciliation receives the same exclusion projection as the parent graph.
const reconciled = reconcileTerminalAssignment({
  orderedNames: ["thomas"],
  candidateVerdicts: {thomas: candidates.thomas},
  provisionalSelections: {thomas: {pick: "invalid", selectionState: "PROVISIONALLY_SELECTED"}},
  verifierExclusions: state,
  defaultReviewContract: contract,
});
assert.equal(reconciled.promoted, true);
assert.equal(reconciled.items.thomas.pick, "usable");

// H. Only explicit admissible evidence for the same exact artifact+contract may supersede.
const wrongSupersession = supersedeS15VerifierRejection(state, {identity: edge(), admissibleEvidence: {admissible: true, artifactHash: hash("d"), reviewContract: contract, evidenceHash: hash("e")}});
assert.deepEqual(activeS15VerifierExclusionKeys(wrongSupersession), activeS15VerifierExclusionKeys(state));
const superseded = supersedeS15VerifierRejection(state, {identity: edge(), admissibleEvidence: {admissible: true, artifactHash: hash("a"), reviewContract: contract, evidenceHash: hash("e")}});
assert.equal(activeS15VerifierExclusionKeys(superseded).length, 0);
assert.equal(superseded.entries[0].status, "superseded");
assert.equal(semanticPassGraph({thomas: candidates.thomas}, ["thomas"], {verifierExclusions: superseded, defaultReviewContract: contract})[0].eligible[0].id, "invalid");

// A duplicate rejection is deterministic and does not create an amplification/frontier.
const duplicate = recordS15VerifierRejection(state, {identity: edge(), reason: "same-rejection", errors: ["duplicate"]});
assert.equal(duplicate.entries.length, state.entries.length);
assert.deepEqual(activeS15VerifierExclusionKeys(duplicate), activeS15VerifierExclusionKeys(state));

// A deterministic exact-summary reconciliation persists the typed winner rejection without
// deleting or mutating the summary's raw evidence projection.
const summaryUnit = {allocationIds: ["summary-allocation"], candidateId: "summary-candidate", artifactHash: hash("d"), reviewContract: contract, evidenceSources: [], evidenceValidation: {admissible: false, role: "winner", errors: ["mustAvoidEvidence missing verified absence"]}};
const reconciledSummaryState = reconcileS15VerifierSummary(null, {episode: fixtureEpisode, batchHash: hash("b"), units: [summaryUnit], summaryHash: hash("h"), recordedAt: "fixture"});
assert.equal(activeS15VerifierExclusionKeys(reconciledSummaryState).length, 1);
assert.equal(reconciledSummaryState.entries[0].reason, "verifier-contract-failure");
assert.equal(reconciledSummaryState.entries[0].evidence.evidenceHash, hash("h"));

console.log("s15 verifier exclusion regressions A-J: PASS");
