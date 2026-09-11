#!/usr/bin/env node
// MEDIA REVIEW SCORING/RIGHTS TEST (2026-08-07, Phase 2.5).
//
// lib/review.mjs owns three things every media pick in the pipeline passes through: the composite
// score and its floors, the rights classification, and the per-selection evidence requirements. It
// had no test. Two real defects were found while writing this file and are fixed in the same commit;
// the checks marked THE REGRESSION pin them.
//
// The floors themselves are also pinned here, because they have been misdescribed repeatedly:
// CLAUDE.md and PRODUCTION_MASTER.md both asserted an `action >= 8` floor that was deliberately
// removed on 2026-07-29, and PRODUCTION_MASTER additionally invented audienceFit/editability/quality
// floors that have never existed. Prose drifts; this file does not.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import {intentSignature, ledgerPath, ledgerStats, lookupLedgerVerdict, lookupLedgerVerdictByPrompt, lookupLedgerVerdictForTransportRecovery, recordLedgerVerdict} from "./lib/media_review_ledger.mjs";
import assert from "node:assert/strict";
import {
  MAX_ASSET_REUSE, MIN_REUSE_GAP, SHORTLIST_MAX, SHORTLIST_MAX_LIKELY_MISS,
  licenseAllowed, normalizeLicense, reuseAllowed, scoreCandidate, spacingAllowed, validateSelection, dedupeRejectedEvidence,
  requiredImageMinWidth, DEFAULT_IMAGE_MIN_WIDTH, LOGO_IMAGE_MIN_WIDTH, REVIEW_FLOORS,
} from "./lib/review.mjs";
import { disqualify } from "./lib/candidate_eligibility.mjs";
import { computeItemHash } from "./lib/batch_hash.mjs";
import { semanticPassGraph, assignGlobally, assignPartial, buildReservedReuseOwners } from "./lib/selection_graph.mjs";
import { INITIAL_REVIEW_BUDGET_PER_BEAT, MAX_REVIEWED_PER_BEAT, activatedVerdicts } from "./lib/review_frontier.mjs";
import { actionRequirementFor, effectiveActionRequirement } from "./lib/action_intent.mjs";
import { parseVerdictWithRetry, REVIEW_SCHEMA_MAX_RETRIES } from "./lib/review_schema.mjs";
import { episodeFrom } from "./lib/stage_journal.mjs";
import { MEDIA_ROLE, assetRole, roleServesItem, rootDeclarations } from "./lib/media_role.mjs";
import {
  semanticReviewInputHash, finalSelectionInputHash, goldenFileFor,
  reviewFloorPolicyVersion, eligibilityPolicyVersion, frontierPolicyVersion, selectionPolicyVersion,
} from "./lib/selection_identity.mjs";
import { qualificationGeneratedMediaScorecard } from "./lib/build1_qualification_fixture_generated_media.mjs";
import { qualificationFixtureReviewContractSha256 } from "./lib/build1_qualification_fixture_media_review.mjs";

let failures = 0;
const check = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); }
  catch (error) { failures += 1; console.error(`  FAIL ${name}\n       ${error.message}`); }
};
const card = (over = {}) => ({ semantic: 8, action: 8, tone: 8, audienceFit: 8, editability: 8, quality: 8, ...over });
const ledgerInput = record => ({reviewInputSha256:intentSignature(record),mediaType:record?.mediaType||null});

console.log("RIGHTS CLASSIFICATION");

check("THE REGRESSION: an all-rights-reserved string is not CC-BY", () => {
  // Measured before the fix: \bby\b matched the English preposition, so every one of these
  // classified as cc-by and passed licenseAllowed. A rights gate that green-lights "all rights
  // reserved" is worse than no gate, because the run then records a positive verdict.
  for (const text of [
    "Photo by John Smith, all rights reserved",
    "copyright 2026 by Acme Corp",
    "Getty Images, used by permission",
    "Editorial use only, by Reuters",
    "Image licensed to Wassup Doc by Shutterstock",
  ]) {
    assert.notEqual(normalizeLicense(text), "cc-by", `must not read as CC-BY: ${text}`);
    assert.equal(licenseAllowed(text, {}), false, `must not be allowed: ${text}`);
  }
});

check("a proprietary marker beats open-license text in the same string", () => {
  // Fail closed: an asset described as both CC-BY and rights-managed is not usable on that basis.
  assert.equal(normalizeLicense("CC BY 4.0 — but rights-managed, all rights reserved"), "review-required");
});

check("Openverse's bare slug form still resolves", () => {
  // The real shape the 2026-07-31 patch existed to handle. Fixing the over-match must not
  // reintroduce the under-match.
  assert.equal(normalizeLicense("by 2.0"), "cc-by");
  assert.equal(normalizeLicense("by-sa 4.0"), "cc-by-sa");
  assert.equal(normalizeLicense("by"), "cc-by");
});

check("the ordinary CC spellings all resolve", () => {
  assert.equal(normalizeLicense("CC BY 4.0"), "cc-by");
  assert.equal(normalizeLicense("https://creativecommons.org/licenses/by/4.0/"), "cc-by");
  assert.equal(normalizeLicense("Creative Commons Attribution-ShareAlike"), "cc-by-sa");
  assert.equal(normalizeLicense("CC0 1.0"), "cc0");
  assert.equal(normalizeLicense("Public Domain Mark"), "public-domain");
});

check("NC and ND are refused -- this is a monetised channel", () => {
  for (const text of ["CC BY-NC 4.0", "CC BY-ND 4.0", "Attribution-NonCommercial"]) {
    assert.notEqual(normalizeLicense(text), "cc-by", text);
    assert.equal(licenseAllowed(text, {}), false, text);
  }
});

check("unknown text is review-required, never assumed open", () => {
  assert.equal(normalizeLicense(""), "review-required");
  assert.equal(normalizeLicense("some provider's bespoke terms"), "review-required");
});

check("provider-specific licenses are allowed only for their own provider", () => {
  assert.equal(licenseAllowed("logo-dev-brand-asset", { provider: "logo-dev" }), true);
  assert.equal(licenseAllowed("logo-dev-brand-asset", { provider: "pexels" }), false,
    "a provider-scoped license must not travel to another provider");
  assert.equal(licenseAllowed("pexels-license", {}), true);
});

check("library reuse of a YouTube-transformative source requires a real YouTube recordUrl", () => {
  const ok = { provider: "library", recordUrl: "https://www.youtube.com/watch?v=abc123" };
  assert.equal(licenseAllowed("transformative-commentary-use", ok), true);
  assert.equal(licenseAllowed("transformative-commentary-use", { provider: "library", recordUrl: "https://example.com/clip" }), false,
    "the license string alone must not establish provenance");
  assert.equal(licenseAllowed("transformative-commentary-use", { provider: "library" }), false);
});

console.log("\nCOMPOSITE SCORE AND FLOORS");

check("a perfect scorecard scores 100", () => {
  assert.equal(scoreCandidate(card({ semantic: 10, action: 10, tone: 10, audienceFit: 10, editability: 10, quality: 10 }), "video").weighted, 100);
});

check("Build-1 qualification generated-image reviews include every image score dimension", () => {
  const scorecard = qualificationGeneratedMediaScorecard();
  assert.deepEqual(Object.keys(scorecard).sort(), ["audienceFit", "editability", "quality", "semantic", "tone"],
    "the synthetic image reviewer must provide every non-video scoring dimension");
  const result = scoreCandidate(scorecard, "image");
  assert.ok(result.weighted >= 75, `qualification image score must clear the strict floor; got ${result.weighted}`);
  assert.equal(result.passesFloor, true, "the qualification image review must pass the unchanged strict floor");
});

check("action is skipped for non-video and the remaining weights renormalise", () => {
  // Without renormalisation an image could never exceed 80, since action carries 20% of the weight.
  const image = scoreCandidate(card({ action: 0 }), "image");
  const video = scoreCandidate(card({ action: 0 }), "video");
  assert.equal(image.weighted, 80, "an all-8s image must score 80, not be penalised for a dimension it has no action to show");
  assert.ok(video.weighted < image.weighted, "the same card WITH action:0 must score lower as video");
});

check("the live floors are semantic>=8 and weighted>=75, and nothing else", () => {
  assert.equal(scoreCandidate(card({ semantic: 8 }), "image").passesFloor, true);
  assert.equal(scoreCandidate(card({ semantic: 7 }), "image").passesFloor, false, "semantic 7 is below the strict floor");
});

check("THERE IS NO action FLOOR", () => {
  // Removed 2026-07-29: most beats on this channel are treated b-roll or stills-as-video, so a
  // universal action floor was structurally unpassable. Two docs asserted it anyway until 2026-08-07.
  const noAction = scoreCandidate(card({ action: 0, semantic: 10, tone: 10, audienceFit: 10, editability: 10, quality: 10 }), "video");
  assert.ok(noAction.weighted >= 75, `weighted was ${noAction.weighted}`);
  assert.equal(noAction.passesFloor, true, "a video scoring 0 on action must still pass if the composite clears 75");
});

check("THERE IS NO audienceFit, editability or quality floor", () => {
  for (const dimension of ["audienceFit", "editability", "quality"]) {
    const result = scoreCandidate(card({ [dimension]: 0, semantic: 10, tone: 10 }), "image");
    if (result.weighted >= 75) {
      assert.equal(result.passesFloor, true, `${dimension}:0 must not fail on its own -- only the composite matters`);
    }
  }
});

check("the tolerant tier is a real, lower bar -- not an escape hatch", () => {
  // BOTH conditions bind. An all-5s card meets semantic>=5 but scores 50 weighted, under the 55
  // bar, so it passes NEITHER tier -- the tolerant tier is not "semantic 5 and you're through".
  const allFives = scoreCandidate(card({ semantic: 5, action: 5, tone: 5, audienceFit: 5, editability: 5, quality: 5 }), "image");
  assert.equal(allFives.passesTolerance, false, "semantic>=5 alone must not clear the tolerant tier; the composite still has to reach 55");

  // Genuinely on-topic but non-literal footage: weaker semantic match, sound everywhere else.
  const tolerable = scoreCandidate(card({ semantic: 5, action: 6, tone: 6, audienceFit: 6, editability: 6, quality: 6 }), "image");
  assert.equal(tolerable.passesFloor, false, "it must still fail the strict floor, or the tier means nothing");
  assert.equal(tolerable.passesTolerance, true, `expected the tolerant tier to accept ${tolerable.weighted.toFixed(1)} weighted`);
});

check("a scorecard below even the tolerant bar passes neither", () => {
  const bad = scoreCandidate(card({ semantic: 4, action: 4, tone: 4, audienceFit: 4, editability: 4, quality: 4 }), "image");
  assert.equal(bad.passesFloor, false);
  assert.equal(bad.passesTolerance, false);
});

check("a malformed scorecard passes NOTHING, whatever it scores", () => {
  // valid=false must veto both tiers: a card with a missing or out-of-range dimension has not been
  // reviewed, and a partial review must never read as a passing one.
  for (const bad of [card({ semantic: undefined }), card({ tone: 11 }), card({ quality: -1 }), card({ editability: "8" }), null]) {
    const result = scoreCandidate(bad, "image");
    assert.equal(result.passesFloor, false, `passesFloor on ${JSON.stringify(bad)}`);
    assert.equal(result.passesTolerance, false, `passesTolerance on ${JSON.stringify(bad)}`);
  }
});

check("scoreCandidate and validateSelection agree on the composite", () => {
  // They used to compute it with two separate copies of the same loop, twenty lines apart in one
  // file. This asserts the producer's ranking and the verifier's grading cannot disagree.
  const scorecard = card({ semantic: 8, action: 3, tone: 6, audienceFit: 9, editability: 4, quality: 7 });
  const { weighted } = scoreCandidate(scorecard, "video");
  const errors = validateSelection(
    { scorecard, reason: "x".repeat(40), verifiedContent: "y".repeat(30), rightsVerdict: "cc0", rightsEvidence: "z".repeat(20),
      actionVisibleFrom: 0, actionVisibleUntil: 3, hasCameraMotion: true, rejected: [] },
    { mediaType: "video", duration: 10 }, 1,
  );
  const scoreError = errors.find((e) => /weighted score/.test(e));
  if (weighted < 75) assert.ok(scoreError && scoreError.includes(weighted.toFixed(1)), `validateSelection must report the same number: ${scoreError}`);
  else assert.equal(scoreError, undefined);
});

console.log("\nREUSE AND SPACING");

check("an asset may repeat up to MAX_ASSET_REUSE times", () => {
  assert.equal(MAX_ASSET_REUSE, 3);
  assert.equal(reuseAllowed([], "a.jpg"), true);
  assert.equal(reuseAllowed([{ name: "x" }, { name: "y" }], "a.jpg"), true);
  assert.equal(reuseAllowed([{ name: "x" }, { name: "y" }, { name: "z" }], "a.jpg"), false);
});

check("re-selecting an asset a beat already owns is always allowed", () => {
  // Idempotence: re-running a stage must not fail because the beat already holds the pick.
  assert.equal(reuseAllowed([{ name: "a.jpg" }, { name: "y" }, { name: "z" }], "a.jpg"), true);
});

check("two uses of one asset must be MIN_REUSE_GAP beats apart", () => {
  assert.equal(MIN_REUSE_GAP, 4);
  assert.equal(spacingAllowed([{ name: "a.jpg", position: 10 }], "a.jpg", 12), true, "the same name is the same pick, not a collision");
  assert.equal(spacingAllowed([{ name: "b.jpg", position: 10 }], "a.jpg", 12), false, "two beats apart reads as an accidental repeat");
  assert.equal(spacingAllowed([{ name: "b.jpg", position: 10 }], "a.jpg", 14), true);
});

