import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createS15RecoveryContinuation, validateS15RecoveryManifestIdentity} from "./lib/s15_recovery_continuation.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "s15-typed-frontier-projection-"));
const batchHash = "b".repeat(64);
const episode = ["EP", "002"].join("");
const jobId = "typed-frontier-projection-job";
const write = (relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
};
const artifact = (relative, content) => {
  write(relative, content);
  return crypto.createHash("sha256").update(content).digest("hex");
};

const imagePath = "assets/history/_review/previews/image.jpg";
const videoPath = "assets/history/_review/strips/action.jpg";
const imageSha = artifact(imagePath, "image-artifact");
const videoSha = artifact(videoPath, "video-artifact");
write("assets/history/_review/candidates.json", {
  schemaVersion: 2,
  episode,
  batchHash,
  items: {
    image_allocation: {
      mediaType: "image",
      candidates: [{id: "img:one", mediaType: "image", localPreview: imagePath, reviewEvidence: {batchHash, artifactSha256: imageSha}}],
    },
    action_allocation: {
      mediaType: "video",
      candidates: [{id: "vid:one", mediaType: "video", localStrip: videoPath, reviewEvidence: {batchHash, artifactSha256: videoSha}}],
    },
  },
});
const gaps = {
  episode,
  batchHash,
  gaps: [
    {name: "image_allocation", classification: "review_not_completed"},
    {name: "action_allocation", classification: "video_action_window_missing", reason: "ACTION_WINDOW_MISSING"},
    {name: "assignment_gap", classification: "global_assignment_conflict"},
    {name: "assignment_window_collision", classification: "global_assignment_conflict", reason: "model's usable window (4.500s) does not cover the full 4.900s timeline allocation"},
    {name: "semantic_gap", classification: "semantic-gap"},
  ],
};
write("assets/history/_review/shortlist_gaps.json", gaps);
write("assets/history/_review/typed_review_gap_recovery.json", {
  schemaVersion: 1,
  episode,
  batchHash,
  queues: {
    ambiguousReview: [{name: "image_allocation", normalizedReason: "REVIEW_NOT_COMPLETED", mediaType: "image", shortlistCandidateIds: ["img:one"]}],
    actionWindow: [{name: "action_allocation", normalizedReason: "ACTION_WINDOW_MISSING", mediaType: "video", shortlistCandidateIds: ["vid:one"]}],
  },
  workOrders: {frontierToken: "s15-frontier-old-token"},
});
const gapSha256 = crypto.createHash("sha256").update(fs.readFileSync(path.join(root, "assets/history/_review/shortlist_gaps.json"))).digest("hex");
const common = {root, episode, jobId, expectedBatchHash: batchHash, expectedGapSha256: gapSha256};
const inferenceProjection = {
  ambiguousReview: [{name: "image_allocation", normalizedReason: "REVIEW_NOT_COMPLETED", mediaType: "image", shortlistCandidateIds: ["img:one"]}],
  actionWindow: [{name: "action_allocation", normalizedReason: "ACTION_WINDOW_MISSING", mediaType: "video", shortlistCandidateIds: ["vid:one"]}],
};

// Default/no-projection behavior remains strict: it cannot silently omit the
// durable non-inference gaps from a legacy full-frontier continuation.
assert.throws(
  () => createS15RecoveryContinuation({...common, tokenFactory: () => "s15-strict-default-token"}),
  /cover the current gap frontier exactly/,
);

const projected = createS15RecoveryContinuation({
  ...common,
  tokenFactory: () => "s15-exact-projected-token",
  typedQueues: inferenceProjection,
});
assert.deepEqual(projected.manifest.queues.ambiguousReview.map(row => row.name), ["image_allocation"]);
assert.deepEqual(projected.manifest.queues.actionWindow.map(row => row.name), ["action_allocation"]);
assert.equal(projected.manifest.queues.ambiguousReview.some(row => row.name === "assignment_gap"), false);
assert.equal(projected.manifest.queues.actionWindow.some(row => row.name === "semantic_gap"), false);

