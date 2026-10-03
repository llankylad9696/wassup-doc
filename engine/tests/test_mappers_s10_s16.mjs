import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

import { createEvidenceContext, EvidenceError } from "../adapters/evidence_context.mjs";
import { mapInput as mapS10 } from "../adapters/mappers/S10.mjs";
import { mapInput as mapS11 } from "../adapters/mappers/S11.mjs";
import { mapInput as mapS12 } from "../adapters/mappers/S12.mjs";
import { mapInput as mapS13 } from "../adapters/mappers/S13.mjs";
import { mapInput as mapS14 } from "../adapters/mappers/S14.mjs";
import { mapInput as mapS15 } from "../adapters/mappers/S15.mjs";
import { mapInput as mapS16 } from "../adapters/mappers/S16.mjs";
import { runMediaProviderPreflight } from "../stages/S08/media-provider-preflight/media_preflight_stage.mjs";
import { runMediaPlan } from "../stages/S09/media-plan/media_plan_stage.mjs";
import { runOwnedLibrary } from "../stages/S10/owned-library/library_stage.mjs";
import { runOwnedLibraryReview } from "../stages/S11/owned-library-review/library_review_stage.mjs";
import { runCandidates } from "../stages/S12/candidates/candidates_stage.mjs";
import { runMediaShortlist } from "../stages/S13/media-shortlist/shortlist_stage.mjs";
import { runReviewArtifacts } from "../stages/S14/review-artifacts/review_artifacts_stage.mjs";
import { runMediaReview } from "../stages/S15/media-review/media_review_stage.mjs";
import { runApplySelections } from "../stages/S16/apply-selections/apply_selections_stage.mjs";
import { candidateIdentitySha256 } from "../../build/tools/lib/candidate_identity.mjs";
import { createEvidenceCardSpec } from "../../build/tools/lib/evidence_card.mjs";
import {makeTestTempDir} from "../../build/tools/lib/test_temp.mjs";

const EPISODE = "EP900";
const HEAD = "a".repeat(40);
const identity = { runIdentity: "w08-b-fixture", projectIdentity: "fixture-project", episodeIdentity: EPISODE };
const base = { ...identity, expectedHead: HEAD, actualHead: HEAD };
const sha = (character) => character.repeat(64);

function writeJson(root, relative, value) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function context(root, prior = {}) {
  return createEvidenceContext({ root, episode: EPISODE, head: HEAD, identity, prior });
}

async function rejectsEvidence(fn) {
  assert.throws(fn, (error) => error instanceof EvidenceError);
}