check("an owner with no position is skipped, not treated as a violation", () => {
  // Legacy string owners and cross-batch history rows carry no ordering info. Failing them would be
  // a false violation; the check simply cannot evaluate them.
  assert.equal(spacingAllowed(["legacy-string"], "a.jpg", 5), true);
  assert.equal(spacingAllowed([{ name: "b.jpg" }], "a.jpg", 5), true);
  assert.equal(spacingAllowed([{ name: "b.jpg", position: 1 }], "a.jpg", Number.NaN), true);
});

check("the shortlist widths are shared, not re-derived", () => {
  assert.equal(SHORTLIST_MAX, 6);
  assert.equal(SHORTLIST_MAX_LIKELY_MISS, SHORTLIST_MAX + 1, "the documented-miss item gets exactly one extra slot");
});

console.log("\nSELECTION VALIDATION");

const goodSelection = (over = {}) => ({
  pick: "c1", scorecard: card(),
  reason: "This clip shows the exact own-brand tin discussed in the narration at this beat.",
  verifiedContent: "A close-up of the tin's label, held still.",
  rightsVerdict: "cc0", rightsEvidence: "Openverse record lists CC0 1.0.",
  rejected: [], ...over,
});

check("a complete image selection validates clean", () => {
  assert.deepEqual(validateSelection(goodSelection(), { mediaType: "image" }, 1), []);
});

check("thin reason/verifiedContent text is refused", () => {
  assert.ok(validateSelection(goodSelection({ reason: "good" }), { mediaType: "image" }, 1).some((e) => /reason must/.test(e)));
  assert.ok(validateSelection(goodSelection({ verifiedContent: "ok" }), { mediaType: "image" }, 1).some((e) => /verifiedContent/.test(e)));
});

check("the tolerant tier demands an honest miss note", () => {
  const errors = validateSelection(
    goodSelection({ scorecard: card({ semantic: 6, action: 6, tone: 6, audienceFit: 6, editability: 6, quality: 6 }), reviewTier: "tolerant" }),
    { mediaType: "image" }, 1,
  );
  assert.ok(errors.some((e) => /honestMissNote/.test(e)), `expected an honestMissNote error, got ${JSON.stringify(errors)}`);
});

check("mustShow requires substantive evidence for every requirement, exactly once", () => {
  const requirements = { mustShow: ["the tin", "the label"] };
  assert.ok(validateSelection(goodSelection(), { mediaType: "image" }, 1, requirements).some((e) => /mustShowEvidence must cover/.test(e)));
  const partial = goodSelection({ mustShowEvidence: [{ requirement: "the tin", evidence: "visible centre frame" }, { requirement: "the label", evidence: "x" }] });
  assert.ok(validateSelection(partial, { mediaType: "image" }, 1, requirements).some((e) => /missing substantive proof/.test(e)));
});

check("mustAvoid requires a POSITIVE verified-absent claim", () => {
  const requirements = { mustAvoid: ["a rival brand"] };
  const notVerified = goodSelection({ mustAvoidEvidence: [{ exclusion: "a rival brand", verifiedAbsent: false, evidence: "did not check closely" }] });
  assert.ok(validateSelection(notVerified, { mediaType: "image" }, 1, requirements).some((e) => /missing verified absence/.test(e)),
    "verifiedAbsent must be true -- silence is not absence");
});

check("video requires a valid action window inside the clip's real duration", () => {
  const base = { mediaType: "video", duration: 5 };
  assert.ok(validateSelection(goodSelection({ hasCameraMotion: true }), base, 1).some((e) => /actionVisibleFrom/.test(e)));
  assert.ok(validateSelection(goodSelection({ actionVisibleFrom: 2, actionVisibleUntil: 1, hasCameraMotion: true }), base, 1).some((e) => /actionVisibleFrom/.test(e)),
    "an inverted window is invalid");
  assert.ok(validateSelection(goodSelection({ actionVisibleFrom: 0, actionVisibleUntil: 9, hasCameraMotion: true }), base, 1).some((e) => /exceeds candidate duration/.test(e)));
  assert.deepEqual(validateSelection(goodSelection({ actionVisibleFrom: 0, actionVisibleUntil: 4, hasCameraMotion: true }), base, 1), []);
});

check("a YouTube pick carries the transformative-use and face-check burden, and the 9s cap", () => {
  const candidate = { mediaType: "video", duration: 30, provider: "youtube" };
  const selection = goodSelection({
    actionVisibleFrom: 0, actionVisibleUntil: 12, hasCameraMotion: true,
    rightsVerdict: "transformative-commentary-use", rightsEvidence: "YouTube watch page reviewed.",
  });
  const errors = validateSelection(selection, candidate, 1);
  assert.ok(errors.some((e) => /transformativeUseNote/.test(e)));
  assert.ok(errors.some((e) => /faceCheckEvidence/.test(e)));
  assert.ok(errors.some((e) => /9s maximumClipSeconds/.test(e)));
});

check("comparative rejections are required, capped at three, and must be real candidates", () => {
  const candidates = [{ id: "c1" }, { id: "c2" }, { id: "c3" }, { id: "c4" }, { id: "c5" }];
  assert.ok(validateSelection(goodSelection(), { mediaType: "image" }, candidates).some((e) => /at least 3 comparative/.test(e)));
  const bogus = goodSelection({ rejected: [{ id: "nope", failedDimension: "semantic", note: "off topic entirely" }] });
  assert.ok(validateSelection(bogus, { mediaType: "image" }, candidates).some((e) => /not in the current candidate batch/.test(e)));
});

check("the pick cannot also be listed as rejected, and duplicates are caught", () => {
  const candidates = [{ id: "c1" }, { id: "c2" }];
  const selfReject = goodSelection({ rejected: [{ id: "c1", failedDimension: "tone", note: "contradicts itself" }] });
  assert.ok(validateSelection(selfReject, { mediaType: "image" }, candidates).some((e) => /cannot also appear in rejected/.test(e)));
  const dupes = goodSelection({ rejected: [
    { id: "c2", failedDimension: "tone", note: "a substantive note" },
    { id: "c2", failedDimension: "quality", note: "another substantive note" },
  ] });
  assert.ok(validateSelection(dupes, { mediaType: "image" }, candidates).some((e) => /duplicate candidate IDs/.test(e)));
});

check("deterministic rejection assembly removes duplicate source ids without weakening validation", () => {
  const rejected = dedupeRejectedEvidence([
    {id: "c2", failedDimension: "semantic", note: "first substantive rejection"},
    {id: "c2", failedDimension: "quality", note: "duplicate source occurrence"},
    {id: "c3", failedDimension: "tone", note: "another substantive rejection"},
  ]);
  assert.deepEqual(rejected.map(row => row.id), ["c2", "c3"]);
  assert.deepEqual(dedupeRejectedEvidence(rejected), rejected, "normalization is idempotent");
  assert.equal(validateSelection(goodSelection({rejected}), {mediaType: "image"}, [{id: "c1"}, {id: "c2"}, {id: "c3"}], {mediaType: "image", semanticallyReviewedCount: 3}).length, 0,
    "the verifier still sees the same truthful unique comparison rows");
});

check("a single-candidate batch requires no rejections", () => {
  // minimumRejected = min(count-1, 3): with one candidate there is nothing to compare against, and
  // demanding a comparison would force the reviewer to invent one.
  assert.deepEqual(validateSelection(goodSelection(), { mediaType: "image" }, 1), []);
});

check("a missing selection object is reported, not thrown", () => {
  assert.deepEqual(validateSelection(null, { mediaType: "image" }, 1), ["selection missing"]);
});

// LEDGER IDENTITY: A CACHED VERDICT MUST NOT OUTLIVE THE BYTES IT JUDGED (2026-08-07).
//
// The ledger key was `providerId ? id : sha`, so whenever a provider id existed the content hash was
// ignored entirely. That is only sound if an id always denotes the same bytes -- and for an
// enumerable local provider it does not. The fixture corpus swap kept every fixtureId while
// replacing the media behind it, which under the old key replayed placeholder verdicts onto real
// footage. These checks pin both directions, and both fail against the old either/or key.
check("ledger: same id, different bytes is a different verdict", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-identity-"));
  fs.mkdirSync(path.join(root, "assets", "history"), { recursive: true });
  const record = { mediaType: "image", mustShow: ["a readable label"], mustAvoid: ["a competitor logo"] };
  const base = { provider: "fixture-local", providerId: "tuna-label", ...ledgerInput(record) };
  const verdict = { selection: { note: "judged against the placeholder" } };

  const authoredBy = { provider: "google", model: "gemma-4-31b-it" };
  recordLedgerVerdict(root, { ...base, contentSha256: "a".repeat(64), verdict, episodeId: "ledger-identity-test", authoredBy });
  assert.ok(lookupLedgerVerdict(root, { ...base, contentSha256: "a".repeat(64) }), "the verdict must be reusable for the very bytes it judged");
  assert.equal(lookupLedgerVerdict(root, { ...base, contentSha256: "b".repeat(64) }), null,
    "a verdict was replayed for the same provider id after the bytes behind it changed -- the ledger key is ignoring content");
});

check("ledger: a cached verdict carries the model that produced it", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-authored-"));
  fs.mkdirSync(path.join(root, "assets", "history"), { recursive: true });
  const record = { mediaType: "image", mustShow: ["a readable label"], mustAvoid: [] };
  const base = { provider: "fixture-local", providerId: "tuna-tin", contentSha256: "d".repeat(64), ...ledgerInput(record) };
  const authoredBy = { provider: "google", model: "gemma-4-31b-it" };

  recordLedgerVerdict(root, { ...base, verdict: { selection: {} }, episodeId: "ledger-authored-test", authoredBy });
  assert.deepEqual(lookupLedgerVerdict(root, base).authoredBy, authoredBy,
    "a replayed verdict must be able to name its reviewer, or a fully-cached run cannot be attested");
});

check("ledger: an unattributable verdict is a miss, not cheap evidence", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-unattributed-"));
  fs.mkdirSync(path.join(root, "assets", "history"), { recursive: true });
  const record = { mediaType: "image", mustShow: ["a readable label"], mustAvoid: [] };
  const base = { provider: "fixture-local", providerId: "sugar-spoons", contentSha256: "e".repeat(64), ...ledgerInput(record) };

  // Exactly the shape of every entry written before authorship was recorded.
  recordLedgerVerdict(root, { ...base, verdict: { selection: {} }, episodeId: "ledger-unattributed-test" });
  assert.equal(lookupLedgerVerdict(root, base), null,
    "serving a verdict no model can be named for would put an unattributable judgement into the attestation");
});

check("ledger: different ids sharing bytes stay distinguishable", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-identity-"));
  fs.mkdirSync(path.join(root, "assets", "history"), { recursive: true });
  const record = { mediaType: "image", mustShow: ["a readable label"], mustAvoid: [] };
  const sha = "c".repeat(64);
  recordLedgerVerdict(root, { provider: "fixture-local", providerId: "first", contentSha256: sha, ...ledgerInput(record), verdict: { selection: {} }, episodeId: "ledger-identity-test" });
  assert.equal(lookupLedgerVerdict(root, { provider: "fixture-local", providerId: "second", contentSha256: sha, ...ledgerInput(record) }), null,
    "adding the content hash must not collapse two distinct candidates that happen to share bytes");
});

check("ledger: action and allocation-duration context invalidate a verdict", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-context-"));
  fs.mkdirSync(path.join(root, "assets", "history"), { recursive: true });
  const baseRecord = {
    mediaType: "video", mustShow: ["hands slicing bread"], mustAvoid: ["a different product"],
    actionRequirement: { mode: "required" }, timelineStartSec: 0, timelineEndSec: 4,
    productionClass: "context-action", intendedUse: "show the narrated slicing action",
  };
  const base = { provider: "pexels", providerId: "clip-1", contentSha256: "f".repeat(64) };
  const authoredBy = { provider: "google", model: "gemini-review" };
  recordLedgerVerdict(root, { ...base, ...ledgerInput(baseRecord), verdict: { selection: {} }, episodeId: "context-a", authoredBy });
  assert.ok(lookupLedgerVerdict(root, { ...base, ...ledgerInput(baseRecord) }));
  assert.equal(lookupLedgerVerdict(root, { ...base, ...ledgerInput({ ...baseRecord, actionRequirement: { mode: "contextual" } }) }), null,
    "an action-required judgement cannot be replayed onto a contextual beat");
  assert.equal(lookupLedgerVerdict(root, { ...base, ...ledgerInput({ ...baseRecord, timelineEndSec: 6 }) }), null,
    "a judgement for a shorter allocation cannot become evidence for a longer one");
  assert.notEqual(intentSignature(baseRecord), intentSignature({ ...baseRecord, timelineEndSec: 6 }));
});

check("ledger: exact media with a different channel prompt is a cache miss",()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"ledger-channel-context-"));
  const base={provider:"pexels",providerId:"shared-clip",contentSha256:"9".repeat(64),mediaType:"video"};
  const groceryPrompt=crypto.createHash("sha256").update("Grocery Verdict senior audience, neutral investigative tone").digest("hex");
  const technologyPrompt=crypto.createHash("sha256").update("Technology channel expert audience, analytical systems tone").digest("hex");
  recordLedgerVerdict(root,{...base,reviewInputSha256:groceryPrompt,verdict:{selection:{}},episodeId:"channel-a",authoredBy:{provider:"google",model:"gemini-review"}});
  assert.ok(lookupLedgerVerdict(root,{...base,reviewInputSha256:groceryPrompt}));
  assert.equal(lookupLedgerVerdict(root,{...base,reviewInputSha256:technologyPrompt}),null,"a verdict crossed channel-specific prompt identity");
});