// The supervisor may pass its complete typed taxonomy. Non-inference queues are
// accepted as projection metadata but never become provider-bound units.
const fullProjection = {
  ...inferenceProjection,
  assignmentConflict: [{name: "assignment_gap"}, {name: "assignment_window_collision"}],
  semantic: [{name: "semantic_gap"}],
};
const full = createS15RecoveryContinuation({...common, tokenFactory: () => "s15-full-projection-token", typedQueues: fullProjection});
assert.equal(full.manifest.queues.ambiguousReview.length + full.manifest.queues.actionWindow.length, 2);
assert.equal(JSON.stringify(full.manifest.queues).includes("assignment_gap"), false);
assert.equal(JSON.stringify(full.manifest.queues).includes("semantic_gap"), false);

// An exact supervisor projection may be compiled immediately after a materialization
// boundary, before the legacy typed-recovery receipt exists. The current gap file plus the
// explicit projection are sufficient; do not force a stale/absent prior receipt into the DAG.
fs.rmSync(path.join(root, "assets/history/_review/typed_review_gap_recovery.json"));
const projectedWithoutPrior = createS15RecoveryContinuation({
  ...common,
  tokenFactory: () => "s15-explicit-without-prior-token",
  typedQueues: inferenceProjection,
});
assert.equal(projectedWithoutPrior.manifest.source.priorRecovery, undefined);

// A source-document allocation must bind to the same image-semantic continuation even when
// the typed projection itself already uses the normalized image review modality.
const candidatesWithDocument = JSON.parse(fs.readFileSync(path.join(root, "assets/history/_review/candidates.json"), "utf8"));
candidatesWithDocument.items.image_allocation.mediaType = "document";
candidatesWithDocument.items.image_allocation.candidates[0].mediaType = "document";
fs.writeFileSync(path.join(root, "assets/history/_review/candidates.json"), `${JSON.stringify(candidatesWithDocument, null, 2)}\n`);
const documentProjection = createS15RecoveryContinuation({
  ...common,
  tokenFactory: () => "s15-document-preview-token",
  typedQueues: {
    ...inferenceProjection,
    ambiguousReview: [{...inferenceProjection.ambiguousReview[0], mediaType: "document"}],
  },
});
assert.equal(documentProjection.manifest.queues.ambiguousReview[0].mediaType, "image");
assert.equal(validateS15RecoveryManifestIdentity({root, job: {episode}, manifest: documentProjection.manifest}).ok, true,
  "document source and image review modality must derive one stable continuation identity");

// A sealed dispatch summary may be narrower than the current broad gap document, but
// only when every exact summary unit is represented and the seal is explicit. This is
// the restart/rebind path for a previously sealed S15 continuation; it must never be
// available to an ordinary projection.
const sealedSubset = createS15RecoveryContinuation({
  ...common,
  tokenFactory: () => "s15-sealed-subset-token",
  typedQueues: inferenceProjection,
  exactFrontier: {
    summaryPath: "build/runtime/maintenance/s15_exact_dispatch_summary.json",
    summarySha256: "c".repeat(64),
    summary: {
      status: "read-only-plan",
      stage: "S15",
      batchHash,
      units: [
        {candidateId: "img:one", artifactHash: imageSha, reviewContract: "s15-image-semantic-v1:test", capability: "image-semantic", allocationIds: ["image_allocation"]},
        {candidateId: "vid:one", artifactHash: videoSha, reviewContract: "gemini-live-temporal-review-v1:test", capability: "temporal-video-review", allocationIds: ["action_allocation"]},
      ],
    },
  },
});
assert.equal(sealedSubset.manifest.exactFrontier.kind, "s15-exact-dispatch-summary-seal-v1");
assert.equal(sealedSubset.manifest.exactFrontier.pairCount, 2);
assert.deepEqual(sealedSubset.manifest.exactFrontier.allocationIds, ["action_allocation", "image_allocation"]);
assert.throws(() => createS15RecoveryContinuation({
  ...common,
  tokenFactory: () => "s15-sealed-incomplete-token",
  typedQueues: {ambiguousReview: inferenceProjection.ambiguousReview, actionWindow: []},
  exactFrontier: {
    summary: {
      status: "read-only-plan",
      stage: "S15",
      batchHash,
      units: [
        {candidateId: "img:one", artifactHash: imageSha, reviewContract: "s15-image-semantic-v1:test", capability: "image-semantic", allocationIds: ["image_allocation"]},
        {candidateId: "vid:one", artifactHash: videoSha, reviewContract: "gemini-live-temporal-review-v1:test", capability: "temporal-video-review", allocationIds: ["action_allocation"]},
      ],
    },
  },
}), /does not cover the sealed dispatch summary exactly/);