async function fixture() {
  const root = await makeTestTempDir("w08-b-mappers-");
  const inventoryBatchHash = sha("4");
  const candidateBatchHash = sha("3");
  writeJson(root, "assets/history/_review/library_inventory.json", {
    schemaVersion: 1,
    episode: EPISODE,
    producerRunId: "owned-producer-run",
    files: [{ id: "lib-c1", file: "assets/library/c1.jpg", fileSha256: sha("5"), kind: "image", role: "subject-media", rights: { license: "user-owned", rightsStatus: "approved", rawRights: "fixture owned media" }, durationSec: 1 }],
    batchHash: inventoryBatchHash
  });
  writeJson(root, "assets/history/_review/library_review.json", {
    schemaVersion: 1,
    batchHash: inventoryBatchHash,
    reviewerRole: "independent-media-critic",
    items: { "lib-c1": { outcome: "documented-miss", reason: "No matching owned candidate", reviewedCandidates: [] } }
  });
  writeJson(root, "assets/history/_review/library_review_attestation.json", {
    schemaVersion: 1,
    episode: EPISODE,
    inventoryBatchHash,
    producerRunId: "owned-producer-run",
    reviewerRunId: "owned-review-run",
    reviewerRole: "independent-media-critic",
    policy: { schemaVersion: 1, policy: "media-review-cost-policy", initialReviewBudgetPerBeat: 3, maxExpansionRounds: 3, maxReviewedPerBeat: 6, maxNewJudgmentsPerRun: 48 }
  });
  writeJson(root, "assets/history/_review/candidates.json", {
    schemaVersion: 2,
    episode: EPISODE,
    producerRunId: "candidate-producer-run",
    batchHash: candidateBatchHash,
    items: {
      a1: {
        allocationId: "a1",
        candidates: [{
          id: "c1",
          identitySha256: candidateIdentitySha256({ provider: "fixture", providerId: "c1", sourceUrl: "https://example.test/c1", mediaType: "image" }),
          provider: "fixture",
          providerId: "c1",
          sourceUrl: "https://example.test/c1",
          recordUrl: "https://example.test/c1",
          mediaType: "image",
          rights: { license: "user-owned", rightsStatus: "approved", rawRights: "fixture owned media", attribution: "fixture" },
          reviewEvidence: { mediaSha256: sha("1"), artifactSha256: sha("2") },
          localPreview: "assets/history/_review/strips/c1.jpg"
        }]
      }
    }
  });
  writeJson(root, "assets/history/_review/shortlist.json", { schemaVersion: 1, episode: EPISODE, batchHash: candidateBatchHash, items: { a1: ["c1"] } });
  fs.mkdirSync(path.join(root, "assets/history/_review/strips"), { recursive: true });
  fs.writeFileSync(path.join(root, "assets/history/_review/strips/c1.jpg"), "fixture-artifact");
  writeJson(root, "assets/history/_review/selections.json", {
    schemaVersion: 2,
    batchHash: candidateBatchHash,
    reviewerRole: "independent-media-critic",
    items: { a1: { pick: "c1", selectionState: "FINAL_SELECTED" } },
    assignmentState: { status: "COMPLETE", candidateBatchHash, finalSelections: 1, provisionalSelections: {}, unresolved: [] },
    reviewerRunId: "media-review-run",
    candidateProducerRunId: "candidate-producer-run"
  });
  writeJson(root, "assets/history/_review/review_attestation.json", {
    schemaVersion: 2,
    batchHash: candidateBatchHash,
    reviewerRole: "independent-media-critic",
    reviewerRunId: "media-review-run",
    candidateProducerRunId: "candidate-producer-run",
    completionState: "COMPLETE",
    selectedCount: 1,
    unresolvedCount: 0
  });
  writeJson(root, "assets/history/history_manifest.json", { schemaVersion: 2, assets: [{ candidateId: "c1", fileSha256: sha("6") }] });

  const preflight = runMediaProviderPreflight({ ...base, brief: { topic: "fixture" }, policy: { allowZeroEgress: true }, providers: { local: { status: "ready", detail: "fixture" } }, ttlMs: 60000 });
  const plan = runMediaPlan({ ...base, preflight, durationMs: 1000, allocations: [{ id: "a1", startMs: 0, endMs: 1000, intent: "show fixture", mustShow: [], mustAvoid: [], evidenceIds: [], visualKind: "primary" }] });
  const s10 = runOwnedLibrary({ ...base, ...mapS10(context(root, { S09: plan })) });
  const s11 = runOwnedLibraryReview({ ...base, ...mapS11(context(root, { S10: s10 })) });
  const s12 = runCandidates({ ...base, ...mapS12(context(root, { S08: preflight, S09: plan, S11: s11 })) });
  const s13 = runMediaShortlist({ ...base, ...mapS13(context(root, { S09: plan, S12: s12 })) });
  const s14 = runReviewArtifacts({ ...base, ...mapS14(context(root, { S13: s13 })) });
  const s15 = runMediaReview({ ...base, ...mapS15(context(root, { S09: plan, S13: s13, S14: s14 })) });
  return { root, preflight, plan, s10, s11, s12, s13, s14, s15 };
}

