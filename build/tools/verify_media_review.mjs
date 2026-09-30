#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {readJson as readSharedJson, renameWithRetry} from "./lib/files.mjs";
import {validateSelection, scoreCandidate, MAX_ASSET_REUSE, MIN_REUSE_GAP, SHORTLIST_MAX_LIKELY_MISS, reuseAllowed, spacingAllowed} from "./lib/review.mjs";
import {loadScriptBeatIndex, reviewRequirementsForBeat, assessVisualMix, resolveVisualMixTargets} from "./lib/media_role_policy.mjs";
import {validateTreatmentLadderReceipt} from "./lib/terminal_review_recovery.mjs";
import {validateExhaustionAttestation} from "./lib/sourcing_policy.mjs";
import {model3dReviewArtifact} from "./lib/model3d_asset_class.mjs";
import {recipeAwareHashStatus} from "./lib/disk_budget.mjs";
import {buildTreatmentLadderIdentityRows, stableTreatmentLadderIdentity} from "./lib/treatment_ladder_identity.mjs";
import {TREATMENT_LADDER_STATUS} from "./lib/treatment_ladder_vocabulary.mjs";
import {validateMissShortlistContract} from "./lib/miss_shortlist_contract.mjs";

const ROOT = process.cwd();
const REVIEW = path.join(ROOT, "assets", "history", "_review");
const CANDIDATES = path.join(REVIEW, "candidates.json");
const SELECTIONS = path.join(REVIEW, "selections.json");
const MISSES = path.join(REVIEW, "misses.json");
const SHORTLIST = path.join(REVIEW, "shortlist.json");
const GAPS = path.join(REVIEW, "shortlist_gaps.json");
const TREATMENT_LADDER = path.join(REVIEW, "treatment_ladder_receipt.json");
const OUT = path.join(REVIEW, "review_attestation.json");
const read = readSharedJson;
const readOptional = (file, fallback = {}) => { try { return read(file); } catch { return fallback; } };
const sha = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const substantive = (input, length) => typeof input === "string" && input.trim().length >= length;