// The later targeted-frontier-consumed supervisor branch must call the
// continuation compiler with the live projection and hash-bound successor
// identity. Guard against reverting to the stale receipt/default queue path.
const supervisorSource = fs.readFileSync(path.join(process.cwd(), "build", "tools", "lib", "autopilot_supervisor.mjs"), "utf8");
const targetedBranch = supervisorSource.slice(supervisorSource.indexOf("const boundedTargetedFrontierConsumed"));
const continuationCallStart = targetedBranch.indexOf("continuation = writeS15RecoveryContinuation({");
assert.ok(continuationCallStart >= 0, "targeted frontier branch compiles a continuation");
const continuationCallEnd = targetedBranch.indexOf("});", continuationCallStart);
const continuationCall = targetedBranch.slice(continuationCallStart, continuationCallEnd + 3);
assert.match(continuationCall, /manifestPath:\s*successorManifestPath/);
assert.match(continuationCall, /expectedGapSha256:\s*currentGapSha256/);
assert.match(continuationCall, /typedQueues/);
assert.doesNotMatch(continuationCall, /expectedGapSha256:\s*null/);
assert.match(targetedBranch, /const exactS15ContinuationActive = terminalRecovery\?\.reason === S15_EXACT_CONTINUATION_REASON/);
assert.match(targetedBranch, /qualityGapFile && !exactS15ContinuationActive/,
  "an exact continuation cannot rebuild its sealed frontier from the broad quality-gap document");
assert.match(supervisorSource, /qualityGapMeta && !exactS15ContinuationActive/,
  "exact continuation failures bypass ordinary adaptive quality-gap widening");

assert.throws(
  () => createS15RecoveryContinuation({...common, tokenFactory: () => "s15-missing-inference-token", typedQueues: {ambiguousReview: inferenceProjection.ambiguousReview, actionWindow: []}}),
  /cover the current inference gaps exactly/,
);
assert.throws(
  () => createS15RecoveryContinuation({...common, tokenFactory: () => "s15-foreign-queue-token", typedQueues: {...inferenceProjection, assignmentConflict: [{name: "foreign_gap"}]}}),
  /foreign allocation/,
);
assert.throws(
  () => createS15RecoveryContinuation({...common, tokenFactory: () => "s15-unknown-queue-token", typedQueues: {...inferenceProjection, unexpected: []}}),
  /unknown queue/,
);
assert.throws(
  () => createS15RecoveryContinuation({...common, tokenFactory: () => "s15-duplicate-queue-token", typedQueues: {...inferenceProjection, assignmentConflict: [{name: "image_allocation"}]}}),
  /duplicate allocation|queue classification mismatch/,
);