test("S10 mapper feeds owned-library engine", async () => {
  const fx = await fixture();
  const mapped = mapS10(context(fx.root, { S09: fx.plan }));
  assert.equal(mapped.library[0].sha256, sha("5"));
  assert.equal(mapped.library[0].rights.license, "user-owned");
  assert.equal(mapped.library[0].rights.role, "subject-media");
  assert.equal(runOwnedLibrary({ ...base, ...mapped }).status, "succeeded");
});

test("S10 mapper rejects an inventory file without recorded rights", async () => {
  const fx = await fixture();
  const inventory = JSON.parse(fs.readFileSync(path.join(fx.root, "assets/history/_review/library_inventory.json"), "utf8"));
  inventory.files[0].rights = null;
  inventory.files[0].rightsReason = "no matching rights record";
  writeJson(fx.root, "assets/history/_review/library_inventory.json", inventory);
  await rejectsEvidence(() => mapS10(context(fx.root, { S09: fx.plan })));
});

test("S10 mapper rejects missing inventory evidence", async () => {
  const fx = await fixture();
  fs.rmSync(path.join(fx.root, "assets/history/_review/library_inventory.json"));
  await rejectsEvidence(() => mapS10(context(fx.root, { S09: fx.plan })));
});

test("S11 mapper feeds independent owned-library review", async () => {
  const fx = await fixture();
  const mapped = mapS11(context(fx.root, { S10: fx.s10 }));
  assert.equal(mapped.reviews[0].decision, "rejected");
  assert.equal(mapped.policy.initialReviewBudgetPerBeat, 3);
  assert.equal(runOwnedLibraryReview({ ...base, ...mapped }).status, "succeeded");
});

test("S11 mapper rejects an attestation without the review policy", async () => {
  const fx = await fixture();
  const attestation = JSON.parse(fs.readFileSync(path.join(fx.root, "assets/history/_review/library_review_attestation.json"), "utf8"));
  delete attestation.policy;
  writeJson(fx.root, "assets/history/_review/library_review_attestation.json", attestation);
  await rejectsEvidence(() => mapS11(context(fx.root, { S10: fx.s10 })));
});

test("S11 mapper rejects malformed review evidence", async () => {
  const fx = await fixture();
  writeJson(fx.root, "assets/history/_review/library_review.json", { malformed: true });
  await rejectsEvidence(() => mapS11(context(fx.root, { S10: fx.s10 })));
});

test("S12 mapper feeds supplied candidates without egress", async () => {
  const fx = await fixture();
  const mapped = mapS12(context(fx.root, { S08: fx.preflight, S09: fx.plan, S11: fx.s11 }));
  assert.equal(mapped.candidates[0].sha256, candidateIdentitySha256({ provider: "fixture", providerId: "c1", sourceUrl: "https://example.test/c1", mediaType: "image" }));
  assert.equal(mapped.candidates[0].rights.license, "user-owned");
  assert.equal(runCandidates({ ...base, ...mapped }).status, "succeeded");
});

test("S12 mapper derives the identity hash for legacy candidates", async () => {
  const fx = await fixture();
  const candidates = JSON.parse(fs.readFileSync(path.join(fx.root, "assets/history/_review/candidates.json"), "utf8"));
  const candidate = candidates.items.a1.candidates[0];
  delete candidate.identitySha256;
  candidate.sha256 = sha("legacy-content-hash");
  writeJson(fx.root, "assets/history/_review/candidates.json", candidates);
  const mapped = mapS12(context(fx.root, { S08: fx.preflight, S09: fx.plan, S11: fx.s11 }));
  assert.equal(mapped.candidates[0].sha256, candidateIdentitySha256(candidate));
  assert.equal(mapped.candidates[0].derivedFrom, "candidate-identity-fields");
});

test("S12 mapper rejects candidates without rights metadata", async () => {
  const fx = await fixture();
  const candidates = JSON.parse(fs.readFileSync(path.join(fx.root, "assets/history/_review/candidates.json"), "utf8"));
  const candidate = candidates.items.a1.candidates[0];
  delete candidate.rights;
  delete candidate.license;
  delete candidate.rightsStatus;
  delete candidate.rawRights;
  delete candidate.attribution;
  candidate.rightsReason = "provider did not record rights";
  writeJson(fx.root, "assets/history/_review/candidates.json", candidates);
  await rejectsEvidence(() => mapS12(context(fx.root, { S08: fx.preflight, S09: fx.plan, S11: fx.s11 })));
});