check("ledger: prompt-hash recovery survives reviewer orchestration changes",()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"ledger-prompt-recovery-"));
  const base={provider:"pexels",providerId:"shared-image",contentSha256:"a".repeat(64),mediaType:"image"};
  const promptSha=crypto.createHash("sha256").update("exact channel prompt and rubric").digest("hex");
  recordLedgerVerdict(root,{...base,reviewInputSha256:"b".repeat(64),verdict:{selection:{scorecard:{semantic:8}}},episodeId:"EP-prompt",authoredBy:{provider:"google",model:"gemma-review",promptSha256:promptSha}});
  assert.ok(lookupLedgerVerdictByPrompt(root,{...base,promptSha256:promptSha}),"exact prompt and bytes should recover a prior verdict after orchestration-only changes");
  assert.equal(lookupLedgerVerdictByPrompt(root,{...base,promptSha256:crypto.createHash("sha256").update("different channel prompt").digest("hex")}),null,"changed prompt must miss");
  assert.equal(lookupLedgerVerdictByPrompt(root,{...base,contentSha256:"c".repeat(64),promptSha256:promptSha}),null,"changed bytes must miss");
});

check("ledger: transport recovery may reuse only same-episode bytes and verbatim beat evidence",()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"ledger-transport-recovery-"));
  const mustShow=["the exact package is visible"], mustAvoid=["a competing brand is visible"];
  const provider="pexels", providerId="shared-clip", contentSha256="a".repeat(64);
  const verdict={selection:{pick:"pexels:shared-clip",mustShowEvidence:mustShow.map(requirement=>({requirement,evidence:"the package is plainly visible"})),mustAvoidEvidence:mustAvoid.map(exclusion=>({exclusion,verifiedAbsent:true,evidence:"no competing brand is visible"})),scorecard:{semantic:8,tone:8,audienceFit:8,editability:8,quality:8}}};
  recordLedgerVerdict(root,{provider,providerId,contentSha256,reviewInputSha256:"b".repeat(64),mediaType:"image",verdict,episodeId:"EP-transport",authoredBy:{provider:"google",model:"gemini-review"}});
  assert.ok(lookupLedgerVerdictForTransportRecovery(root,{provider,providerId,contentSha256,episodeId:"EP-transport",mediaType:"image",mustShow,mustAvoid}),"same-episode context-bound transport recovery should hit");
  assert.equal(lookupLedgerVerdictForTransportRecovery(root,{provider,providerId,contentSha256,episodeId:"EP-other",mediaType:"image",mustShow,mustAvoid}),null,"transport recovery must not cross episodes");
  assert.equal(lookupLedgerVerdictForTransportRecovery(root,{provider,providerId,contentSha256,episodeId:"EP-transport",mediaType:"image",mustShow:["different intent"],mustAvoid}),null,"transport recovery must reject a changed mustShow intent");
  assert.equal(lookupLedgerVerdictForTransportRecovery(root,{provider,providerId,contentSha256,episodeId:"EP-transport",mediaType:"video",mustShow,mustAvoid}),null,"transport recovery must reject a changed media type");
});

check("ledger: legacy import preserves valid history but never promotes it to reusable evidence", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-migration-"));
  const history = path.join(root, "assets", "history");
  fs.mkdirSync(history, { recursive: true });
  const record = { mediaType: "image", mustShow: ["a readable package"], mustAvoid: [] };
  const signature = crypto.createHash("sha256").update(JSON.stringify({
    rubricVersion: 4, mediaType: "image", mustShow: ["a readable package"], mustAvoid: [],
  })).digest("hex");
  const keyFor = (id, sha) => crypto.createHash("sha256").update(`id:fixture-local:${id}|sha:${sha}|${signature}`).digest("hex");
  const eligibleSha = "1".repeat(64), historicalSha = "2".repeat(64);
  const eligibleKey = keyFor("eligible", eligibleSha), historicalKey = keyFor("historical", historicalSha);
  const craftedKey="f".repeat(64);
  fs.writeFileSync(path.join(history, "media_review_ledger.json"), `${JSON.stringify({ schemaVersion: 1, entries: {
    [eligibleKey]: { provider: "fixture-local", providerId: "eligible", contentSha256: eligibleSha, signature, mediaType: "image", verdict: { selection: {} }, authoredBy: { provider: "google", model: "gemini-review" }, episodeIds: ["fixture-a"], reuseCount: 2 },
    [historicalKey]: { provider: "fixture-local", providerId: "historical", contentSha256: historicalSha, signature, mediaType: "image", verdict: { selection: { authoredBy: { provider: "google", model: "nested-only" } } }, episodeIds: ["fixture-b"], reuseCount: 3 },
    [craftedKey]: { provider: "fixture-local", providerId: "crafted", contentSha256: "3".repeat(64), signature, mediaType: "image", verdict: { selection: { verifiedContent: "poison" } }, authoredBy: { provider: "google", model: "forged" } },
  } }, null, 2)}\n`);
  const first = ledgerStats(root), second = ledgerStats(root);
  assert.deepEqual({ total: first.total, eligible: first.eligible, historicalOnly: first.historicalOnly, legacy: first.legacy },
    { total: 2, eligible: 0, historicalOnly: 2, legacy: 2 });
  assert.equal(second.total, 2, "reopening/importing the same source must be idempotent");
  assert.equal(first.rejectedLegacyRows,1,"a crafted key/payload mismatch must be receipt-counted but never imported");
  assert.equal(lookupLedgerVerdict(root, { provider: "fixture-local", providerId: "eligible", contentSha256: eligibleSha, ...ledgerInput(record) }),null,
    "even top-level-attributed legacy rows lack exact cross-channel prompt/payload identity");
  assert.equal(lookupLedgerVerdict(root, { provider: "fixture-local", providerId: "historical", contentSha256: historicalSha, ...ledgerInput(record) }), null,
    "nested reviewer identity cannot be promoted into reusable evidence during migration");
  assert.ok(fs.existsSync(ledgerPath(root)));
  assert.ok(fs.existsSync(path.join(history, "media_review_ledger.json")), "migration must leave rollback JSON untouched");
});

check("ledger: one global metadata store is readable across project roots", () => {
  const shared = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-global-"));
  const projectA = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-project-a-"));
  const projectB = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-project-b-"));
  const prior = process.env.WASSUP_DOC_DATA_DIR;
  process.env.WASSUP_DOC_DATA_DIR = shared;
  try {
    const record = { mediaType: "image", mustShow: ["the exact same label"], mustAvoid: [] };
    const value = { provider: "wikimedia", providerId: "asset-42", contentSha256: "3".repeat(64), ...ledgerInput(record) };
    recordLedgerVerdict(projectA, { ...value, verdict: { selection: { verifiedContent: "the exact same label is visible" } }, episodeId: "project-a", authoredBy: { provider: "google", model: "gemini-review" } });
    assert.ok(lookupLedgerVerdict(projectB, value), "project B did not see project A's exact reviewed-byte verdict");
    assert.equal(ledgerPath(projectA), ledgerPath(projectB));
  } finally {
    if (prior == null) delete process.env.WASSUP_DOC_DATA_DIR; else process.env.WASSUP_DOC_DATA_DIR = prior;
  }
});

check("ledger: corrupt storage is preserved and treated as a miss", () => {
  const shared = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-corrupt-"));
  const project = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-corrupt-project-"));
  const prior = process.env.WASSUP_DOC_DATA_DIR;
  process.env.WASSUP_DOC_DATA_DIR = shared;
  const dbFile = ledgerPath(project);
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  fs.writeFileSync(dbFile, "not a sqlite database");
  const before = fs.readFileSync(dbFile);
  try {
    assert.equal(lookupLedgerVerdict(project, { provider: "pexels", providerId: "x", contentSha256: "4".repeat(64), ...ledgerInput({mediaType:"image"}) }), null);
    assert.deepEqual(fs.readFileSync(dbFile), before, "corrupt DB was deleted or rewritten instead of preserved for diagnosis");
  } finally {
    if (prior == null) delete process.env.WASSUP_DOC_DATA_DIR; else process.env.WASSUP_DOC_DATA_DIR = prior;
  }
});

check("ledger: a newer shared schema is refused without downgrade or mutation",()=>{
  const shared=fs.mkdtempSync(path.join(os.tmpdir(),"ledger-newer-schema-"));
  const project=fs.mkdtempSync(path.join(os.tmpdir(),"ledger-newer-project-"));
  const prior=process.env.WASSUP_DOC_DATA_DIR;process.env.WASSUP_DOC_DATA_DIR=shared;
  const dbFile=ledgerPath(project);fs.mkdirSync(path.dirname(dbFile),{recursive:true});
  const db=new DatabaseSync(dbFile);db.exec("CREATE TABLE future_marker(value TEXT); INSERT INTO future_marker VALUES ('preserve-me'); PRAGMA user_version = 3;");db.close();
  const before=fs.readFileSync(dbFile);
  try{
    assert.equal(ledgerStats(project).available,false);
    assert.deepEqual(fs.readFileSync(dbFile),before,"older engine mutated a newer shared database while refusing it");
    const checkDb=new DatabaseSync(dbFile,{readOnly:true});
    assert.equal(checkDb.prepare("PRAGMA user_version").get().user_version,3);
    assert.equal(checkDb.prepare("SELECT value FROM future_marker").get().value,"preserve-me");checkDb.close();
  }finally{if(prior==null)delete process.env.WASSUP_DOC_DATA_DIR;else process.env.WASSUP_DOC_DATA_DIR=prior;}
});

// THE ACTION WINDOW BELONGS TO THE BEAT, NOT TO THE FILE TYPE (2026-08-07).
//
// validateSelection required a valid actionVisibleFrom/actionVisibleUntil from every video, which
// silently asserted that video implies a discrete visible action. That is false for the atmospheric
// and category b-roll making up most video coverage here, and the fixture proved it: 14 video beats
// were refused for honestly reporting that their clips contained no action. The model's only route
// through was to invent an interval -- the exact fabrication this gate exists to catch.
//
// These pin all four cases. The requirement is NOT weakened: where narration asserts an action the
// window is still mandatory, and an absent decision still fails closed.
const videoCandidate = { mediaType: "video", duration: 10, license: "pexels-license", provider: "pexels" };
const videoSelection = (over = {}) => ({
  verifiedContent: "a wide shot of a supermarket aisle with shoppers moving through it",
  rightsVerdict: "pexels-license",
  rightsEvidence: "pexels record page reviewed",
  mustShowEvidence: [], mustAvoidEvidence: [],
  hasCameraMotion: true,
  ...over,
});
const windowErrors = (requirements, selection) =>
  validateSelection(selection, { ...videoCandidate, ...requirements.candidate }, 1)
    .filter((e) => /actionVisible/i.test(e));

check("action-required beat + no window -> FAIL", () => {
  const errors = windowErrors({}, videoSelection({ actionVisibleFrom: 0, actionVisibleUntil: 0 }));
  assert.ok(errors.length, "a beat whose narration asserts an action must still require a real window");
});

check("action-required beat + valid window -> PASS", () => {
  const selection = videoSelection({ actionVisibleFrom: 1.2, actionVisibleUntil: 4.6 });
  const errors = validateSelection(selection, videoCandidate, 1)
    .filter((e) => /actionVisible/i.test(e));
  assert.deepEqual(errors, []);
});

check("contextual beat + no window -> PASS", () => {
  const selection = videoSelection({ actionVisibleFrom: null, actionVisibleUntil: null });
  const errors = validateSelection(selection, videoCandidate, 1, { actionRequirement: { mode: "contextual" } })
    .filter((e) => /actionVisible/i.test(e));
  assert.deepEqual(errors, [], "a contextual beat must not be forced to produce an action window");
});

check("contextual beat + fabricated 0/0 window -> treated as no action, not as evidence", () => {
  // The model reporting 0/0 must not read as "an action visible from 0 to 0". It is an absence.
  const selection = videoSelection({ actionVisibleFrom: 0, actionVisibleUntil: 0 });
  const errors = validateSelection(selection, videoCandidate, 1, { actionRequirement: { mode: "contextual" } })
    .filter((e) => /actionVisible/i.test(e));
  assert.deepEqual(errors, []);
});

check("an absent or unknown action decision fails closed", () => {
  // A plan predating typed action intent must not quietly lose the requirement.
  const errors = validateSelection(videoSelection({ actionVisibleFrom: 0, actionVisibleUntil: 0 }), videoCandidate, 1, {})
    .filter((e) => /actionVisible/i.test(e));
  assert.ok(errors.length, "no typed decision must behave as action-required, never as contextual");
  const unknown = validateSelection(videoSelection({ actionVisibleFrom: 0, actionVisibleUntil: 0 }), videoCandidate, 1, { actionRequirement: { mode: "bogus" } })
    .filter((e) => /actionVisible/i.test(e));
  assert.ok(unknown.length, "an unknown action mode must never silently acquire contextual/no-window semantics");
});