verifyGateIntegrity("verify_media_review.mjs");
for (const file of [CANDIDATES, SELECTIONS]) if (!fs.existsSync(file)) throw new Error(`review input missing: ${path.relative(ROOT, file)}`);
const sheet = read(CANDIDATES), rawCandidateDoc = structuredClone(sheet), selectionDoc = read(SELECTIONS);
const activePlan = read(path.join(ROOT, "build", "media_plan.json"));
const planItemByName = new Map((activePlan?.items || []).map(item => [item.name, item]));
const s06BeatById = loadScriptBeatIndex(ROOT, sheet.episode);
for (const [name, record] of Object.entries(sheet.items || {})) {
  const planned = planItemByName.get(name) || {};
  const scriptBeatId = String(record.scriptBeatId || planned.scriptBeatId || "");
  sheet.items[name] = reviewRequirementsForBeat({...planned, ...record, scriptBeatId}, s06BeatById.get(scriptBeatId) || {});
}
const runId = String(process.env.STAGE_RUN_ID || ""), agent = String(process.env.PRODUCTION_AGENT || "unknown").toLowerCase();
<<<<<<< ours
=======
if (process.env.W181_SHADOW_ONLY === "1") {
  const markerFile = path.join(ROOT, ".shadow-channel.json");
  const shadowPath = path.resolve(ROOT).replaceAll("\\", "/");
  if (!fs.existsSync(markerFile) || !/\/\.tmp\/shadow\//i.test(`${shadowPath}/`)) throw new Error("W181 shadow S15 requires a marked copied channel under .tmp/shadow");
  const marker = read(markerFile);
  const shadow = selectionDoc.shadowOnlyReview;
  const visualAssignments = selectionDoc.shadowOnlyVisualAssignments;
  const receipt = readOptional(TREATMENT_LADDER, null);
  const expectedIds = [...new Set((activePlan.items || []).filter(row => row.lane === "visual-primary").map(row => String(row.allocationId || "")).filter(Boolean))].sort();
  const actualIds = (Array.isArray(visualAssignments) ? visualAssignments : []).map(row => String(row?.allocationId || ""));
  if (marker.kind !== "copied-channel-state" || marker.mediaBytesCopied !== false || marker.orderId !== "W181-S16-S18-FINISH" || String(marker.episode || "").toUpperCase() !== String(sheet.episode || "").toUpperCase()) throw new Error("W181 shadow S15 marker does not authorize this copied episode");
  if (selectionDoc.assignmentState?.status !== "COMPLETE" || Object.keys(selectionDoc.assignmentState?.provisionalSelections || {}).length || Number(selectionDoc.assignmentState?.finalSelections) !== Object.keys(selectionDoc.items || {}).length || (selectionDoc.assignmentState?.unresolved || []).length) throw new Error("W181 shadow S15 requires all queued media reviews to finish before its final assignment attestation");
  const priorTopicPoolReviews = Number(shadow?.priorTopicPoolReviews);
  const observedTopicPoolPassRate = Number(shadow?.observedTopicPoolPassRate);
  const passRateSource = String(shadow?.passRateSource || "");
  const validObservedPassRate = Number.isInteger(priorTopicPoolReviews) && priorTopicPoolReviews >= 0 &&
    observedTopicPoolPassRate >= 0 && observedTopicPoolPassRate <= 1 &&
    (priorTopicPoolReviews > 0 ? passRateSource === "current-hash-bound-topic-pool-verdicts"
      : passRateSource === "no-current-hash-bound-topic-pool-verdicts-default-zero" && observedTopicPoolPassRate === 0);
  if (!shadow || shadow.orderId !== marker.orderId || shadow.providerCalls !== 0 || !validObservedPassRate) throw new Error("W181 shadow S15 summary is missing its observed-rate/provider-free binding");
  if (!receipt || !Array.isArray(receipt.outcomes) || receipt.resultingBatchHash !== sheet.batchHash || actualIds.length !== expectedIds.length || new Set(actualIds).size !== actualIds.length || expectedIds.some(id => !actualIds.includes(id))) throw new Error("W181 shadow S15 assignment does not cover the exact current visual allocation set");
  if (visualAssignments.some(row => row.status !== "resolved" || !row.selectedRung || !row.outcome)) throw new Error("W181 shadow S15 cannot pass a pending, provisional, blocked, or held assignment");
  const stubs = Object.values(selectionDoc.candidateVerdicts || {}).flat().filter(row => row?.shadowOnly === true);
  if (stubs.length !== Number(shadow.syntheticVerdictCount) || stubs.some(row => !/^[a-f0-9]{64}$/i.test(String(row.contentHash || "")) || row.passesTolerance !== (row.deterministicPass === true))) throw new Error("W181 shadow S15 verdict stubs are incomplete or not hash-bound");
  if (receipt.outcomes.length !== visualAssignments.length || receipt.outcomes.some(row => row.status !== "resolved")) throw new Error("W181 shadow ladder receipt still contains nonterminal outcomes");
  const rungCounts = {};
  for (const row of visualAssignments) rungCounts[row.selectedRung] = (rungCounts[row.selectedRung] || 0) + 1;
  const movingFootageShare = visualAssignments.length ? visualAssignments.filter(row => row.outcome === "reviewed-footage").length / visualAssignments.length : 0;
  const terminalMissCount = Object.values(sheet.items || {}).filter(record => record.outcome === "documented-miss").length;
  const output = {
    schemaVersion: 2,
    batchHash: sheet.batchHash,
    candidateFile: path.relative(ROOT, CANDIDATES), candidateFileSha256: sha(CANDIDATES),
    candidateProducerAgent: sheet.producerAgent, candidateProducerRunId: sheet.producerRunId,
    selectionFile: path.relative(ROOT, SELECTIONS), selectionFileSha256: sha(SELECTIONS),
    reviewerAgent: "w181-shadow-deterministic", reviewerRunId: runId || `w181-shadow-${process.pid}`,
    reviewerRole: "independent-media-critic", draftReviewerRunId: "w181-shadow-deterministic-stubs", draftReviewerModels: ["deterministic-shadow-stub"],
    selectedCount: Object.keys(selectionDoc.items || {}).length, unresolvedCount: 0, unresolvedBeatIds: [],
    missCount: terminalMissCount, completionState: terminalMissCount ? "COMPLETE_WITH_TERMINAL_MISSES" : "COMPLETE", reviewedAt: new Date().toISOString(),
    shadowOnly: true, orderId: marker.orderId, shadowReview: shadow,
    treatmentLadder: {receiptSha256: receipt.receiptSha256, allocationCount: visualAssignments.length, rungCounts, movingFootageShare, visualMixStatus: "shadow-only", visualAssignments},
    visualAssignments,
  };
  fs.writeFileSync(OUT, `${JSON.stringify(output, null, 2)}\n`);
  console.log(`W181 SHADOW S15 ATTESTED ${sheet.batchHash}: ${visualAssignments.length} synthetic, terminal visual assignments; provider calls=0`);
  process.exit(0);
}
>>>>>>> theirs
if (!runId || !sheet.producerRunId || runId === sheet.producerRunId) throw new Error("independent review must run in a new machine-issued stage, separate from candidate generation");
if (selectionDoc.batchHash !== sheet.batchHash || selectionDoc.reviewerRole !== "independent-media-critic" || !selectionDoc.items) throw new Error("selections must bind to the current batch and declare independent-media-critic");
const assignment = selectionDoc.assignmentState;
const assignmentStatus = assignment?.status;
const partialAssignment = assignmentStatus === "INCOMPLETE";
const completeAssignment = assignmentStatus === "COMPLETE";
if (!assignment || assignment.candidateBatchHash !== sheet.batchHash || (!partialAssignment && !completeAssignment)) {
  throw new Error("selections must carry a current COMPLETE or INCOMPLETE assignment state");
}
if (completeAssignment && (Object.keys(assignment.provisionalSelections || {}).length || Number(assignment.finalSelections) !== Object.keys(selectionDoc.items).length)) {
  throw new Error("complete selections carry provisional rows or a final-selection count mismatch");
}
if (partialAssignment && Object.keys(selectionDoc.items).length) {
  throw new Error("incomplete assignments must keep provisional selections outside selections.items so apply cannot consume them");
}
// A partial review is a durable, independently inspectable evidence checkpoint.  It is deliberately
// not a completion claim: recovery/census/apply validators require completionState=COMPLETE* and
// fetch_history_media.mjs rejects every provisional row.  The verifier may therefore validate the
// subset without throwing away the exact unresolved beat set that still needs sourcing/review.
const reviewedItems = completeAssignment ? selectionDoc.items : (assignment.provisionalSelections || {});
const selectedPlanNames = Object.entries(sheet.items || {}).filter(([, record]) => record.outcome === "selected").map(([name]) => name);
if (partialAssignment) {
  const provisionalNames = Object.keys(reviewedItems);
  const unresolvedNames = Array.isArray(assignment.unresolved) ? assignment.unresolved.map(String) : [];
  const all = [...provisionalNames, ...unresolvedNames];
  const duplicates = all.filter((name, index) => all.indexOf(name) !== index);
  const missing = selectedPlanNames.filter(name => !provisionalNames.includes(name) && !unresolvedNames.includes(name));
  const foreign = all.filter(name => !selectedPlanNames.includes(name));
  if (duplicates.length) throw new Error(`partial assignment overlaps resolved/unresolved beats: ${[...new Set(duplicates)].join(", ")}`);
  if (missing.length) throw new Error(`partial assignment omits selected beats: ${missing.join(", ")}`);
  if (foreign.length) throw new Error(`partial assignment names non-selected or unknown beats: ${[...new Set(foreign)].join(", ")}`);
  const details = assignment.unresolvedDetails && typeof assignment.unresolvedDetails === "object" ? assignment.unresolvedDetails : {};
  const allowedReasons = new Set(["provider_coverage_incomplete", "provider_deferred", "provider_unavailable", "semantic_exhausted", "reuse_conflict", "global_assignment_conflict", "source_required", "terminal_miss_candidate", "review_failed", "review_not_completed", "evidence_required"]);
  for (const name of unresolvedNames) {
    const row = details[name];
    if (!row || !allowedReasons.has(String(row.reason)) || String(row.detail || "").trim().length < 8) {
      throw new Error(`partial assignment unresolved beat ${name} lacks a typed substantive reason`);
    }
  }
  const coverage = assignment.coverage;
  if (!coverage || Number(coverage.total) !== selectedPlanNames.length || Number(coverage.resolved) !== provisionalNames.length || Number(coverage.unresolved) !== unresolvedNames.length) {
    throw new Error("partial assignment coverage counts do not match resolved plus unresolved selected beats");
  }
}
// TWO SEPARATIONS, NOT ONE (2026-08-07). The check above proves THIS verification stage is separate
// from candidate production. It said nothing about the stage that actually drafted the verdicts:
// selections.json declared the role "independent-media-critic" and carried no run id, so a draft
// written inside the producer's own stage would have passed here on the strength of a self-applied
// label. The drafting reviewer now records its run id and the models that decided; verify them, and
// refuse an unattributed selections file outright rather than accepting the claim.
if (!selectionDoc.reviewerRunId || !selectionDoc.candidateProducerRunId) throw new Error("selections carry no reviewerRunId/candidateProducerRunId -- the drafting reviewer's independence is unevidenced, and an unevidenced claim is not a claim");
if (selectionDoc.reviewerRunId === selectionDoc.candidateProducerRunId) throw new Error(`selections were drafted in the same stage that produced the candidates (${selectionDoc.reviewerRunId}) -- a reviewer cannot be its own producer`);
if (selectionDoc.candidateProducerRunId !== sheet.producerRunId) throw new Error(`selections were drafted against candidates from run ${selectionDoc.candidateProducerRunId}, but the current candidate sheet is from ${sheet.producerRunId} -- this review does not describe the media being verified`);
if (selectionDoc.reviewerRunId === runId) throw new Error(`this verification stage (${runId}) is the stage that drafted the selections -- verification must be independent of the draft as well as of production`);
if (!Array.isArray(selectionDoc.reviewerModels) || !selectionDoc.reviewerModels.length) throw new Error("selections record no reviewerModels -- which model actually judged the media is part of the evidence, not an optional detail");

const missRecords = Object.entries(sheet.items || {}).filter(([, record]) => record.outcome === "documented-miss");
if (missRecords.length) for (const file of [MISSES, SHORTLIST]) if (!fs.existsSync(file)) throw new Error(`documented miss review input missing: ${path.relative(ROOT, file)}`);
const missDoc = missRecords.length ? read(MISSES) : {items: {}}, shortlistDoc = missRecords.length ? read(SHORTLIST) : {items: {}};
if (missRecords.length && (missDoc.batchHash !== sheet.batchHash || shortlistDoc.batchHash !== sheet.batchHash || missDoc.reviewerRole !== "independent-media-critic")) throw new Error("misses and shortlist must bind the current batch and declare independent-media-critic");
const errors = [];
if (missRecords.length) {
  const expectedNames = missRecords.map(([name]) => name).sort();
  const contractedNames = Object.keys(shortlistDoc.missShortlistContract?.allocations || {}).sort();
  if (JSON.stringify(contractedNames) !== JSON.stringify(expectedNames)) errors.push("miss shortlist contract coverage differs from current documented-miss allocations");
}

const selectionProofByName = new Map();
let treatmentLadderSummary = null;
// 2026-07-18 (gate-reapproved): hard cap on a SELECTED item's shortlist size. Documented misses
// now use the separate top-five-plus-bound-topic-pool contract below, but a selected item's
// shortlist had no such bound -- only a log-message asking the agent nicely not to pad it. This
// project already hit a real slow --strips run this session from a padded shortlist. --strips
// materializes (downloads + hashes + ffmpeg) every ID listed, so an unbounded shortlist is an
// unbounded amount of wasted work, not just a style nit.
// RAISED 5->7 (2026-07-31, gate-reapproved, user-directed "best and repeatable episode to
// episode"): this cap was silently dormant for every episode until now -- it only activates when
// shortlistDoc is the REAL file, which only happens once a batch has at least one documented-miss
// item (otherwise shortlistDoc defaults to {items:{}} and shortlistForName is always undefined).
// The first episode to reach real documented-miss items exposed that author_stock_shortlist.mjs's
// own widened limit (6 normal, 7 likely-miss, raised same day specifically to fix a recurring
// real attrition failure -- see that file's "ATTRITION BUFFER" comment) already exceeds 5 on
// every ordinary item, not just miss ones. Shrinking the shortlist back to 5 would silently
// re-break the attrition floor this project already confirmed live (85/159 reviewed items failing
// "record at least 3 comparative rejected candidates" with a 4-wide shortlist). Raising the cap to
// match the producer's actual intentional width -- instead of shrinking the producer to match a
// cap that was never validated against real attrition data -- is the repeatable fix: it holds for
// every future episode's shortlist sizing without the two files drifting apart again.
// 2026-08-06: no longer a local literal. The cap and the producer's own width are now the SAME
// imported constant (lib/review.mjs), so the drift documented above cannot recur silently.
const SELECTED_SHORTLIST_MAX = SHORTLIST_MAX_LIKELY_MISS;
const selectedCandidateOwners = new Map();
const selectedContentOwners = new Map();
// REUSE SPACING (2026-07-31, user-directed): "spaced out adequately so that they arent back to
// back". position = this beat's index in candidates.json's authored order, the same order
// author_stock_shortlist.mjs and llm_review_media.mjs walk -- owners carry it so spacingAllowed can
// enforce MIN_REUSE_GAP here, the authoritative hard gate, not just upstream best-effort.
const beatPosition = new Map(Object.keys(sheet.items || {}).map((name, i) => [name, i]));
const ownerName = (o) => (typeof o === "string" ? o : o?.name);
// CROSS-BATCH UNIQUENESS (2026-07-26). These two maps used to start EMPTY on every invocation and be
// filled only from the current selections.json, which is bound to a single batchHash. A pick made in an
// EARLIER batch was therefore invisible here, and LESSONS.md:23's "diff the picks before finalizing"
// stayed procedural advice that was never enforced in code. It recurred: EP001 shipped 18 duplicate
// assets, including the #1 and #10 hero cards displaying the identical photograph. Seed both maps from
// the durable manifest so a later batch cannot re-pick an earlier batch's asset.
//   - id map catches the same candidate chosen twice.
//   - content map catches byte-identical files saved under DIFFERENT names, which is what blinded the
//     scene-repeat gate (it keys on media.file, so two names looked like two distinct shots).
// Rows for allocations being re-reviewed in THIS batch are skipped: re-sourcing an allocation must not
// collide with the row it is replacing.
const HISTORY_MANIFEST = path.join(ROOT, "assets", "history", "history_manifest.json");
if (fs.existsSync(HISTORY_MANIFEST)) {
  let manifestDoc;
  try { manifestDoc = read(HISTORY_MANIFEST); }
  catch (error) { throw new Error(`cross-batch uniqueness cannot be checked: unreadable assets/history/history_manifest.json (${error.message}); fix or remove it rather than sourcing without the duplicate check`); }
  const rows = Array.isArray(manifestDoc) ? manifestDoc : Array.isArray(manifestDoc.assets) ? manifestDoc.assets : null;
  if (!rows) throw new Error("cross-batch uniqueness cannot be checked: unsupported history_manifest.json shape (expected an array or {assets:[]})");
  const beingReplaced = new Set(Object.keys(reviewedItems || {}));
  for (const row of rows) {
    const owner = String(row?.name || "");
    if (!owner || beingReplaced.has(owner)) continue;
    const ownerLabel = `${owner} (earlier batch)`;
    if (row.candidateId) selectedCandidateOwners.set(row.candidateId, [...(selectedCandidateOwners.get(row.candidateId) || []), ownerLabel]);
    if (row.fileSha256) selectedContentOwners.set(row.fileSha256, [...(selectedContentOwners.get(row.fileSha256) || []), ownerLabel]);
  }
}
for (const [name, selection] of Object.entries(reviewedItems)) {
  if (partialAssignment && selection?.selectionState !== "PROVISIONALLY_SELECTED") errors.push(`${name}: partial review row must be explicitly PROVISIONALLY_SELECTED`);
  const record = sheet.items?.[name], candidate = record?.candidates?.find(row => row.id === selection.pick);
  if (!record || record.outcome !== "selected" || !candidate) { errors.push(`${name}: pick is not a selected rung candidate in the current batch`); continue; }
  const position = beatPosition.get(name);
  const priorOwners = selectedCandidateOwners.get(selection.pick) || [];
  if (!reuseAllowed(priorOwners, name)) {
    errors.push(`${name}: pick ${selection.pick} already used by ${priorOwners.length} other beat(s) (${priorOwners.map(ownerName).join(", ")}), at the ${MAX_ASSET_REUSE}-use-per-episode cap`);
  } else if (!spacingAllowed(priorOwners, name, position)) {
    errors.push(`${name}: pick ${selection.pick} is used by another beat too close in sequence (${priorOwners.map(ownerName).join(", ")}) -- reused media must be at least ${MIN_REUSE_GAP} beats apart so repeats aren't back-to-back`);
  } else if (!priorOwners.some((o) => ownerName(o) === name)) {
    selectedCandidateOwners.set(selection.pick, [...priorOwners, {name, position}]);
  }
  // Content-identity check, independent of id and filename. Two different candidate ids can resolve to
  // the same underlying photograph; the review artifact's sha256 is the cheapest honest fingerprint we
  // already compute below, so reuse it here.
  const contentSha = candidate.reviewEvidence?.artifactSha256;
  if (contentSha) {
    const contentOwners = selectedContentOwners.get(contentSha) || [];
    if (!reuseAllowed(contentOwners, name)) {
      errors.push(`${name}: pick ${selection.pick} is byte-identical to an asset already used by ${contentOwners.length} other beat(s) (${contentOwners.map(ownerName).join(", ")}) (sha256 ${String(contentSha).slice(0, 12)}...), at the ${MAX_ASSET_REUSE}-use-per-episode cap -- a different candidate id pointing at the same image still counts toward it`);
    } else if (!spacingAllowed(contentOwners, name, position)) {
      errors.push(`${name}: pick ${selection.pick} is byte-identical to an asset used by another beat too close in sequence (${contentOwners.map(ownerName).join(", ")}) (sha256 ${String(contentSha).slice(0, 12)}...) -- reused media must be at least ${MIN_REUSE_GAP} beats apart so repeats aren't back-to-back`);
    } else if (!contentOwners.some((o) => ownerName(o) === name)) {
      selectedContentOwners.set(contentSha, [...contentOwners, {name, position}]);
    }
  }
  const shortlistForName = shortlistDoc.items?.[name];
  if (Array.isArray(shortlistForName) && shortlistForName.length > SELECTED_SHORTLIST_MAX) errors.push(`${name}: shortlist has ${shortlistForName.length} candidate(s), exceeding the ${SELECTED_SHORTLIST_MAX} cap -- --strips materializes every listed ID; trim to the pick plus a few genuine comparison candidates, never the full rejected/audit-trail set`);
  const artifact = candidate.mediaType === "video" ? candidate.localStrip : candidate.mediaType === "audio" ? candidate.localWaveform : candidate.mediaType === "model3d" ? model3dReviewArtifact(candidate).file : candidate.localPreview;
  const artifactStatus = artifact && candidate.reviewEvidence ? recipeAwareHashStatus({root: ROOT, file: artifact, expectedSha256: candidate.reviewEvidence.artifactSha256, evidence: candidate.reviewEvidence}) : {ok: false, status: "missing"};
  if (!artifact || !candidate.reviewEvidence || !artifactStatus.ok) {
    // 2026-07-18: distinguish "never materialized because it hard-failed review download" (most
    // often the review size cap, fetch_history_media.mjs's materializeStrips ~150MB limit) from a
    // genuinely stale/missing artifact. The old generic message sent the agent (Claude or Codex)
    // in circles rerunning --strips, which can never fix a hard size-cap skip -- the candidate
    // must be swapped for a different, smaller real one. If reviewSkipped is set, say so plainly.
    if (candidate.reviewSkipped) errors.push(`${name}: selected pick ${selection.pick} was never materialized -- ${candidate.reviewSkipped} -- rerunning --strips will NOT fix this; choose a different, smaller real candidate for this item in selections.json`);
    else if (artifactStatus.status === "evicted-with-recipe") {
      // A completed review is still valid after consume-then-evict. The immutable verdict/hash
      // plus a provider recipe is the retained evidence; bytes are re-materialized only for a
      // new review, never treated as stale merely because retention removed them.
    } else errors.push(`${name}: current review artifact missing or changed`);
    continue;
  }
  // The comparative floor is measured against the comparisons this beat actually bought, not the
  // whole reservoir -- see lib/review.mjs's note at minimumRejected. candidateVerdicts is the
  // producer's record of exactly which candidates were activated and judged for this beat, and each
  // row carries its own scorecard and content hash, so it is checkable evidence rather than a bare
  // claim. Absent it, the batch-derived floor still applies.
  const semanticallyReviewedCount = (selectionDoc.candidateVerdicts?.[name] || []).length;
  const selectionErrors = validateSelection(selection, candidate, record.candidates, {...record, semanticallyReviewedCount});
  errors.push(...selectionErrors.map(error => `${name}: ${error}`));
  if (!selectionErrors.length) selectionProofByName.set(name, {
    selection,
    candidate,
    reviewResult: scoreCandidate(selection.scorecard, candidate.mediaType, record),
  });
}
if (completeAssignment) for (const [name, record] of Object.entries(sheet.items || {})) if (record.outcome === "selected" && !reviewedItems[name]) errors.push(`${name}: selected plan rung lacks a reviewed selection`);

// SCORE-DISTRIBUTION INERTNESS CHECK (P4, 2026-08-05): a reviewer that has stopped discriminating
// looks structurally identical to a healthy one that just approved everything -- both pass every
// per-item validateSelection() check above. Confirmed live in production: one prompt revision made
// EVERY reviewed candidate fail (186/193, semantic:0 across genuinely different footage); the
// following revision made EVERY selected pick cluster at semantic>=8 with nothing lower (162/162
// strict, {10:101, 9:37, 8:24}) -- the second state is just as diagnostic of a broken rubric as the
// first, since real, visually-varied source material should not score identically that often. This
// is advisory of a rubric defect, not a per-item correctness check, so it only fires on a batch large
// enough for a real distribution to be meaningful (small batches legitimately can cluster).
const MIN_BATCH_FOR_DISTRIBUTION_CHECK = 20;
{
  const semanticScores = Object.values(reviewedItems || {}).map(s => Number(s?.scorecard?.semantic)).filter(Number.isFinite);
  if (semanticScores.length >= MIN_BATCH_FOR_DISTRIBUTION_CHECK) {
    const counts = new Map();
    for (const score of semanticScores) counts.set(score, (counts.get(score) || 0) + 1);
    const [dominantScore, dominantCount] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    const share = dominantCount / semanticScores.length;
    if (share > 0.9) errors.push(`review shows no real discrimination: ${(share * 100).toFixed(0)}% of ${semanticScores.length} selections scored semantic=${dominantScore} identically -- this is evidence the rubric is inert (not actually distinguishing candidates), not that every pick was equally strong; check llm_review_media.mjs's prompt/rubric before trusting this batch`);
  }
}

for (const [name, record] of missRecords) {
  const miss = missDoc.items?.[name], candidateIds = shortlistDoc.items?.[name] || [], candidates = record.candidates || [];
  const required = Math.min(5, new Set(candidates.map(candidate => String(candidate?.id || "")).filter(Boolean)).size);
  const contractCheck = validateMissShortlistContract(shortlistDoc, rawCandidateDoc, name);
  errors.push(...contractCheck.errors);
  if (!miss || miss.status !== "verified-miss" || !substantive(miss.reason, 30) || Number(miss.nextRung) !== Number(record.rung) + 1) errors.push(`${name}: miss lacks substantive evidence and the immediate next rung`);
  else errors.push(...validateExhaustionAttestation(miss, record, name, {root: ROOT, episode: sheet.episode, currentBatchHash: sheet.batchHash}));
  if (contractCheck.expectedIds.length < required || candidateIds.length !== contractCheck.expectedIds.length
      || new Set(candidateIds).size !== candidateIds.length
      || candidateIds.some((id, index) => id !== contractCheck.expectedIds[index] || !candidates.some(candidate => candidate.id === id)))
    errors.push(`${name}: miss shortlist must contain the exact current top ${required} candidate IDs plus only declared, hash-bound topic-pool additions`);
  for (const id of candidateIds) {
    const row = miss?.reviewedCandidates?.find(entry => entry.id === id);
    if (!row || !Array.isArray(row.failedDimensions) || !row.failedDimensions.length || !substantive(row.verifiedContent, 20) || !substantive(row.reason, 24)) errors.push(`${name}: rejection ${id} lacks verified content, failed dimensions, or a substantive reason`);
  }
  if (!candidates.length && miss?.verifiedZeroResult !== true) errors.push(`${name}: zero-result miss requires verifiedZeroResult=true`);
}

// The receipt is an independent, hash-bound account of which ordered treatment rung each
// allocation actually reached. Check its current outputs and re-evaluate source-backed rungs
// against the same verified selections, role floors, and registered terminal routes above.
if (!fs.existsSync(TREATMENT_LADDER)) {
  errors.push("current S15 treatment ladder receipt is missing");
} else {
  try {
    const receipt = read(TREATMENT_LADDER);
    const ladderPolicy = read(path.join(ROOT, "build", "config", "media_review_policy.json"));
    const treatmentRegistry = read(path.join(ROOT, "build", "config", "treatment_registry.json"));
    const profile = readOptional(path.join(ROOT, "build", "intelligence", "channel_profile.json"), {});
    const proofRefs = missRecords.map(([name]) => missDoc.items?.[name]?.exhaustion?.supervisorTerminalProof).filter(Boolean);
    const attestationHashes = [...new Set(proofRefs.map(ref => String(ref.attestationSha256 || "")))];
    const expectedAttestationSha256 = proofRefs.length === 0 ? null : attestationHashes.length === 1 ? attestationHashes[0] : "mixed-terminal-attestations";
    const resultGapSha256 = fs.existsSync(GAPS) ? sha(GAPS) : null;
    const resultPlanSha256 = sha(path.join(ROOT, "build", "media_plan.json"));
    const structurallyValid = validateTreatmentLadderReceipt({
      receipt,
      episode: sheet.episode,
      batchHash: receipt.batchHash,
      gapSha256: receipt.gapSha256,
      planSha256: receipt.planSha256,
      resultingBatchHash: sheet.batchHash,
      resultingGapSha256: resultGapSha256,
      resultingPlanSha256: resultPlanSha256,
      attestationSha256: expectedAttestationSha256,
    });
    if (!structurallyValid) errors.push("treatment ladder receipt seal or source/result identity is stale");
    const requiredRungs = ladderPolicy?.treatmentLadder || [];
    if (JSON.stringify(receipt.rungs) !== JSON.stringify(requiredRungs)) errors.push("treatment ladder receipt does not use the current configured rung order");
    if (proofRefs.length && attestationHashes.length === 1) {
      const proofRef = proofRefs[0];
      const attestationFile = path.resolve(ROOT, String(proofRef.attestationPath || ""));
      try {
        const attestation = read(attestationFile);
        if (sha(attestationFile) !== expectedAttestationSha256 || receipt.batchHash !== attestation.batchHash || receipt.gapSha256 !== attestation.gapSha256)
          errors.push("treatment ladder source identity differs from its supervisor terminal attestation");
        const sourcePlanSha256 = attestation.proof?.preConversionPlanSha256;
        if (sourcePlanSha256 && receipt.planSha256 !== sourcePlanSha256)
          errors.push("treatment ladder source plan differs from its supervisor terminal attestation");
      } catch { errors.push("treatment ladder supervisor terminal attestation is missing or unreadable"); }
    } else if (!proofRefs.length && receipt.attestationSha256 !== null) {
      errors.push("treatment ladder carries a supervisor attestation without any current terminal miss proof");
    }

    const enabledTreatments = (treatmentRegistry?.treatments || []).filter(row => row?.enabledByDefault === true).map(row => String(row.id));
    const sharedIdentity = buildTreatmentLadderIdentityRows({
      candidateDoc: rawCandidateDoc,
      planDoc: activePlan,
      selectionDoc,
      missDoc,
      scriptBeatById: s06BeatById,
      enabledTreatments,
      rungs: requiredRungs,
      verifiedSelectionProofs: selectionProofByName,
      movingFootageTarget: Number(resolveVisualMixTargets(ladderPolicy, profile).minimumMovingFootageShare ?? 0.20),
    });
    for (const issue of sharedIdentity.errors) errors.push(`treatment ladder identity: ${issue}`);
    const expectedByAllocation = new Map(sharedIdentity.outcomes.map(row => [row.allocationId, row]));
    const expectedIds = new Set(expectedByAllocation.keys());
    const receiptIds = new Set((receipt.outcomes || []).map(row => String(row?.allocationId || "")));
    if (receiptIds.size !== (receipt.outcomes || []).length || receiptIds.size !== expectedIds.size || [...expectedIds].some(id => !receiptIds.has(id)))
      errors.push("treatment ladder allocation coverage differs from the current visual-primary plan");
    const outcomeCounts = {};
    for (const row of receipt.outcomes || []) {
      const expected = expectedByAllocation.get(String(row?.allocationId || ""));
      if (!expected) {
        errors.push(`${row.name || row.allocationId}: ladder allocation does not identify the current candidate row`);
        continue;
      }
      if (row.name !== expected.name || row.beatId !== expected.beatId ||
          stableTreatmentLadderIdentity(row.identity) !== stableTreatmentLadderIdentity(expected.identity))
        errors.push(`${row.name || row.allocationId}: ladder allocation does not identify the current candidate row identity or its rung evidence`);
      if (row.role !== expected.role) errors.push(`${row.name}: ladder role ${row.role} differs from current role ${expected.role}`);
      if (row.selectedRung !== expected.selectedRung)
        errors.push(`${row.name}: recorded ${row.selectedRung || "held"} rung differs from current reviewed or planned registry evidence`);
      if (row.visualClass !== expected.visualClass)
        errors.push(`${row.name}: visual class ${row.visualClass} does not match the verified ${expected.selectedRung || "held"} treatment`);
      if (row.status !== expected.status)
        errors.push(`${row.name}: ladder status ${row.status} differs from its current selection state`);
      if (expected.status === TREATMENT_LADDER_STATUS.HELD_AT_ROLE_FLOOR)
        errors.push(`${row.name}: no terminal held allocation is allowed; current review or next-rung continuation evidence is missing`);
      if (expected.status === TREATMENT_LADDER_STATUS.QUEUED_FOR_TERMINAL_REVIEW)
        errors.push(`${row.name}: generated-illustration rung cannot be accepted before supervisor terminal proof`);
      // BLOCKED_BY_ROLE_FLOOR is an explicit incomplete outcome: it carries no selected rung,
      // and this independent identity recomputation proves the source evidence still misses its
      // strict floor. Preserve that fact in an INCOMPLETE attestation; S16 apply still refuses it.
      if (stableTreatmentLadderIdentity(row.rungs) !== stableTreatmentLadderIdentity(expected.rungs))
        errors.push(`${row.name}: recorded rung evidence differs from the current allocation ladder`);
      const countKey = expected.status === TREATMENT_LADDER_STATUS.QUEUED_FOR_REVIEW || expected.status === TREATMENT_LADDER_STATUS.QUEUED_FOR_TERMINAL_REVIEW || expected.status === TREATMENT_LADDER_STATUS.BLOCKED_BY_ROLE_FLOOR
        ? expected.status
        : expected.selectedRung || TREATMENT_LADDER_STATUS.HELD_AT_ROLE_FLOOR;
      outcomeCounts[countKey] = (outcomeCounts[countKey] || 0) + 1;
    }
    const recomputedMix = assessVisualMix(sharedIdentity.outcomes, resolveVisualMixTargets(ladderPolicy, profile));
    if (JSON.stringify(receipt.visualMixAssessment) !== JSON.stringify(recomputedMix)) errors.push("treatment ladder visual-mix counts or shares differ from its current allocation outcomes");
    treatmentLadderSummary = {
      receiptSha256: receipt.receiptSha256,
      allocationCount: receipt.outcomes?.length || 0,
      rungCounts: outcomeCounts,
      movingFootageShare: recomputedMix.shares.footage,
      visualMixStatus: recomputedMix.status,
    };
  } catch (error) {
    errors.push(`treatment ladder receipt is malformed: ${error.message}`);
  }
}
if (errors.length) throw new Error(`MEDIA REVIEW REFUSED:\n- ${errors.join("\n- ")}`);

const doc = {
  schemaVersion: 2,
  batchHash: sheet.batchHash,
  candidateFile: path.relative(ROOT, CANDIDATES),
  candidateFileSha256: sha(CANDIDATES),
  candidateProducerAgent: sheet.producerAgent,
  candidateProducerRunId: sheet.producerRunId,
  selectionFile: path.relative(ROOT, SELECTIONS),
  selectionFileSha256: sha(SELECTIONS),
  missFile: missRecords.length ? path.relative(ROOT, MISSES) : null,
  missFileSha256: missRecords.length ? sha(MISSES) : null,
  shortlistFile: missRecords.length ? path.relative(ROOT, SHORTLIST) : null,
  shortlistFileSha256: missRecords.length ? sha(SHORTLIST) : null,
  reviewerAgent: agent,
  reviewerRunId: runId,
  reviewerRole: "independent-media-critic",
  // The three-way separation this attestation now stands on: the candidates were produced in one
  // stage, the verdicts drafted in a second, and verified in this third. All three ids are recorded
  // so the claim is auditable from the artifact alone, without re-running anything.
  draftReviewerRunId: selectionDoc.reviewerRunId,
  draftReviewerModels: selectionDoc.reviewerModels,
  selectedCount: Object.keys(reviewedItems).length,
  unresolvedCount: partialAssignment ? assignment.unresolved.length : 0,
  unresolvedBeatIds: partialAssignment ? [...assignment.unresolved] : [],
  missCount: missRecords.length,
  treatmentLadder: treatmentLadderSummary,
  completionState: partialAssignment ? "INCOMPLETE" : (missRecords.length ? "COMPLETE_WITH_TERMINAL_MISSES" : "COMPLETE"),
  reviewedAt: new Date().toISOString(),
};
const temporary = `${OUT}.${process.pid}.tmp`;
fs.writeFileSync(temporary, `${JSON.stringify(doc, null, 2)}\n`, {flag: "wx"});
renameWithRetry(temporary, OUT, {removeSourceOnFailure: true});
console.log(`INDEPENDENT MEDIA REVIEW ATTESTED ${sheet.batchHash}: ${doc.selectedCount} selections, ${doc.missCount} misses -> ${path.relative(ROOT, OUT)}`);