// Reconciliation may remove an exact unit from the broad quality-gap projection
// before the continuation is restarted.  The sealed summary remains the only
// permitted provider frontier; its two exact allocations must still compile,
// while a name present in neither source remains foreign.
{
  const candidatesFile = path.join(root, "assets/history/_review/candidates.json");
  const currentCandidates = JSON.parse(fs.readFileSync(candidatesFile, "utf8"));
  currentCandidates.items.image_exact_allocation = {
    mediaType: "image",
    candidates: [{id: "img:exact", mediaType: "image", localPreview: imagePath, reviewEvidence: {batchHash, artifactSha256: imageSha}}],
  };
  currentCandidates.items.action_exact_allocation = {
    mediaType: "video",
    candidates: [{id: "vid:exact", mediaType: "video", localStrip: videoPath, reviewEvidence: {batchHash, artifactSha256: videoSha}}],
  };
  write("assets/history/_review/candidates.json", currentCandidates);
  write("assets/history/_review/shortlist_gaps.json", {
    episode,
    batchHash,
    gaps: [
      {name: "assignment_gap", classification: "global_assignment_conflict"},
      {name: "semantic_gap", classification: "semantic-gap"},
    ],
  });
  const exactOnlyProjection = {
    ambiguousReview: [{name: "image_exact_allocation", normalizedReason: "REVIEW_NOT_COMPLETED", mediaType: "image", shortlistCandidateIds: ["img:exact"]}],
    actionWindow: [{name: "action_exact_allocation", normalizedReason: "ACTION_WINDOW_MISSING", mediaType: "video", shortlistCandidateIds: ["vid:exact"]}],
  };
  const exactOnlyFrontier = {
    summaryPath: "build/runtime/maintenance/s15_exact_dispatch_summary.json",
    summarySha256: "d".repeat(64),
    summary: {
      status: "read-only-plan",
      stage: "S15",
      batchHash,
      units: [
        {candidateId: "img:exact", artifactHash: imageSha, reviewContract: "s15-image-semantic-v1:test", capability: "image-semantic", modality: "image", allocationIds: ["image_exact_allocation"]},
        {candidateId: "vid:exact", artifactHash: videoSha, reviewContract: "gemini-live-temporal-review-v1:test", capability: "temporal-video-review", modality: "video", allocationIds: ["action_exact_allocation"]},
      ],
    },
  };
  const exactOnly = createS15RecoveryContinuation({
    ...common,
    expectedGapSha256: null,
    tokenFactory: () => "s15-exact-only-frontier-token",
    typedQueues: exactOnlyProjection,
    exactFrontier: exactOnlyFrontier,
  });
  assert.equal(exactOnly.manifest.frontier.pairCount, 2, "sealed exact units absent from broad gaps remain the only provider frontier");
  assert.deepEqual(exactOnly.manifest.exactFrontier.allocationIds, ["action_exact_allocation", "image_exact_allocation"]);
  assert.throws(
    () => createS15RecoveryContinuation({
      ...common,
      expectedGapSha256: null,
      tokenFactory: () => "s15-exact-only-foreign-token",
      typedQueues: {...exactOnlyProjection, assignmentConflict: [{name: "foreign_exact_allocation"}]},
      exactFrontier: exactOnlyFrontier,
    }),
    /foreign allocation/,
    "exact continuation rejects names absent from both the broad and sealed frontiers",
  );
}

// A video review_not_completed gap with durable usable-window evidence is normalized by
// the supervisor to ACTION_WINDOW_MISSING. The continuation validator must honor that
// explicit normalizedReason instead of re-deriving ambiguousReview from the raw gap.
write("assets/history/_review/shortlist_gaps.json", {
  episode,
  batchHash,
  gaps: [{
    name: "action_allocation",
    classification: "review_not_completed",
    reason: "model usable window (1.759s) does not cover the full 2.689s timeline allocation",
  }],
});
const normalizedWindow = createS15RecoveryContinuation({
  ...common,
  expectedGapSha256: null,
  tokenFactory: () => "s15-normalized-action-window-token",
  typedQueues: {
    ambiguousReview: [],
    actionWindow: [{name: "action_allocation", normalizedReason: "ACTION_WINDOW_MISSING", mediaType: "video", shortlistCandidateIds: ["vid:one"]}],
  },
});
assert.deepEqual(normalizedWindow.manifest.queues.actionWindow.map(row => row.name), ["action_allocation"], "explicit normalized action-window reason survives continuation validation");
assert.equal(normalizedWindow.manifest.queues.ambiguousReview.length, 0, "normalized action-window row is not misclassified as ambiguous review");

fs.rmSync(root, {recursive: true, force: true});
console.log("test_s15_typed_frontier_projection: PASS (mixed gaps, exact inference subset, taxonomy metadata, fail-closed foreign/extra rows)");