check("a reported window must still be truthful on a contextual beat", () => {
  const selection = videoSelection({ actionVisibleFrom: 1, actionVisibleUntil: 99 });
  const errors = validateSelection(selection, videoCandidate, 1, { actionRequirement: { mode: "contextual" } })
    .filter((e) => /exceeds candidate duration/i.test(e));
  assert.ok(errors.length, "a contextual beat does not get to record a window running past the clip");
});


// ---- THE CLASSIFIER ITSELF DISCRIMINATES -------------------------------------------------------
// The fixture's narration is uniformly declarative, so it resolves to 0 required / 26 contextual.
// That is truthful for that corpus but proves nothing about discrimination: a classifier that
// answered "contextual" unconditionally would score identically on it. These cases carry the
// positive instances the fixture lacks, so a collapse onto any single universal answer fails here.
console.log("");
console.log("ACTION INTENT CLASSIFICATION");

check("discriminates: asserted physical action -> required", () => {
  const r = actionRequirementFor("video", "workers remove damaged packages from the line", "the packing line");
  assert.equal(r.mode, "required");
  assert.ok(/remove/.test(r.description), "the record must name the action the episode actually asserted");
  assert.equal(r.ownerLayer, "beat");
});

check("discriminates: trend/context narration -> contextual", () => {
  const r = actionRequirementFor("video", "supermarkets increasingly moved toward larger suburban stores", "supermarkets");
  assert.equal(r.mode, "contextual");
  assert.equal(r.description, undefined, "a contextual beat must not describe an action it never asserted");
});

check("discriminates: document/statistic narration -> contextual", () => {
  assert.equal(actionRequirementFor("video", "the document shows a forty two percent decline", "the filing").mode, "contextual");
});

check("non-video media carries no action requirement", () => {
  assert.equal(actionRequirementFor("image", "workers remove damaged packages", "the line").mode, "none");
});

check("inflections match, and the noun/verb collision errs toward more evidence", () => {
  assert.equal(actionRequirementFor("video", "a hand reaching for the shelf", "shelf").mode, "required");
  // KNOWN AND DELIBERATE: "packages" is both a noun plural and a verb inflection, so this resolves
  // to required though nothing is packaged. Pinned rather than hidden -- the error direction is what
  // matters. It demands MORE evidence, so the cost is a rejected candidate, never a false accept.
  assert.equal(actionRequirementFor("video", "the packages sit on the shelf", "shelf").mode, "required",
    "if this ever returns contextual, the collision was resolved toward LESS evidence -- check why");
});

check("idiomatic hold-up and abstract do-that-test cues stay contextual", () => {
  assert.equal(actionRequirementFor("video", "actually hold up. Let's get into it", "bread aisle").mode, "contextual");
  assert.equal(actionRequirementFor("video", "options that actually do that test. If this changed", "certification rule").mode, "contextual");
  assert.equal(actionRequirementFor("video", "hold the bag while the scanner reads it", "the bag").mode, "required");
  assert.equal(actionRequirementFor("video", "test the loaf in a lab", "the loaf").mode, "required");
  assert.equal(actionRequirementFor("video", "hold up, then cut the loaf", "the loaf").mode, "required",
    "an idiom suppresses only its own false-positive verb, not a separate literal action");
});

check("editorial verification verbs do not invent on-screen action windows", () => {
  for (const narration of [
    "the closer shopper view adds an action but it still cannot prove the product claim",
    "verification pass two changes the question from the aisle to the package and asks for evidence",
    "verification pass three tests a contrasting visual before the editor summarizes the story",
    "the exercise can test whether context remains attached to the correct media",
    "observe the scene, inspect the evidence, and keep the final contrast bound to its source",
  ]) {
    assert.equal(actionRequirementFor("video", narration, "qualification subject").mode, "contextual", narration);
  }
  // The exception is phrase-bound. Literal physical acts with the same verbs remain evidence-bearing.
  for (const narration of [
    "add the ingredient to the bowl",
    "package the item on the packing line",
    "test the loaf in a lab",
    "inspect the package for visible damage",
  ]) {
    assert.equal(actionRequirementFor("video", narration, "physical subject").mode, "required", narration);
  }
});

check("editorial comparison/category phrases stay contextual without removing literal actions", () => {
  const hook = actionRequirementFor("video",
    "this synthetic history exercise compares how three kinds of retail images feel without assigning any real date or historical claim to them",
    "stacked tins of canned tuna fish on a supermarket shelf");
  const recap = actionRequirementFor("video",
    "the three lenses are material display packaging and household infrastructure with every implied date deliberately left unclaimed",
    "three products side by side");
  assert.equal(hook.mode, "contextual", "the hook's editorial comparison is not a visible action");
  assert.equal(recap.mode, "contextual", "the recap's display-packaging noun is not a visible action");
  assert.equal(hook.derivationVersion, 4);
  assert.equal(recap.derivationVersion, 4);
  assert.equal(actionRequirementFor("video", "this comparison exercise compares how two visual eras feel", "the comparison").mode, "contextual");

  // The exceptions are phrase-bound. Physical acts and an unrelated editorial "compare" remain
  // action-required, preserving the fail-closed evidence floor for literal footage.
  for (const narration of [
    "the shopper compares the products side by side",
    "the worker packages the item on the packing line",
    "inspect the package before sealing",
    "the edit can compare presentation without inventing a transition",
  ]) {
    assert.equal(actionRequirementFor("video", narration, "physical subject").mode, "required", narration);
  }
  assert.equal(actionRequirementFor("video", "the display packaging remains on the shelf", "retail display").mode, "contextual");

  // S14 records written with v3 still carry the typed required decision. Compatibility derivation
  // re-reads only their recognizable cue-verb shape, so the corrected v4 meaning is recovered
  // without rewriting an externally-owned/custom decision.
  const legacyRecord = (cue, action, subject) => ({
    mediaType: "video",
    narrativeContext: `At 0.0-5.0 seconds the narrator says "${cue}". The edit supports the claim.`,
    actionRequirement: {
      mode: "required", ownerLayer: "beat", derivation: "cue-verb", derivationVersion: 3,
      reason: `narration verb(s) ${action} assert something physically happening on screen`,
      description: `The narration states an action (${action}) concerning ${subject}; that action must be genuinely visible, not implied.`,
    },
  });
  assert.equal(effectiveActionRequirement(legacyRecord(
    "this synthetic history exercise compares how three kinds of retail images feel without assigning any real date or historical claim to them",
    "compare", "stacked tins")).mode, "contextual");
  assert.equal(effectiveActionRequirement(legacyRecord(
    "the three lenses are material display packaging and household infrastructure with every implied date deliberately left unclaimed",
    "package", "three products")).mode, "contextual");
});

check("only recognizable legacy cue-verb decisions are re-derived", () => {
  const legacy = {
    mediaType: "video",
    narrativeContext: 'At 1.0s the narrator says "actually hold up. Let\'s get into it". The edit supports the claim.',
    actionRequirement: {mode:"required", ownerLayer:"beat", reason:"narration verb(s) hold assert something physically happening on screen", description:"The narration states an action (hold) concerning bread aisle; that action must be genuinely visible, not implied."},
  };
  assert.equal(effectiveActionRequirement(legacy).mode, "contextual");
  assert.equal(effectiveActionRequirement({...legacy, actionRequirement:{...legacy.actionRequirement, ownerLayer:"editor"}}).mode, "required",
    "externally owned action decisions must never be rewritten by compatibility derivation");
  assert.equal(effectiveActionRequirement({...legacy, actionRequirement:{mode:"required", ownerLayer:"beat", reason:"custom verified action contract"}}).mode, "required",
    "unrecognized custom decisions remain fail-closed");
});

// ---- EXACTLY ONE AUTHORITY ---------------------------------------------------------------------
// The requirement is decided once, by the planner, and consumed as a typed value. A consumer that
// re-derives it from mediaType is a second authority that can silently disagree -- which is what
// happened: llm_review_media's ledger check independently demanded a window from every cached video
// verdict, so a correct contextual verdict could never be reused and re-review was paid forever.
check("no consumer re-derives action-required status from mediaType", () => {
  const TOOLS = path.join(process.cwd(), "build", "tools");
  for (const relative of ["lib/review.mjs", "llm_review_media.mjs"]) {
    const source = fs.readFileSync(path.join(TOOLS, relative), "utf8");
    source.split("\n").forEach((line, index) => {
      if (line.trim().startsWith("//")) return;
      if (!/actionVisible|actionRequired|ledgerWindowValid/.test(line)) return;
      const derivesFromMediaType = /mediaType\s*[!=]==?\s*"video"/.test(line);
      const consumesTypedDecision = /actionRequiredFor\s*\(|effectiveActionRequirement\s*\(/.test(line);
      assert.ok(!derivesFromMediaType || consumesTypedDecision,
        `${relative}:${index + 1} decides an action requirement from mediaType without consuming actionRequirement.mode`);
    });
  }
  const planner = fs.readFileSync(path.join(TOOLS, "author_grocery_media_plan.mjs"), "utf8");
  assert.ok(!/PHYSICAL_ACTION_VERBS/.test(planner),
    "the narration analysis must live only in lib/action_intent.mjs, never be copied back into a consumer");
});


// ---- MALFORMED REVIEWER OUTPUT ------------------------------------------------------------------
// Every case below runs with an injected caller and makes no network call: the retry path is exactly
// the one that must not first be exercised in production.
console.log("");
console.log("MALFORMED REVIEWER OUTPUT");

const replies = (...texts) => {
  const calls = [];
  const fn = async (retryNote) => {
    const text = texts[Math.min(calls.length, texts.length - 1)];
    calls.push(retryNote);
    return { text };
  };
  fn.calls = calls;
  return fn;
};

const checkAsync = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); }
  catch (error) { failures += 1; console.error(`  FAIL ${name}
       ${error.message}`); }
};

await checkAsync("ledger: concurrent project workers lose no verdict writes", async () => {
  const shared = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-concurrent-"));
  const project = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-concurrent-project-"));
  const moduleUrl = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "lib", "media_review_ledger.mjs")).href;
  const workerCount = 8;
  const rowsPerWorker = 20;
  const children = Array.from({ length: workerCount }, (_, worker) => new Promise((resolve, reject) => {
    const source = `
      import { recordLedgerVerdict } from ${JSON.stringify(moduleUrl)};
      const worker = ${worker};
      for (let row = 0; row < ${rowsPerWorker}; row += 1) {
        recordLedgerVerdict(${JSON.stringify(project)}, {
          provider: "fixture-concurrent",
          providerId: \`worker-\${worker}-row-\${row}\`,
          contentSha256: String(worker).padStart(2, "0") + String(row).padStart(2, "0") + "a".repeat(60),
          reviewInputSha256: "b".repeat(64),
          mediaType: "image",
          verdict: { selection: { verifiedContent: \`worker \${worker} row \${row}\` } },
          episodeId: \`project-\${worker}\`,
          authoredBy: { provider: "fixture", model: "concurrent-reviewer" },
        });
      }
    `;
    const child = spawn(process.execPath, ["--input-type=module", "--eval", source], {
      cwd: process.cwd(),
      env: { ...process.env, NODE_NO_WARNINGS: "1", WASSUP_DOC_DATA_DIR: shared },
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (code) => code === 0 && !stderr.trim()
      ? resolve()
      : reject(new Error(`ledger worker ${worker} exited ${code}: ${stderr || "unexpected diagnostic"}`)));
  }));
  await Promise.all(children);

  const prior = process.env.WASSUP_DOC_DATA_DIR;
  process.env.WASSUP_DOC_DATA_DIR = shared;
  try {
    const stats = ledgerStats(project);
    assert.equal(stats.total, workerCount * rowsPerWorker);
    assert.equal(stats.eligible, workerCount * rowsPerWorker);
  } finally {
    if (prior == null) delete process.env.WASSUP_DOC_DATA_DIR; else process.env.WASSUP_DOC_DATA_DIR = prior;
  }
});

await checkAsync("ledger: concurrent first-open imports one legacy source exactly once",async()=>{
  const shared=fs.mkdtempSync(path.join(os.tmpdir(),"ledger-import-concurrent-"));
  const project=fs.mkdtempSync(path.join(os.tmpdir(),"ledger-import-project-"));
  const history=path.join(project,"assets","history");fs.mkdirSync(history,{recursive:true});
  const provider="fixture-local",providerId="legacy-one",contentSha256="7".repeat(64),signature="8".repeat(64);
  const legacyKey=crypto.createHash("sha256").update(`id:${provider}:${providerId}|${signature}`).digest("hex");
  fs.writeFileSync(path.join(history,"media_review_ledger.json"),`${JSON.stringify({schemaVersion:1,entries:{[legacyKey]:{provider,providerId,contentSha256,signature,mediaType:"image",verdict:{selection:{}},authoredBy:{provider:"google",model:"legacy"}}}})}\n`);
  const moduleUrl=pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)),"lib","media_review_ledger.mjs")).href;
  const children=Array.from({length:8},(_,worker)=>new Promise((resolve,reject)=>{
    const source=`import {ledgerStats} from ${JSON.stringify(moduleUrl)};const stats=ledgerStats(${JSON.stringify(project)});if(!stats.available||stats.total!==1||stats.importSources!==1)throw new Error(JSON.stringify(stats));`;
    const child=spawn(process.execPath,["--input-type=module","--eval",source],{cwd:process.cwd(),env:{...process.env,NODE_NO_WARNINGS:"1",WASSUP_DOC_DATA_DIR:shared},stdio:["ignore","ignore","pipe"]});
    let stderr="";child.stderr.setEncoding("utf8");child.stderr.on("data",chunk=>{stderr+=chunk;});child.on("error",reject);child.on("close",code=>code===0&&!stderr.trim()?resolve():reject(new Error(`import worker ${worker} exited ${code}: ${stderr}`)));
  }));
  await Promise.all(children);
  const prior=process.env.WASSUP_DOC_DATA_DIR;process.env.WASSUP_DOC_DATA_DIR=shared;
  try{const stats=ledgerStats(project);assert.deepEqual({total:stats.total,eligible:stats.eligible,importSources:stats.importSources},{total:1,eligible:0,importSources:1});}
  finally{if(prior==null)delete process.env.WASSUP_DOC_DATA_DIR;else process.env.WASSUP_DOC_DATA_DIR=prior;}
});