test("S12 mapper rejects malformed candidate evidence", async () => {
  const fx = await fixture();
  fs.writeFileSync(path.join(fx.root, "assets/history/_review/candidates.json"), "not-json");
  await rejectsEvidence(() => mapS12(context(fx.root, { S08: fx.preflight, S09: fx.plan, S11: fx.s11 })));
});

test("S13 mapper feeds shortlist hints to the deterministic solver", async () => {
  const fx = await fixture();
  const mapped = mapS13(context(fx.root, { S09: fx.plan, S12: fx.s12 }));
  assert.deepEqual(mapped.assignmentHints, [{ allocationId: "a1", candidateId: "c1" }]);
  assert.equal(runMediaShortlist({ ...base, ...mapped }).status, "succeeded");
});

test("S13 mapper rejects missing shortlist evidence", async () => {
  const fx = await fixture();
  fs.rmSync(path.join(fx.root, "assets/history/_review/shortlist.json"));
  await rejectsEvidence(() => mapS13(context(fx.root, { S09: fx.plan, S12: fx.s12 })));
});

test("S14 mapper feeds current readable review artifacts", async () => {
  const fx = await fixture();
  const mapped = mapS14(context(fx.root, { S13: fx.s13 }));
  assert.equal(mapped.artifacts[0].artifactSha256, sha("2"));
  assert.equal(runReviewArtifacts({ ...base, ...mapped }).status, "succeeded");
});

test("S14 mapper rejects missing strip directory", async () => {
  const fx = await fixture();
  fs.rmSync(path.join(fx.root, "assets/history/_review/strips"), { recursive: true });
  await rejectsEvidence(() => mapS14(context(fx.root, { S13: fx.s13 })));
});

test("S15 mapper preserves final review decisions for the engine", async () => {
  const fx = await fixture();
  const mapped = mapS15(context(fx.root, { S09: fx.plan, S13: fx.s13, S14: fx.s14 }));
  assert.equal(mapped.decisions[0].decision, "final");
  const reviewed = runMediaReview({ ...base, ...mapped });
  assert.equal(reviewed.status, "succeeded");
  assert.equal(typeof reviewed.selections[0].fillRung, "string", "S15 records the common visual-fill rung for the S18 gate");
});

test("S15 mapper rejects malformed selection evidence", async () => {
  const fx = await fixture();
  fs.writeFileSync(path.join(fx.root, "assets/history/_review/selections.json"), "not-json");
  await rejectsEvidence(() => mapS15(context(fx.root, { S09: fx.plan, S13: fx.s13, S14: fx.s14 })));
});

test("S16 mapper feeds only succeeded review and plan priors", async () => {
  const fx = await fixture();
  const mapped = mapS16(context(fx.root, { S09: fx.plan, S12: fx.s12, S15: fx.s15 }));
  assert.equal(runApplySelections({ ...base, ...mapped }).status, "succeeded");
});