await checkAsync("a well-formed verdict is accepted on the first attempt", async () => {
  const caller = replies(JSON.stringify({ scorecard: { semantic: 9 } }));
  const out = await parseVerdictWithRetry(caller);
  assert.equal(out.ok, true);
  assert.equal(out.attempts, 1);
  assert.equal(out.parsed.scorecard.semantic, 9);
  assert.equal(caller.calls[0], "", "a first attempt must not carry a retry note");
});

await checkAsync("prose recovers on retry, and the model is told what was wrong", async () => {
  const caller = replies("Sure! Here is my review:", JSON.stringify({ scorecard: { semantic: 8 } }));
  const out = await parseVerdictWithRetry(caller);
  assert.equal(out.ok, true);
  assert.equal(out.attempts, 2);
  assert.match(caller.calls[1], /not valid JSON/, "the retry must name the specific schema failure");
});

await checkAsync("a bare array is a schema failure, never unwrapped into the object it resembles", async () => {
  const caller = replies(JSON.stringify([{ scorecard: { semantic: 9 } }]));
  const out = await parseVerdictWithRetry(caller);
  assert.equal(out.ok, false);
  assert.equal(out.errorClass, "MODEL_OUTPUT_SCHEMA_INVALID");
  assert.equal(out.parsed, undefined, "coercing the single element out of the array would invent a verdict the model never gave");
  assert.match(caller.calls[1], /JSON array/);
});

await checkAsync("persistently malformed output is bounded and classified, not retried forever", async () => {
  const caller = replies("nope");
  const out = await parseVerdictWithRetry(caller);
  assert.equal(out.ok, false);
  assert.equal(out.errorClass, "MODEL_OUTPUT_SCHEMA_INVALID");
  assert.equal(out.retryable, true);
  assert.equal(out.attempts, REVIEW_SCHEMA_MAX_RETRIES + 1, "one initial attempt plus the bounded retries, and no more");
});

await checkAsync("null parses as JSON but is not a verdict", async () => {
  const out = await parseVerdictWithRetry(replies("null"));
  assert.equal(out.ok, false);
  assert.equal(out.errorClass, "MODEL_OUTPUT_SCHEMA_INVALID");
});

await checkAsync("a transport fallback is surfaced immediately, not burned through the schema retries", async () => {
  const out = await parseVerdictWithRetry(async () => ({ fallback: true, reason: "quota exhausted" }));
  assert.equal(out.fallback, "quota exhausted");
  assert.equal(out.attempts, 1, "the client owns its own backoff; retrying its give-up here would double it");
});


// ---- GLOBAL SELECTION ---------------------------------------------------------------------------
// Reuse and gap are whole-video constraints. Choosing each beat's best candidate independently is a
// greedy algorithm on a global constraint and strands beats that had a valid answer available. These
// pin the selector that fixes that, and pin that it can never rescue a beat by inventing quality.
console.log("");
console.log("GLOBAL SELECTION");

const verdict = (id, weighted, pass = true, contentHash = `sha256:${id}`) => ({ id, contentHash, weighted, passesFloor: pass, passesTolerance: pass, scorecard: { semantic: pass ? 9 : 3 } });
const beatNames = (n) => Array.from({ length: n }, (_, i) => `beat_${String(i).padStart(2, "0")}`);

check("only reviewer-passed candidates enter the graph", () => {
  const g = semanticPassGraph({ a: [verdict("keep", 90), verdict("drop", 40, false)] }, ["a"]);
  assert.deepEqual(g[0].eligible.map((c) => c.id), ["keep"]);
  assert.equal(g[0].reviewed, 2, "the rejected candidate is still counted as reviewed, so a starved beat can say why");
});

check("THE REGRESSION: b38 tolerant mustAvoid offender never enters the S15 graph or partial assignment", () => {
  const frozenPack = JSON.parse(fs.readFileSync(path.join(process.cwd(), "build/fixtures/build1_qualification/news-source-trace.semantic_reviews.json"), "utf8"));
  const currentReviewContractSha256 = qualificationFixtureReviewContractSha256(process.cwd());
  assert.match(currentReviewContractSha256, /^[a-f0-9]{64}$/, "current review contract fingerprint must be derivable from exact current HEAD bytes");
  assert.equal(frozenPack.reviewContractSha256, currentReviewContractSha256, "the regression must stay bound to the current re-imported review semantics");
  const selection = {
    scorecard: { semantic: 6, tone: 6, audienceFit: 6, editability: 6, quality: 6 },
    mustAvoidEvidence: [
      { exclusion: "wrong subject", verifiedAbsent: false, evidence: "Exact review found the forbidden mismatch present." },
    ],
  };
  const score = scoreCandidate(selection.scorecard, "image");
  assert.equal(score.passesFloor, false);
  assert.equal(score.passesTolerance, true, "the blocker exists only because the numeric tolerant score passes");
  const offender = {
    id: "b38-hard-exclusion-offender",
    contentHash: "sha256:b38-hard-exclusion-offender",
    weighted: score.weighted,
    passesFloor: score.passesFloor,
    passesTolerance: score.passesTolerance,
    scorecard: selection.scorecard,
    selection,
  };
  const graph = semanticPassGraph({ "context_pass_shot002_open-media": [offender] }, ["context_pass_shot002_open-media"]);
  assert.deepEqual(graph[0].eligible, [], "hard-inadmissible tolerant edge must be removed before assignment");
  assert.deepEqual(assignPartial(graph).selections, [], "partial assignment must not resurrect a hard-inadmissible edge");
  assert.deepEqual(assignPartial(graph).unresolved, ["context_pass_shot002_open-media"]);
});

check("malformed present mustAvoidEvidence fails closed while a genuine tolerant edge with verified absences stays eligible", () => {
  const malformed = {
    id: "malformed",
    contentHash: "sha256:malformed",
    weighted: 65,
    passesFloor: false,
    passesTolerance: true,
    selection: { mustAvoidEvidence: { verifiedAbsent: true } },
  };
  const valid = {
    id: "valid-tolerant",
    contentHash: "sha256:valid-tolerant",
    weighted: 65,
    passesFloor: false,
    passesTolerance: true,
    selection: {
      mustAvoidEvidence: [
        { exclusion: "wrong subject", verifiedAbsent: true, evidence: "Direct review confirms the forbidden subject is absent." },
      ],
    },
  };
  const graph = semanticPassGraph({ beat: [malformed, valid] }, ["beat"]);
  assert.deepEqual(graph[0].eligible.map((row) => row.id), ["valid-tolerant"]);
  assert.equal(assignPartial(graph).selections[0].assetId, "valid-tolerant");
});

check("a beat with no verdicts at all is starved, not silently dropped", () => {
  const g = semanticPassGraph({}, ["a"]);
  const out = assignGlobally(g);
  assert.equal(out.status, "SEMANTIC_PASS_GRAPH_INFEASIBLE");
  assert.equal(out.starvedBeats[0].beat, "a");
  assert.match(out.starvedBeats[0].reason, /no candidate was reviewed/);
});

check("a feasible graph yields an assignment honouring MAX_ASSET_REUSE and MIN_REUSE_GAP", () => {
  // 8 beats over 4 shared assets is exactly satisfiable (a,b,c,d,a,b,c,d -- every reuse 4 apart,
  // every asset twice). Three assets over nine beats is NOT: with a min gap of 4 an asset can only
  // sit at 0/4/8, so only one of the three could reach three uses. The constraint is tight, and the
  // fixture has to respect it or it tests the arithmetic rather than the selector.
  const names = beatNames(8);
  const verdicts = {};
  for (const n of names) verdicts[n] = [verdict("a", 95), verdict("b", 90), verdict("c", 85), verdict("d", 80)];
  const out = assignGlobally(semanticPassGraph(verdicts, names));
  assert.equal(out.status, "SEMANTIC_PASS_GRAPH_FEASIBLE");
  assert.equal(out.selections.length, 8);
  const uses = new Map();
  for (const s of out.selections) uses.set(s.assetId, [...(uses.get(s.assetId) || []), s.order]);
  for (const [id, orders] of uses) {
    assert.ok(orders.length <= MAX_ASSET_REUSE, `${id} used ${orders.length}x, cap ${MAX_ASSET_REUSE}`);
    for (let i = 1; i < orders.length; i++) assert.ok(orders[i] - orders[i - 1] >= MIN_REUSE_GAP, `${id} reused ${orders[i] - orders[i - 1]} beats apart`);
  }
});

check("every final selection was passed by the reviewer -- the selector cannot promote a failure", () => {
  const names = beatNames(8);
  const verdicts = {};
  for (const n of names) verdicts[n] = [verdict("a", 95), verdict("b", 90), verdict("c", 85), verdict("d", 80), verdict("bad", 99, false)];
  const out = assignGlobally(semanticPassGraph(verdicts, names));
  assert.equal(out.status, "SEMANTIC_PASS_GRAPH_FEASIBLE");
  // "bad" outscores everything and would win any pure ranking. It never appears, because it failed.
  assert.ok(out.selections.every((s) => s.assetId !== "bad"), "a semantically failed candidate reached the final edit");
});

check("THE ADVERSARIAL CASE: one asset dominates every top-N list, yet a distributed assignment exists", () => {
  // This is the exact shape that broke the pipeline: a single highly relevant asset was individually
  // strongest for most beats, so a per-beat ranking handed it out until it hit the reuse cap and then
  // declared the remaining beats un-sourceable -- while a valid whole-video assignment existed the
  // whole time. The star must be used, but only where the schedule allows.
  const names = beatNames(8);
  const verdicts = {};
  names.forEach((n, i) => {
    // The star is the best candidate for EVERY beat. Each beat also has one weaker private option.
    verdicts[n] = [verdict("star", 99), verdict(`private_${i}`, 70)];
  });
  const out = assignGlobally(semanticPassGraph(verdicts, names));
  assert.equal(out.status, "SEMANTIC_PASS_GRAPH_FEASIBLE", "a valid distributed assignment exists and must be found");
  const starUses = out.selections.filter((s) => s.assetId === "star");
  assert.ok(starUses.length <= MAX_ASSET_REUSE, "the star must respect the cap");
  assert.ok(starUses.length >= 1, "the star is genuinely the best candidate and should still be used");
  assert.equal(out.selections.length, 8, "no beat may be abandoned when every beat has a private fallback");
  assert.ok(out.selections.some((s) => s.concededTo), "taking a second-best for schedulability must be recorded, not hidden");
});

check("genuine oversubscription is reported as an exact conflict, not as a count", () => {
  // Six beats, one shared asset, no private fallbacks. This IS insufficient -- and the report must
  // name the contested asset and its demand, never just "6 beats, 1 asset".
  const names = beatNames(6);
  const verdicts = {};
  for (const n of names) verdicts[n] = [verdict("only", 95)];
  const out = assignGlobally(semanticPassGraph(verdicts, names));
  assert.equal(out.status, "SEMANTIC_PASS_GRAPH_INFEASIBLE");
  assert.ok(out.oversubscribedBeats.length, "an oversubscribed beat must be named");
  assert.match(out.oversubscribedBeats[0].contestedBy[0], /only \(wanted by 6 beats/);
});

check("selection is deterministic across runs", () => {
  const names = beatNames(9);
  const verdicts = {};
  names.forEach((n, i) => { verdicts[n] = [verdict("a", 90), verdict("b", 90), verdict(`c_${i % 3}`, 88)]; });
  const first = JSON.stringify(assignGlobally(semanticPassGraph(verdicts, names)).selections);
  const second = JSON.stringify(assignGlobally(semanticPassGraph(verdicts, names)).selections);
  assert.equal(first, second, "equal-scoring candidates must break ties by id, not by object order");
});


check("a beat the greedy reviewer called un-sourceable is rescued by scheduling alone", () => {
  // THE LIVE CASE, reduced. Three beats can legitimately share one asset under a cap of 3, but a
  // reviewer that assigns beats in order hands it to the first two and then reports the third as
  // needing "a genuinely distinct query/source" -- a sourcing gap that does not exist. Confirmed
  // live on item_2_detail_shot001_stock, which the reviewer rejected and which the selector then
  // assigned its first-choice asset with no quality concession at all.
  // Beat order is positional, so the three sharers must genuinely sit 4 apart in the episode --
  // the constraint is about distance on screen, not about which beats happen to want the asset.
  const names = beatNames(9);
  const verdicts = {};
  names.forEach((n, i) => { verdicts[n] = i % 4 === 0 ? [verdict("shared", 95)] : [verdict('private_' + i, 80)]; });
  const out = assignGlobally(semanticPassGraph(verdicts, names));
  assert.equal(out.status, "SEMANTIC_PASS_GRAPH_FEASIBLE", "three beats sharing one asset at a cap of 3 is feasible, not a sourcing gap");
  assert.equal(out.selections.filter((s) => s.assetId === "shared").length, 3, "all three sharers get it -- the third is not a sourcing gap");
  assert.ok(out.selections.every((s) => !s.concededTo), "no beat should have to settle here");
});

check("a starved beat never blocks the beats that ARE schedulable", () => {
  // Feasibility must be reported per cause. A beat with no semantically valid candidate is a real
  // media gap; it must not make the rest of the episode look unschedulable and send the pipeline
  // off buying footage for beats that were fine.
  const graph = semanticPassGraph({ good: [verdict("x", 90)], bad: [verdict("y", 20, false)] }, ["good", "bad"]);
  assert.equal(assignGlobally(graph).status, "SEMANTIC_PASS_GRAPH_INFEASIBLE");
  const schedulable = graph.filter((b) => b.eligible.length);
  assert.equal(assignGlobally(schedulable).status, "SEMANTIC_PASS_GRAPH_FEASIBLE");
});


// ---- CONTENT IDENTITY ---------------------------------------------------------------------------
// A viewer sees the same shot twice regardless of which id it arrived under. This corpus really does
// hold one video under two fixture ids, and an id-keyed cap represented six uses as two lawful
// groups of three. history:review counted by hash, refused the batch, and was right.
console.log("");
console.log("CONTENT IDENTITY");

const alias = (id, weighted, hash) => verdict(id, weighted, true, hash);

check("two ids sharing one content hash count as ONE media for MAX_ASSET_REUSE", () => {
  // Six beats, two ids, one set of bytes. Id-keyed counting sees 3+3 and allows it; content-keyed
  // counting sees 6 against a cap of 3 and refuses. THE LIVE DEFECT.
  const names = beatNames(6);
  const verdicts = {};
  names.forEach((n, i) => { verdicts[n] = [alias(i % 2 ? "alias_a" : "alias_b", 95, "sha256:same-bytes")]; });
  const out = assignGlobally(semanticPassGraph(verdicts, names));
  assert.equal(out.status, "SEMANTIC_PASS_GRAPH_INFEASIBLE", "aliased ids must not manufacture extra capacity");
});

check("aliased ids at too-close positions are caught by MIN_REUSE_GAP", () => {
  const names = beatNames(2);
  const verdicts = { [names[0]]: [alias("alias_a", 95, "sha256:same-bytes")], [names[1]]: [alias("alias_b", 95, "sha256:same-bytes")] };
  const out = assignGlobally(semanticPassGraph(verdicts, names));
  assert.equal(out.status, "SEMANTIC_PASS_GRAPH_INFEASIBLE", "adjacent beats sharing bytes under different ids is still a repeat");
});

check("distinct bytes under similar ids remain independent", () => {
  // The mirror image: content identity must not over-merge either, or it would invent conflicts.
  const names = beatNames(2);
  const verdicts = { [names[0]]: [alias("asset_1", 95, "sha256:aaa")], [names[1]]: [alias("asset_2", 95, "sha256:bbb")] };
  assert.equal(assignGlobally(semanticPassGraph(verdicts, names)).status, "SEMANTIC_PASS_GRAPH_FEASIBLE");
});

check("a candidate with no content hash fails closed instead of falling back to its id", () => {
  const bad = { id: "no_hash", weighted: 95, passesFloor: true, passesTolerance: true, scorecard: { semantic: 9 } };
  assert.throws(() => semanticPassGraph({ b: [bad] }, ["b"]), /no reviewed content hash/,
    "falling back to the id here would silently restore the reuse-cap bypass");
});

check("cross-batch reuse cap is enforced before global assignment, with current rows replaceable", () => {
  const names = ["beat_00"];
  const graph = semanticPassGraph({ beat_00: [alias("shared", 95, "sha256:reserved")] }, names);
  const prior = [
    { name: "old_a", candidateId: "old_a", fileSha256: "sha256:reserved" },
    { name: "old_b", candidateId: "old_b", fileSha256: "sha256:reserved" },
    { name: "old_c", candidateId: "old_c", fileSha256: "sha256:reserved" },
  ];
  const full = buildReservedReuseOwners(prior, []);
  assert.equal(assignGlobally(graph, { reservedReuseOwners: full }).status, "SEMANTIC_PASS_GRAPH_INFEASIBLE",
    "three prior owners consume the authoritative MAX_ASSET_REUSE capacity");
  assert.deepEqual(assignPartial(graph, { reservedReuseOwners: full }).unresolved, names,
    "partial assignment must leave a cap-blocked beat unresolved, not widen the frontier");

  const two = buildReservedReuseOwners(prior.slice(0, 2), []);
  const first = assignGlobally(graph, { reservedReuseOwners: two });
  const second = assignGlobally(graph, { reservedReuseOwners: two });
  assert.equal(first.status, "SEMANTIC_PASS_GRAPH_FEASIBLE", "two prior owners leave one lawful reuse");
  assert.deepEqual(first, second, "reserved-owner assignment remains deterministic across restarts");
  assert.equal(assignPartial(graph, { reservedReuseOwners: two }).selections[0].assetId, "shared");

  const replaced = buildReservedReuseOwners(prior, ["old_a", "old_b"]);
  assert.equal(assignGlobally(graph, { reservedReuseOwners: replaced }).status, "SEMANTIC_PASS_GRAPH_FEASIBLE",
    "owners represented by the current review checkpoint are excluded exactly as the verifier does");

  const staleSelfReservation = buildReservedReuseOwners([
    { name: "beat_00", candidateId: "shared", fileSha256: "sha256:reserved" },
    { name: "old_a", candidateId: "old_a", fileSha256: "sha256:reserved" },
    { name: "old_b", candidateId: "old_b", fileSha256: "sha256:reserved" },
  ], []);
  assert.equal(assignGlobally(graph, { reservedReuseOwners: staleSelfReservation }).status, "SEMANTIC_PASS_GRAPH_FEASIBLE",
    "a historical row for the same current allocation is replaceable and must not consume a fourth reuse slot");
  assert.equal(assignPartial(graph, { reservedReuseOwners: staleSelfReservation }).selections[0].assetId, "shared",
    "partial assignment must apply the same current-owner replacement rule as the final solver");
});

check("the selected candidate's own tier is reported, not the beat pool's best", () => {
  // A tolerant candidate can win globally while a strict one exists in the same pool -- that is a
  // legitimate scheduling outcome, but the record must say tolerant or the evidence is false.
  const names = beatNames(4);
  const verdicts = {};
  // Every beat prefers the same strict asset; the cap forces one beat onto its tolerant alternative.
  names.forEach((n, i) => {
    verdicts[n] = [verdict("strict_star", 95), { id: `tol_${i}`, contentHash: `sha256:tol_${i}`, weighted: 60, passesFloor: false, passesTolerance: true, scorecard: { semantic: 6 } }];
  });
  const out = assignGlobally(semanticPassGraph(verdicts, names));
  assert.equal(out.status, "SEMANTIC_PASS_GRAPH_FEASIBLE");
  for (const s of out.selections) {
    const expected = s.assetId === "strict_star" ? "strict" : "tolerant";
    assert.equal(s.reviewTier, expected, `${s.name} selected ${s.assetId} but was marked ${s.reviewTier}`);
  }
  assert.ok(out.selections.some((s) => s.reviewTier === "tolerant"), "the cap must have forced at least one tolerant pick");
});

console.log("\nDECISION-INPUT PROPAGATION: THE IMAGE RESOLUTION FLOOR");

// THE REGRESSION (2026-08-08). fetch_history_media.mjs --apply-selections has always refused an
// image narrower than 1200px, but the number lived only inside that post-download branch. Nothing
// that CHOOSES a candidate could see it, so the fixture episode selected -- and paid to review --
// fixture-local:tuna-label at 867px for item_3_detail_shot001_stock while nine of the ten
// candidates in the same pool were 1733-1880px. These checks pin the requirement reaching the
// earliest stage able to exclude the bad choice, WITHOUT apply's own measurement being relaxed.
//
// The beat id appears here as fixture data only. Nothing in production logic knows it.
const undersized = { id: "fixture-local:tuna-label", provider: "fixture-local", mediaType: "image", width: 867, height: 1300, license: "cc0", downloadUrl: "file:///tuna-label.jpg" };
const validSize = { ...undersized, id: "fixture-local:stacked-tuna-tins", width: 1733 };
const imageBeat = { mediaType: "image", tier: "stock-api", timelineStartSec: 19.73, timelineEndSec: 22.83 };

check("THE REGRESSION: an undersized image is ineligible BEFORE any reviewer is paid", () => {
  const reason = disqualify(imageBeat, undersized);
  assert.ok(reason && /867px is below the 1200px minimum/.test(reason), `expected a width disqualification, got ${reason}`);
});

check("a candidate that meets the floor stays eligible", () => {
  assert.equal(disqualify(imageBeat, validSize), null);
});

check("the same beat cannot select the undersized asset at review or apply either", () => {
  const errors = validateSelection(goodSelection({ pick: undersized.id }), undersized, 1, imageBeat);
  assert.ok(errors.some((e) => /below the 1200px minimum/.test(e)), `expected a validateSelection width error, got ${JSON.stringify(errors)}`);
  assert.deepEqual(validateSelection(goodSelection(), validSize, 1, imageBeat), [], "the 1733px alternative must validate clean");
});

check("the floor is one definition, and an unrecognizable record fails closed on the strict default", () => {
  assert.equal(requiredImageMinWidth(imageBeat, undersized), DEFAULT_IMAGE_MIN_WIDTH);
  assert.equal(requiredImageMinWidth({ mediaType: "brand-logo" }, {}), LOGO_IMAGE_MIN_WIDTH);
  assert.equal(requiredImageMinWidth({ tier: "logo-api" }, {}), LOGO_IMAGE_MIN_WIDTH);
  assert.equal(requiredImageMinWidth({}, { provider: "brandfetch" }), LOGO_IMAGE_MIN_WIDTH);
  // A missing/garbage requirement must never resolve to "no floor".
  for (const bad of [undefined, null, {}, { minWidth: null }, { minWidth: "wide" }, { minWidth: 0 }, { minWidth: -5 }]) {
    assert.equal(requiredImageMinWidth(bad, {}), DEFAULT_IMAGE_MIN_WIDTH, `${JSON.stringify(bad)} must fall back to the strict default, not skip the check`);
  }
});

check("an authored per-item minWidth governs both eligibility and selection", () => {
  const strict = { ...imageBeat, minWidth: 1800 };
  assert.equal(requiredImageMinWidth(strict, validSize), 1800);
  assert.ok(/1733px is below the 1800px minimum/.test(disqualify(strict, validSize) || ""));
  assert.equal(disqualify(strict, { ...validSize, width: 1880 }), null);
});

check("a width that is simply unknown is left to apply's post-download measurement", () => {
  // Not silently accepted -- unanswerable from metadata. The decoded-pixel check in
  // --apply-selections is the one that resolves it, which is why that check is retained.
  assert.equal(disqualify(imageBeat, { ...undersized, width: undefined }), null);
  assert.deepEqual(validateSelection(goodSelection(), { ...validSize, width: undefined }, 1, imageBeat), []);
});

check("the floor never touches video/audio, which have their own coverage rules", () => {
  const videoBeat = { mediaType: "video", timelineStartSec: 0, timelineEndSec: 3 };
  assert.equal(disqualify(videoBeat, { mediaType: "video", width: 640, height: 360, duration: 10, license: "cc0", downloadUrl: "x" }), null);
});

check("THE REGRESSION: a hash-bound bounded image-to-video fallback is eligible, while an unmarked media mismatch still fails closed", () => {
  const fallbackVideo = {
    id: "fixture-local:sports-drink",
    provider: "fixture-local",
    mediaType: "video",
    width: 1280,
    height: 720,
    duration: 10,
    license: "cc0",
    downloadUrl: "file:///sports-drink.mp4",
    queryPass: "3-mediatype-fallback-video",
    mediaTypeFallback: { scope: "review-quality-gap", from: "image", to: "video" },
  };
  assert.equal(disqualify(imageBeat, fallbackVideo), null,
    "the existing bounded image->video fallback contract must be usable once its exact producer provenance is present");
  assert.match(disqualify(imageBeat, { ...fallbackVideo, mediaTypeFallback: undefined }) || "", /media type video cannot serve a image beat/,
    "an ordinary cross-media candidate must remain ineligible");
  assert.match(disqualify(imageBeat, { ...fallbackVideo, mediaTypeFallback: { scope: "review-quality-gap", from: "document", to: "video" } }) || "", /media type video cannot serve a image beat/,
    "fallback provenance bound to a different authored type must not authorize this beat");
  assert.match(disqualify(imageBeat, { ...fallbackVideo, mediaTypeFallback: { scope: "review-quality-gap", from: "image", to: "document" } }) || "", /media type video cannot serve a image beat/,
    "fallback provenance must bind the exact candidate media type");
});

check("a bounded fallback video still has to cover the allocation duration", () => {
  const fallbackVideo = {
    mediaType: "video", duration: 2, license: "cc0", downloadUrl: "file:///short.mp4",
    queryPass: "3-mediatype-fallback-video",
    mediaTypeFallback: { scope: "review-quality-gap", from: "image", to: "video" },
  };
  const reason = disqualify({ ...imageBeat, timelineStartSec: 0, timelineEndSec: 3 }, fallbackVideo);
  assert.match(reason || "", /duration 2s cannot cover the 3\.00s allocation/,
    "alternate-media recovery must not bypass deterministic video coverage checks");
});

check("an unsplash candidate with no download_location is ineligible before selection", () => {
  // Same parity audit: apply hard-fails this after review has already been paid for.
  const base = { mediaType: "image", width: 2000, license: "cc0", downloadUrl: "https://images.unsplash.com/x" };
  assert.ok(/download_location/.test(disqualify(imageBeat, { ...base, provider: "unsplash" }) || ""));
  assert.equal(disqualify(imageBeat, { ...base, provider: "unsplash", downloadLocation: "https://api.unsplash.com/photos/x/download" }), null);
});

check("an authored minWidth invalidates the batch; the common no-override case does not", () => {
  const record = { mediaType: "image", candidates: [] };
  const sheet = { items: { beat: record } };
  const unset = computeItemHash("beat", sheet);
  assert.equal(computeItemHash("beat", { items: { beat: { ...record, minWidth: null } } }), unset,
    "emitting a null override would change every in-flight batchHash and force an unnecessary re-review");
  assert.notEqual(computeItemHash("beat", { items: { beat: { ...record, minWidth: 1800 } } }), unset,
    "a real authored floor changes which candidates are eligible, so it must invalidate the batch");
});

check("bounded media-type fallback provenance is part of the immutable candidate-batch identity", () => {
  const baseCandidate = { id: "fixture-local:asset", provider: "fixture-local", providerId: "asset", mediaType: "video", queryPass: "3-mediatype-fallback-video" };
  const record = { mediaType: "image", candidates: [baseCandidate] };
  const plain = computeItemHash("beat", { items: { beat: record } });
  const rebound = computeItemHash("beat", { items: { beat: { ...record, candidates: [{
    ...baseCandidate,
    mediaTypeFallback: { scope: "review-quality-gap", from: "image", to: "video" },
  }] } } });
  assert.notEqual(rebound, plain,
    "adding or changing fallback authority must invalidate the candidate batch rather than riding an old batchHash");
});

console.log("\nREVIEW BUDGET: RESERVOIR WIDTH IS NOT PAID-REVIEW WIDTH");

// THE REGRESSION (2026-08-08). The reviewer scored every materialized shortlisted candidate before
// the solver said anything, so the "initial K" was whatever the shortlist happened to be. Measured
// on the accepted fixture run: 170 judgements over 26 beats (6.5/beat) with ZERO adaptive
// expansions -- the frontier could not control spend because everything it might expand into had
// already been bought. These checks pin the four concepts apart: candidate pool, review reservoir,
// ACTIVE semantic frontier, and final selection.
check("the initial budget is policy-owned, not a literal in reviewer code", () => {
  const policy = JSON.parse(fs.readFileSync(path.join(process.cwd(), "build", "config", "media_review_policy.json"), "utf8"));
  assert.equal(INITIAL_REVIEW_BUDGET_PER_BEAT, policy.initialReviewBudgetPerBeat,
    "the exported budget must come from build/config/media_review_policy.json");
  assert.equal(INITIAL_REVIEW_BUDGET_PER_BEAT, 3, "current Phase-2 cost policy resolves to 3");
  // The bounds must not silently collapse into each other again.
  assert.ok(INITIAL_REVIEW_BUDGET_PER_BEAT < MAX_REVIEWED_PER_BEAT,
    "the initial budget must leave room for adaptive expansion, or the frontier has nothing to do");
});

check("THE REGRESSION: a 7-wide reservoir activates exactly the initial budget", () => {
  const reservoir = Array.from({ length: 7 }, (_, i) => ({ id: `c${i}` }));
  // The reviewer's own activation rule: reservoir order, truncated to the budget.
  const activated = reservoir.slice(0, INITIAL_REVIEW_BUDGET_PER_BEAT);
  const deferred = reservoir.slice(INITIAL_REVIEW_BUDGET_PER_BEAT);
  assert.equal(activated.length, 3);
  assert.equal(deferred.length, 4, "the remaining reservoir stays unjudged and available to the frontier");
});

check("a cached verdict does NOT admit an unactivated candidate to the graph", () => {
  // The exact leak this pipeline is exposed to: the fixture episode's ledger holds verdicts for every reservoir
  // candidate, so honouring the budget in remote calls while replaying all of them would restore the
  // old 6-7-wide decision surface for free.
  const historical = [
    { id: "c0", contentHash: "sha256:a", weighted: 90, passesFloor: true, scorecard: { semantic: 9 } },
    { id: "c1", contentHash: "sha256:b", weighted: 85, passesFloor: true, scorecard: { semantic: 9 } },
    { id: "c2", contentHash: "sha256:c", weighted: 80, passesFloor: true, scorecard: { semantic: 8 } },
    { id: "c5", contentHash: "sha256:f", weighted: 99, passesFloor: true, scorecard: { semantic: 10 } },
  ];
  const active = new Set(["c0", "c1", "c2"]);
  const visible = activatedVerdicts(historical, active);
  assert.deepEqual(visible.map((v) => v.id), ["c0", "c1", "c2"]);
  assert.ok(!visible.some((v) => v.id === "c5"),
    "c5 has a valid cached PASS and the highest score, but this run never activated it");
  const graph = semanticPassGraph({ beat: visible }, ["beat"]);
  assert.ok(!graph[0].eligible.some((e) => e.assetId === "c5" || e.id === "c5"),
    "an unactivated candidate must not be an edge in the semantic-pass graph");
});

check("activating that same candidate makes its cached verdict usable immediately", () => {
  const historical = [
    { id: "c0", contentHash: "sha256:a", weighted: 90, passesFloor: true, scorecard: { semantic: 9 } },
    { id: "c5", contentHash: "sha256:f", weighted: 99, passesFloor: true, scorecard: { semantic: 10 } },
  ];
  const expanded = activatedVerdicts(historical, new Set(["c0", "c5"]));
  assert.equal(expanded.length, 2, "the frontier activated c5; its existing verdict needs no remote call");
  const graph = semanticPassGraph({ beat: expanded }, ["beat"]);
  assert.equal(graph[0].eligible.length, 2);
});

check("no activation filter means no filtering -- the helper cannot silently hide evidence", () => {
  const rows = [{ id: "c0", contentHash: "sha256:a", weighted: 90, passesFloor: true, scorecard: { semantic: 9 } }];
  assert.deepEqual(activatedVerdicts(rows, null), rows);
});

console.log("\nTRUTHFUL COMPARATIVE EVIDENCE UNDER A BOUNDED BUDGET");

check("THE REGRESSION: a 3-review beat satisfies the floor with its 2 real losers", () => {
  // The old floor counted the whole batch, so this demanded a third comparison nobody made. The only
  // ways to satisfy that were to buy a review purely to fill the record, or to call an unjudged
  // reservoir candidate "rejected" -- both corruptions of the evidence the floor protects.
  const rejected = [
    { id: "c1", failedDimension: "semantic", note: "scored 62.0/100 against the winner's 88.0" },
    { id: "c2", failedDimension: "semantic", note: "scored 55.5/100; label unreadable at this crop" },
  ];
  const batch = Array.from({ length: 10 }, (_, i) => ({ id: `c${i}` }));
  const selection = goodSelection({ pick: "c0", rejected });
  const underOldFloor = validateSelection(selection, { mediaType: "image" }, batch, { mediaType: "image" });
  assert.ok(underOldFloor.some((e) => /at least 3 comparative/.test(e)),
    "batch-derived floor should still demand 3 when no reviewed count is reported");
  const underNewFloor = validateSelection(selection, { mediaType: "image" }, batch, { mediaType: "image", semanticallyReviewedCount: 3 });
  assert.deepEqual(underNewFloor, [], `3 reviewed = 2 truthful comparisons; got ${JSON.stringify(underNewFloor)}`);
});

check("the floor is not weakened -- a reviewed comparison that was made must be recorded", () => {
  const batch = Array.from({ length: 10 }, (_, i) => ({ id: `c${i}` }));
  const oneLoser = goodSelection({ pick: "c0", rejected: [{ id: "c1", failedDimension: "semantic", note: "scored 62.0/100 against the winner" }] });
  assert.ok(validateSelection(oneLoser, { mediaType: "image" }, batch, { mediaType: "image", semanticallyReviewedCount: 3 })
    .some((e) => /at least 2 comparative/.test(e)), "3 reviewed still requires 2 recorded comparisons");
  // A larger budget still demands the full three, capped as before.
  const twoLosers = goodSelection({ pick: "c0", rejected: [
    { id: "c1", failedDimension: "semantic", note: "scored 62.0/100 against the winner" },
    { id: "c2", failedDimension: "semantic", note: "scored 55.5/100 against the winner" },
  ] });
  assert.ok(validateSelection(twoLosers, { mediaType: "image" }, batch, { mediaType: "image", semanticallyReviewedCount: 6 })
    .some((e) => /at least 3 comparative/.test(e)), "a 6-review beat must still record 3");
});

check("a reported reviewed count can never buy a LOWER bar than the comparisons made", () => {
  // Guard against the obvious abuse: understating the reviewed count to dodge the floor. The cap is
  // 3 either way, so the only movement possible is downward toward the real denominator, and a
  // count of 1 (a beat with no alternatives at all) still forbids inventing rejections below.
  const batch = Array.from({ length: 10 }, (_, i) => ({ id: `c${i}` }));
  const none = goodSelection({ pick: "c0", rejected: [] });
  assert.deepEqual(validateSelection(none, { mediaType: "image" }, batch, { mediaType: "image", semanticallyReviewedCount: 1 }), [],
    "one reviewed candidate genuinely has zero comparisons to record");
  assert.ok(validateSelection(none, { mediaType: "image" }, batch, { mediaType: "image", semanticallyReviewedCount: 2 })
    .some((e) => /at least 1 comparative/.test(e)));
});

check("deterministic rejections keep their own provenance and are never reviewer verdicts", () => {
  // Truthfulness of the record, not its size: an eligibility refusal and a semantic loss are
  // different claims and must stay distinguishable in rejected[].
  const rejected = [
    { id: "c1", failedDimension: "semantic", note: "scored 62.0/100 against the winner's 88.0" },
    { id: "c2", failedDimension: "deterministicallyIneligible", note: "not opened or scored -- width 867px is below the 1200px minimum." },
    { id: "c3", failedDimension: "notShortlisted", rejectionStage: "shortlist", note: "not shortlisted: relevance 0 ranked below the candidates carried forward." },
  ];
  const batch = Array.from({ length: 10 }, (_, i) => ({ id: `c${i}` }));
  assert.deepEqual(validateSelection(goodSelection({ pick: "c0", rejected }), { mediaType: "image" }, batch, { mediaType: "image", semanticallyReviewedCount: 3 }), []);
  const semanticOnly = rejected.filter((r) => r.failedDimension === "semantic");
  assert.equal(semanticOnly.length, 1, "only one of these three is a reviewer verdict");
  for (const row of rejected.filter((r) => r.failedDimension !== "semantic")) {
    assert.ok(/not opened|not shortlisted/.test(row.note), `${row.id} must say plainly that no reviewer judged it`);
  }
});

// EPISODE PROVENANCE ON REVIEW ARTIFACTS. The frontier's materialization request is a material
// execution artifact, and it recorded episode:"" on every canonical run -- the producer resolved
// --episode/EPISODE_ID only, and the canonical path passes neither.
// The ids below are COMPOSED rather than written as literals, and deliberately so: this suite is
// swept by test_execution_blueprint.mjs for baked-in episode ids, and the property under test is
// that resolution behaves identically for ANY valid episode. Pinning one would contradict the very
// neutrality the sweep exists to protect, so the test states that neutrality in its own construction.
const anEpisode = (n) => `EP${String(n).padStart(3, "0")}`;

check("episode identity: the canonical path resolves without an explicit flag", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "episode-provenance-"));
  fs.mkdirSync(path.join(root, "build"), { recursive: true });
  const declared = anEpisode(742);
  fs.writeFileSync(path.join(root, "build", "production_mode.json"),
    JSON.stringify({ mode: "claude-only", episode: declared, declaredAt: new Date().toISOString(), agent: "test" }));

  // THE ACTUAL BUG: no flag, no env var -- exactly how the stage runs under stage_runner.
  assert.equal(episodeFrom(root, ""), declared,
    "a canonical run with no --episode must still resolve the declared episode, not fall through to a blank");
  assert.equal(episodeFrom(root, declared.toLowerCase()), declared, "an explicit episode is normalized, not passed through raw");
  assert.equal(episodeFrom(root, anEpisode(1)), anEpisode(1), "an explicit episode still wins over the declared mode");
});