test("S09-bound native designed terminals survive S16 beside reviewed media", async () => {
  const fx = await fixture();
  const evidenceCardSpec = createEvidenceCardSpec({
    episode: EPISODE,
    beatId: "beat-3",
    scriptBeatId: "beat-3",
    allocationId: "a3",
    timelineStartSec: 2,
    timelineEndSec: 3,
    claimText: "The sourced claim appears here.",
    sources: [{ id: "source-3", claimText: "The sourced claim appears here.", name: "Primary record", publisher: "Archive", url: "https://example.test/source-3" }]
  });
  const plan = runMediaPlan({
    ...base,
    preflight: fx.preflight,
    durationMs: 3000,
    allocations: [
      { id: "a1", startMs: 0, endMs: 1000, intent: "reviewed media", mustShow: [], mustAvoid: [], evidenceIds: [], visualKind: "primary" },
      { id: "a2", startMs: 1000, endMs: 2000, intent: "designed scene", mustShow: [], mustAvoid: [], evidenceIds: [], visualKind: "primary" },
      { id: "a3", startMs: 2000, endMs: 3000, intent: "sourced evidence card", mustShow: [], mustAvoid: [], evidenceIds: ["source-3"], visualKind: "primary" }
    ],
    terminalSelections: [
      { name: "beat-2-designed", allocationId: "a2", tier: "designed-scene", outcome: "designed-selected", treatmentId: "designed-scene", assetClass: "designed-html" },
      { name: "beat-3-evidence-card", allocationId: "a3", tier: "evidence-card", outcome: "designed-selected", treatmentId: "evidence-card", assignmentResolution: "evidence-card", evidenceCardSpec, evidenceCardSpecSha256: evidenceCardSpec.specSha256 }
    ]
  });
  assert.equal(plan.status, "succeeded", JSON.stringify(plan.errors || []));
  const applied = runApplySelections({ ...base, plan, review: fx.s15, candidates: fx.s12 });
  assert.equal(applied.status, "succeeded", JSON.stringify(applied.errors || []));
  assert.deepEqual(applied.manifest.selections.map(row => row.allocationId).sort(), ["a1", "a2", "a3"]);
  const designed = applied.manifest.selections.find(row => row.allocationId === "a2");
  assert.equal(designed.reviewDecision, "planned-terminal");
  assert.equal(designed.fillRung, "catalog-treatment");
  const card = applied.manifest.selections.find(row => row.allocationId === "a3");
  assert.equal(card.reviewDecision, "planned-terminal");
  assert.equal(card.fillRung, "evidence-card");
  assert.equal(card.evidenceCardSpecSha256, evidenceCardSpec.specSha256);
});

test("S16 refuses a stale S09 evidence-card terminal hash", async () => {
  const fx = await fixture();
  const evidenceCardSpec = createEvidenceCardSpec({
    episode: EPISODE,
    beatId: "beat-2",
    scriptBeatId: "beat-2",
    allocationId: "a2",
    timelineStartSec: 1,
    timelineEndSec: 2,
    claimText: "The sourced claim appears here.",
    sources: [{ id: "source-2", claimText: "The sourced claim appears here.", name: "Primary record", publisher: "Archive", url: "https://example.test/source-2" }]
  });
  const plan = runMediaPlan({
    ...base,
    preflight: fx.preflight,
    durationMs: 2000,
    allocations: [
      { id: "a1", startMs: 0, endMs: 1000, intent: "reviewed media", mustShow: [], mustAvoid: [], evidenceIds: [], visualKind: "primary" },
      { id: "a2", startMs: 1000, endMs: 2000, intent: "sourced evidence card", mustShow: [], mustAvoid: [], evidenceIds: ["source-2"], visualKind: "primary" }
    ],
    terminalSelections: [{ name: "beat-2-evidence-card", allocationId: "a2", tier: "evidence-card", outcome: "designed-selected", treatmentId: "evidence-card", assignmentResolution: "evidence-card", evidenceCardSpec, evidenceCardSpecSha256: "f".repeat(64) }]
  });
  assert.equal(plan.status, "succeeded", JSON.stringify(plan.errors || []));
  const applied = runApplySelections({ ...base, plan, review: fx.s15, candidates: fx.s12 });
  assert.equal(applied.status, "blocked");
  assert.equal(applied.reason, "invalid_plan_terminal_selection");
});

test("S16 mapper rejects malformed history manifest evidence", async () => {
  const fx = await fixture();
  writeJson(fx.root, "assets/history/history_manifest.json", { schemaVersion: 2, assets: [{ candidateId: "c1" }] });
  await rejectsEvidence(() => mapS16(context(fx.root, { S09: fx.plan, S12: fx.s12, S15: fx.s15 })));
});