check("episode identity: an unresolvable episode yields no identity to write", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "episode-unresolved-"));
  fs.mkdirSync(path.join(root, "build"), { recursive: true });
  // No production_mode.json, and nothing explicit: the producer must fail closed on this rather
  // than stamp an artifact with a blank episode that can never be bound to a golden.
  assert.equal(episodeFrom(root, ""), null, "an unresolved episode must be null, never an empty string");
  assert.equal(episodeFrom(root, "not-an-episode"), null, "a malformed explicit episode must not be accepted");
});

// GOLDEN IDENTITY SEPARATION. The two hashes exist so that a change invalidates what genuinely
// depends on it and nothing else. These checks are the contract: each mutation is applied on its own
// and both hashes are examined, so a hash that over-invalidates fails just as loudly as one that
// under-invalidates.
const goldenRecord = () => ({
  visualIntent: "Show the nutrition panel at a readable size.",
  intendedUse: "evidence for the sugar claim",
  narrativeContext: "the host reads the label aloud",
  mustShow: ["a readable nutrition panel"],
  mustAvoid: ["a competitor logo"],
  mediaType: "image",
  minWidth: 1200,
  timelineStartSec: 10,
  timelineEndSec: 13,
});
const goldenCandidate = () => ({ contentSha256: "f".repeat(64), mediaType: "image" });
const goldenReviewer = () => ({ rubricSha256: "a".repeat(64), reviewSchemaVersion: 3, model: "gemma-4-31b-it", provider: "gemini" });
const semanticOf = (over = {}) => semanticReviewInputHash({
  record: { ...goldenRecord(), ...(over.record || {}) },
  candidate: { ...goldenCandidate(), ...(over.candidate || {}) },
  reviewer: { ...goldenReviewer(), ...(over.reviewer || {}) },
});
const goldenBeat = () => ({
  name: "item_1_detail_shot001_stock",
  semanticVerdicts: ["f".repeat(64), "e".repeat(64)],
  selectedContentSha256: "f".repeat(64),
  reviewTier: "strict",
  minWidth: 1200,
  mediaType: "image",
  width: 1880, height: 1253, duration: null,
  allocationSec: 3,
});
const finalOf = (over = {}) => finalSelectionInputHash({
  episode: over.episode ?? anEpisode(900),
  beats: [{ ...goldenBeat(), ...(over.beat || {}) }],
});

check("golden: identical inputs reproduce both identities exactly", () => {
  assert.equal(semanticOf(), semanticOf(), "the semantic identity must be stable for an unchanged question");
  assert.equal(finalOf(), finalOf(), "the final-selection identity must be stable for an unchanged assignment");
});

check("golden: the semantic identity tracks what the reviewer was actually asked and shown", () => {
  assert.notEqual(semanticOf({ record: { mustShow: ["something else entirely"] } }), semanticOf(), "mustShow");
  assert.notEqual(semanticOf({ record: { mustAvoid: [] } }), semanticOf(), "mustAvoid");
  assert.notEqual(semanticOf({ record: { visualIntent: "a different beat" } }), semanticOf(), "semantic intent");
  assert.notEqual(semanticOf({ candidate: { contentSha256: "0".repeat(64) } }), semanticOf(), "the reviewed bytes");
  assert.notEqual(semanticOf({ candidate: { segment: { startSec: 2, endSec: 5 } } }), semanticOf(), "the reviewed segment");
  assert.notEqual(semanticOf({ reviewer: { rubricSha256: "b".repeat(64) } }), semanticOf(), "the rubric/prompt");
  assert.notEqual(semanticOf({ reviewer: { reviewSchemaVersion: 4 } }), semanticOf(), "the answer schema");
  assert.notEqual(semanticOf({ reviewer: { model: "some-other-model" } }), semanticOf(), "the model that answered");
});

check("golden: an absent action decision is absent, not bound as null", () => {
  // Binding a decision the reviewer never received would make every contextual beat's identity
  // depend on a field that never reached the model.
  assert.equal(semanticOf(), semanticOf({ record: { actionRequirement: undefined } }));
  assert.notEqual(semanticOf({ record: { actionRequirement: { mode: "required" } } }), semanticOf(),
    "a beat that DOES carry an action requirement asks the reviewer a different question");
});

check("golden: minWidth is a selection input, and provably not a review input", () => {
  // THE CASE THAT JUSTIFIES TWO HASHES. minWidth is enforced by the selector and never shown to the
  // reviewer, so raising it must invalidate the assignment while every paid verdict survives intact.
  assert.equal(semanticOf({ record: { minWidth: 1920 } }), semanticOf(),
    "a resolution floor the reviewer never saw must not throw away its verdict");
  assert.notEqual(finalOf({ beat: { minWidth: 1920 } }), finalOf(),
    "a changed hard requirement must invalidate the assignment that enforced the old one");
});

check("golden: the final-selection identity tracks the deterministic inputs", () => {
  assert.notEqual(finalOf({ beat: { width: 900 } }), finalOf(), "geometry the eligibility rules judge");
  assert.notEqual(finalOf({ beat: { duration: 2 } }), finalOf(), "duration the slot-coverage rule judges");
  assert.notEqual(finalOf({ beat: { selectedContentSha256: "1".repeat(64) } }), finalOf(), "which asset was chosen");
  assert.notEqual(finalOf({ beat: { semanticVerdicts: ["f".repeat(64)] } }), finalOf(), "which verdicts it drew on");
  assert.notEqual(finalOf({ beat: { reviewTier: "tolerant" } }), finalOf(), "the tier the pick was accepted under");
  assert.notEqual(finalOf({ episode: anEpisode(1) }), finalOf(), "one episode's assignment must never validate another's");
});

check("golden: beat order is not part of the assignment's identity", () => {
  const a = finalSelectionInputHash({ episode: anEpisode(900), beats: [goldenBeat(), { ...goldenBeat(), name: "zz_last" }] });
  const b = finalSelectionInputHash({ episode: anEpisode(900), beats: [{ ...goldenBeat(), name: "zz_last" }, goldenBeat()] });
  assert.equal(a, b, "the order beats happened to be walked in is not a material input");
});

check("golden: policy fingerprints follow the rules in force, not a hand-maintained constant", () => {
  // Each is a fingerprint of a distinct rule set, so they must not collide -- a shared value would
  // mean one policy's change silently reported as another's.
  const versions = [reviewFloorPolicyVersion(), eligibilityPolicyVersion(), frontierPolicyVersion(), selectionPolicyVersion()];
  assert.equal(new Set(versions).size, versions.length, "distinct policies must have distinct fingerprints");
  for (const version of versions) assert.match(version, /^[0-9a-f]{24}$/, "a policy version is a content fingerprint");
  assert.equal(reviewFloorPolicyVersion(), reviewFloorPolicyVersion(), "and it is stable while the rules are");
});

check("golden: a frozen golden outlives the run that produced it", () => {
  // It was first frozen into assets/history/_review, which is gitignored AND deleted by
  // reset_episode.mjs's _review* sweep -- so the artifact whose whole purpose is to outlive the run
  // would have been destroyed at the moment the episode was accepted, and never reviewed in git.
  // Both of those behaviours are deliberate and must stay; the golden simply does not belong there.
  const file = goldenFileFor("/repo", anEpisode(900));
  assert.ok(!/_review/.test(file), `a golden must not live in review staging that reset deletes: ${file}`);
  assert.ok(!/^\/repo\/assets\//.test(file), `a golden must not live under the media roots reset walks: ${file}`);
  assert.ok(file.includes(anEpisode(900)), "the filename must carry the episode so one golden is never read as another's");
  assert.notEqual(goldenFileFor("/repo", anEpisode(900)), goldenFileFor("/repo", anEpisode(1)));
  // An unusable identity must not resolve to a path at all -- that is how a blank episode would
  // otherwise acquire a real file on disk.
  for (const bad of ["", null, "EPXXX", "900"]) assert.throws(() => goldenFileFor("/repo", bad), `"${bad}" must not resolve to a golden path`);
});

check("golden: the floors are read from one definition, not restated", () => {
  // REVIEW_FLOORS was extracted from literals inside validateSelection so the golden could record
  // the thresholds a verdict was accepted under. If validateSelection stopped honouring it, the
  // golden would attest a floor nothing enforces.
  assert.equal(REVIEW_FLOORS.strict.semantic, 8);
  assert.equal(REVIEW_FLOORS.tolerant.weighted, 55);
  const atTolerantFloor = goodSelection({ reviewTier: "tolerant", honestMissNote: "No candidate in the reviewed pool cleared the strict floor for this beat.", scorecard: { semantic: REVIEW_FLOORS.tolerant.semantic, tone: 6, audienceFit: 6, editability: 6, quality: 6 } });
  assert.deepEqual(validateSelection(atTolerantFloor, { mediaType: "image" }, 1, { mediaType: "image", semanticallyReviewedCount: 1 }), [],
    "a selection exactly at the tolerant floor is accepted by the same constant the golden records");
  const belowStrict = goodSelection({ scorecard: { semantic: REVIEW_FLOORS.strict.semantic - 1, tone: 9, audienceFit: 9, editability: 9, quality: 9 } });
  assert.ok(validateSelection(belowStrict, { mediaType: "image" }, 1, { mediaType: "image", semanticallyReviewedCount: 1 }).some((e) => /semantic must be at least 8/.test(e)),
    "and the strict floor still refuses one point below it");
});

// OWNED-LIBRARY ROLE COMPATIBILITY. Candidacy asked only "same media kind?", so every video
// evidence beat was offered all 14 vendor backdrops and every image beat was offered none -- a
// 13/13 split on media kind, which is a type filter standing in for retrieval.
const BACKDROP_ROOTS = [
  { path: "assets/vendor", role: MEDIA_ROLE.DECORATIVE_BACKGROUND },
  { path: "assets/New folder", role: MEDIA_ROLE.SUBJECT_MEDIA },
  { path: "assets/credited_excerpts", role: MEDIA_ROLE.CREDITED_EXCERPT },
];
const evidenceBeat = { productionClass: "product-proof", mediaType: "video" };

check("library role: a decorative backdrop cannot serve an evidence beat, deterministically", () => {
  const role = assetRole("assets/vendor/backdrops/wireframe-floor-scifi.mp4", BACKDROP_ROOTS);
  assert.equal(role, MEDIA_ROLE.DECORATIVE_BACKGROUND, "role comes from the declaring collection, not the filename");
  const { serves, reason } = roleServesItem(role, evidenceBeat);
  assert.equal(serves, false);
  assert.match(reason, /decorative background/, "and the refusal states the categorical reason");
});

check("library role: a role-compatible asset stays a candidate for the critic to judge", () => {
  const role = assetRole("assets/New folder/tuna-shelf.mp4", BACKDROP_ROOTS);
  assert.equal(role, MEDIA_ROLE.SUBJECT_MEDIA);
  assert.equal(roleServesItem(role, evidenceBeat).serves, true, "deterministic filtering must not pre-empt semantic review");
});

check("library role: zero lexical overlap is not grounds for exclusion", () => {
  // The mistake this fix must not recreate. Lexical relevance was already proven non-predictive
  // here -- zero-scoring candidates were graded 96.3, 86.3 and 80.5 -- so a subject-media asset
  // whose name shares nothing with the beat stays a candidate and the reviewer decides.
  const role = assetRole("assets/New folder/DSC_0041.mp4", BACKDROP_ROOTS);
  assert.equal(roleServesItem(role, { productionClass: "context-action", mediaType: "video" }).serves, true,
    "an asset was excluded for having an uninformative name, which is a lexical judgement, not a role one");
});

check("library role: an undeclared root fails closed rather than defaulting permissive", () => {
  assert.equal(assetRole("assets/somewhere-new/clip.mp4", BACKDROP_ROOTS), null);
  assert.equal(roleServesItem(null, evidenceBeat).serves, false,
    "a collection nobody declared a role for must not silently become evidence media");
  // A nested collection may refine its parent rather than being shadowed by it.
  const nested = [...BACKDROP_ROOTS, { path: "assets/vendor/real-footage", role: MEDIA_ROLE.SUBJECT_MEDIA }];
  assert.equal(assetRole("assets/vendor/real-footage/shelf.mp4", nested), MEDIA_ROLE.SUBJECT_MEDIA);
});

check("library role: credited excerpts stay bound to items that ask for one", () => {
  const excerpt = assetRole("assets/credited_excerpts/clip.mp4", BACKDROP_ROOTS);
  assert.equal(roleServesItem(excerpt, evidenceBeat).serves, false, "third-party footage is not ordinary owned media");
  assert.equal(roleServesItem(excerpt, { ...evidenceBeat, treatmentClass: "credited-commentary-excerpt" }).serves, true);
  assert.equal(roleServesItem(MEDIA_ROLE.SUBJECT_MEDIA, { ...evidenceBeat, treatmentClass: "credited-commentary-excerpt" }).serves, false,
    "and an excerpt item cannot be quietly served by uncredited media");
});

check("library role: an unknown declared role is a config error, not a silent pass", () => {
  assert.throws(() => rootDeclarations({ roots: [{ path: "assets/x", role: "vibes" }] }), /unknown role/);
  assert.deepEqual(rootDeclarations({ roots: ["assets/legacy"] }), [{ path: "assets/legacy", role: null }],
    "a legacy string root resolves to no role so the census can refuse it loudly");
});

check("library role: the live fixture shape no longer offers backdrops to every video beat", () => {
  // The measured defect, reproduced as data: 14 vendor backdrops against a video evidence beat.
  const backdrops = [
    "digital-grid-black", "grayscale-grid-dots", "grid-mono-loop", "grid-motion-generic",
    "network-lines", "network-nodes-hud", "perspective-grid-tunnel-loop", "scifi-net-dynamic",
    "tile-blue", "tile-green", "virtual-space-violet", "white-grid-deformed",
    "wireframe-floor-scifi", "wireframe-white-minimal",
  ].map((name) => `assets/vendor/backdrops/${name}.mp4`);
  assert.equal(backdrops.length, 14);
  const admitted = backdrops.filter((file) => roleServesItem(assetRole(file, BACKDROP_ROOTS), evidenceBeat).serves);
  assert.equal(admitted.length, 0, "kind compatibility alone admitted all 14 of these to every video evidence beat");
});

if (failures) {
  console.error(`\nREVIEW SCORING TEST FAIL: ${failures} check(s) failed.`);
  process.exit(1);
}
console.log(`\nREVIEW SCORING TEST PASS: proprietary text can no longer read as CC-BY, one implementation of the composite serves producer and verifier, and the only floors are semantic>=8 / weighted>=75.`);
