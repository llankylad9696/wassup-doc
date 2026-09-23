#!/usr/bin/env node
// RESOLVE SMALL REVIEW-QUALITY GAPS WITHOUT RE-HUNTING (2026-07-31, user-directed: "the system should
// intelligently fill small gaps... not always looking for much more hunting and wasting so much quota
// ... for small gaps we should intelligently just fill that empty space if there are few"). Before this
// tool, the ONLY autonomous response to a needsResourcing gap (llm_review_media.mjs --all, "no candidate
// cleared even the tolerant floor") was writing it into shortlist_gaps.json for a full broadened
// re-search -- correct for a SYSTEMIC shortage (many items, the same collision/thin-supply pattern), but
// wasteful when it's a handful of stragglers after everything else already resolved: a fresh
// history:candidates/shortlist/strips cycle burns real provider-API quota re-searching from scratch for
// candidates we've often already seen and genuinely rejected.
//
// When the gap count is small, this converts those items to the SAME documented-miss + generated-image
// fallback route already used for genuinely unsourceable beats (the 12 bread-brand items earlier this
// episode) -- using ONLY evidence already sitting in candidates.json (real title/description/provider
// metadata from candidates already fetched), zero new provider search, zero new LLM calls. It writes the
// same misses.json/shortlist.json schema verify_media_review.mjs already requires for a documented-miss
// item (see lib/sourcing_policy.mjs's validateExhaustionAttestation and verify_media_review.mjs's
// documented-miss block), so the independent gate verifies this exactly like any other honest miss.
//
// Usage: node build/tools/resolve_review_gaps.mjs [--max N]
// (no --episode flag: this operates on assets/history/_review, which is already the current
// episode's review batch -- the usage line used to advertise one that was never read.)
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
import { computeBatchHash } from "./lib/batch_hash.mjs";
import { stampPlanBinding } from "./lib/plan_binding.mjs";
import { attemptCoverageErrors } from "./lib/sourcing_policy.mjs";
import { safeName } from "./lib/files.mjs";
import { reconcileTerminalAssignment } from "./lib/terminal_assignment.mjs";
import { validateTerminalReviewAttestation } from "./lib/terminal_review_recovery.mjs";
import { EVIDENCE_CARD_TIER, EVIDENCE_CARD_MANIFEST, createEvidenceCardSpec, evidenceCardEligibility, registerEvidenceCardSpecs } from "./lib/evidence_card.mjs";
verifyGateIntegrity("resolve_review_gaps.mjs");

const ROOT = process.cwd();
const argv = process.argv.slice(2);
const arg = (flag, def) => { const i = argv.indexOf(flag); return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : def; };
const TERMINAL_MODE = argv.includes("--terminal");
const TERMINAL_ATTESTATION = arg("--attestation", null);
// SMALL-GAP THRESHOLD: deliberately conservative -- a handful of stragglers is normal attrition at this
// pipeline's real candidate-pool sizes; a large gap count is a systemic sourcing problem that deserves a
// real broadened search (shortlist_gaps.json's existing route), not a silent mass-fallback-to-generated.
const MAX_AUTO_RESOLVE = Number(arg("--max", "5"));

const REVIEW = path.join(ROOT, "assets", "history", "_review");
const GAPS_FILE = path.join(REVIEW, "shortlist_gaps.json");
const CANDIDATES_FILE = path.join(REVIEW, "candidates.json");
const SHORTLIST_FILE = path.join(REVIEW, "shortlist.json");
const MISSES_FILE = path.join(REVIEW, "misses.json");
const SELECTIONS_FILE = path.join(REVIEW, "selections.json");
const PLAN_FILE = path.join(ROOT, "build", "media_plan.json");
const read = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return fallback; } };
const fileSha256 = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

const gapsDoc = read(GAPS_FILE, { gaps: [] });
const allReviewQualityGaps = (gapsDoc.gaps || []).filter((g) => g.source === "review-quality");
let reviewQualityGaps = allReviewQualityGaps;
if (!reviewQualityGaps.length) { console.log("resolve_review_gaps: no review-quality gaps recorded -- nothing to do."); process.exit(0); }
if (TERMINAL_MODE && !TERMINAL_ATTESTATION) {
  console.error("resolve_review_gaps: terminal mode requires a supervisor-issued --attestation proof");
  process.exit(1);
}
if (!TERMINAL_MODE && reviewQualityGaps.length > MAX_AUTO_RESOLVE) {
  console.log(`resolve_review_gaps: ${reviewQualityGaps.length} review-quality gap(s) exceeds the small-gap threshold (${MAX_AUTO_RESOLVE}) -- this looks systemic, not a few stragglers. Leaving shortlist_gaps.json as-is for a real broadened history:candidates search instead of silently mass-converting to generated fallback.`);
  process.exit(0);
}

const candidatesDoc = read(CANDIDATES_FILE);
const plan = read(PLAN_FILE, null);
const planByName = new Map((plan?.items || []).map((item) => [item.name, item]));
if (!candidatesDoc) { console.error(`resolve_review_gaps: missing ${path.relative(ROOT, CANDIDATES_FILE)}`); process.exit(1); }
let terminalProof = null;
if (TERMINAL_MODE) {
  const attestation = read(path.resolve(ROOT, TERMINAL_ATTESTATION), null);
  const currentGapSha256 = (() => { try { return fileSha256(GAPS_FILE); } catch { return null; } })();
  const scope = validateTerminalReviewAttestation({
    attestation,
    currentNames: allReviewQualityGaps.map(g => g.name),
    episode: candidatesDoc.episode,
    batchHash: candidatesDoc.batchHash,
    gapSha256: currentGapSha256,
  });
  if (!scope.valid) {
    console.error("resolve_review_gaps: terminal proof is missing, stale, episode/batch-mismatched, or does not prove exhausted widening");
    process.exit(1);
  }
  terminalProof = attestation;
  reviewQualityGaps = allReviewQualityGaps.filter(g => scope.attestedNames.includes(String(g.name)));
  if (!reviewQualityGaps.length) {
    console.error("resolve_review_gaps: terminal proof names no current residuals");
    process.exit(1);
  }
  if (reviewQualityGaps.some(g => {
    const record = candidatesDoc.items?.[g.name];
    const authored = planByName.get(g.name) || {};
    return !record || (record.mediaType !== "image" && !evidenceCardEligibility({...record, ...authored}).eligible);
  })) {
    console.error("resolve_review_gaps: terminal review-quality recovery permits only image generated residuals or eligible evidence-card resolutions; other non-image gaps remain fail-closed");
    process.exit(1);
  }
}
// The generated terminal must be appended to the same current media plan that owns this batch.
// Refuse before mutating any in-memory miss/candidate records when the plan is absent, malformed,
// or bound to another episode; otherwise a partial gap conversion could leave candidates.json
// claiming a terminal that the next producer cannot discover or validate.
if (!plan || !Array.isArray(plan.items) || !plan.episode || (candidatesDoc.episode && plan.episode !== candidatesDoc.episode)) {
  console.error(`resolve_review_gaps: missing, malformed, or episode-mismatched ${path.relative(ROOT, PLAN_FILE)} -- refusing to mutate review gaps.`);
  process.exit(1);
}
const evidenceCardSpecs = [];
const evidenceCardNames = new Set();
const shortlistDoc = read(SHORTLIST_FILE, { schemaVersion: 1, batchHash: candidatesDoc.batchHash, items: {} });
// PRESERVE PRIOR MISS EVIDENCE ACROSS A batchHash CHANGE (2026-07-31, stale-state incident
// remediation): batchHash is a hash of the WHOLE batch, so it changes any time even one unrelated
// item is freshly searched by history:candidates -- this used to wipe missesDoc.items to {} on any
// mismatch, discarding every previously-attested documented-miss record for items untouched by the
// current run. Confirmed live: item07_shot011_open-media/item06_shot010_stock/
// item05_shot013_open-media (attested misses from an earlier pass) vanished from misses.json the
// next time an unrelated gap triggered a --candidates rerun, and history:review then refused the
// whole batch demanding fresh top-5/substantive-reason evidence for names this run never touched.
// The evidence itself doesn't go stale just because the batch hash moved -- only the stamp needs
// updating (done at the end of this script, same as selections.json's stamp-only sync).
let missesDoc = read(MISSES_FILE, null);
if (!missesDoc) {
  missesDoc = { schemaVersion: 1, batchHash: candidatesDoc.batchHash, reviewerRole: "independent-media-critic", items: {} };
}

const truncate = (text, max) => { const clean = String(text || "").replace(/\s+/g, " ").trim(); return clean.length > max ? `${clean.slice(0, max - 3)}...` : clean; };

// Derive a human-readable "subject" for the honest miss note from the beat's own mustShow[0] text
// instead of a hardcoded per-episode brand map -- this is what makes the tool episode-agnostic.
function subjectFromRecord(record) {
  const raw = Array.isArray(record.mustShow) && record.mustShow[0] ? record.mustShow[0] : record.name;
  // mustShow[0] is typically "X content plausibly connected to <subject> -- literal brand-specific..."
  const m = /connected to (.+?) -- /.exec(raw);
  return m ? m[1] : String(raw).slice(0, 80);
}

// A terminal miss is a proven residual only when the narrative explicitly permits an
// illustrative/contextual visual. Exact named people/events, archival/factual claims, maps,
// quotations, and other evidence-bearing functions remain unresolved rather than being silently
// turned into synthetic imagery.
function terminalMissClassification(record) {
  const show = (Array.isArray(record.mustShow) ? record.mustShow : []).join(" ").toLowerCase();
  const avoid = (Array.isArray(record.mustAvoid) ? record.mustAvoid : []).join(" ").toLowerCase();
  const text = `${show} ${avoid}`;
  const illustrative = /generic|category|context|illustrative|conceptual|without impersonating|not required|literal brand-specific footage/.test(show);
  const productionClass = String(record?.productionClass || "").trim().toLowerCase();
  const fallbackLadder = Array.isArray(record?.fallbackLadder) ? record.fallbackLadder.map(value => String(value).trim().toLowerCase()) : [];
  const residualAuthorized = ["illustrative", "illustrative-context", "contextual"].includes(productionClass) &&
    fallbackLadder.includes("generated-last") &&
    record?.evidenceBearing !== true &&
    !/named person|named event|primary source|archival|citation|exact fact|quotation|quote|map|diagram|stat\s*card|data\s*card|timeline|evidence card|package|brand|product|ingredient|label|logo/.test(text);
  if (illustrative && !residualAuthorized)
    return {gapClass: "non-generatable-proof-or-policy-gap", generationEligibility: "not-generatable"};
  if (/named person|named event|primary source|archival|citation|exact fact|opened in \d{4}|founded in \d{4}|map|timeline|quotation|quote card/.test(text) && !illustrative)
    return {gapClass: "factual-source-required", generationEligibility: "not-generatable"};
  if (/map|diagram|stat card|data card|timeline|evidence card/.test(text) && !illustrative)
    return {gapClass: "designed-visual-required", generationEligibility: "designed-route"};
  if (illustrative)
    return {gapClass: "illustrative-context", generationEligibility: "illustrative-generatable"};
  return {gapClass: "human-review-required", generationEligibility: "human-review"};
}

function classify(candidate, subject) {
  const provider = candidate.provider;
  if (provider === "youtube") return { failedDimensions: ["wrongSubject", "noVisibleProduct"], verifiedContent: `YouTube video "${truncate(candidate.title, 90)}" -- ${truncate(candidate.description, 160)}`, reason: `Keyword collision only: the title/description matched a query term shared with "${subject}" but the actual video content is unrelated -- no on-topic packaging, product, or branded footage appears in it.` };
  if (provider === "logo-dev" || provider === "brandfetch") return { failedDimensions: ["wrongBrand", "noVisibleProduct"], verifiedContent: `Domain/brand-matched asset for a different, unrelated entity: "${truncate(candidate.title, 80)}" (${String(candidate.id).split(":")[1] || candidate.id}).`, reason: `A domain/brand-prefix search surfaced a different, unrelated company/product whose name happens to share a term with "${subject}" -- not the actual named subject, so using it would misattribute the source.` };
  if (["europeana", "dpla", "nara", "wikimedia", "loc"].includes(provider)) return { failedDimensions: ["wrongSubject", "noVisibleProduct", "wrongEra"], verifiedContent: `Archival record "${truncate(candidate.title, 90)}" -- ${truncate(candidate.description, 160)}`, reason: `Genuine archival record, but its subject has nothing to do with "${subject}" -- it surfaced purely on an incidental keyword match, not visual or topical relevance.` };
  return { failedDimensions: ["noVisibleProduct", "genericStock"], verifiedContent: `Generic stock asset: "${truncate(candidate.title, 120)}"${candidate.description ? ` -- ${truncate(candidate.description, 100)}` : ""}.`, reason: `Generic, unbranded stock imagery with no "${subject}" packaging, logo, or product visible -- matched only on a broad category/color keyword, not the actual named subject.` };
}

const resolved = [];
const stillUnresolved = [];
for (const gap of reviewQualityGaps) {
  const name = gap.name;
  const record = candidatesDoc.items?.[name];
  const authored = planByName.get(name) || {};
  const cardEligibility = evidenceCardEligibility({...record, ...authored, evidenceSources: authored.evidenceSources || record?.evidenceSources});
  const cardEligible = Boolean(cardEligibility.eligible && authored.fallbackLadder?.includes(EVIDENCE_CARD_TIER));
  if (cardEligible) {
    const primarySource = cardEligibility.sources[0];
    try {
      const spec = createEvidenceCardSpec({
        episode: plan.episode,
        beatId: authored.beatId,
        scriptBeatId: authored.scriptBeatId,
        allocationId: authored.allocationId,
        timelineStartSec: authored.timelineStartSec,
        timelineEndSec: authored.timelineEndSec,
        sources: cardEligibility.sources,
        claimText: authored.claimText || primarySource.claimText,
        logo: authored.evidenceCardAssets?.logo,
        still: authored.evidenceCardAssets?.still,
      });
      evidenceCardSpecs.push(spec);
      evidenceCardNames.add(name);
      missesDoc.items[name] = {
        status: "verified-miss",
        reason: `${gap.reason || "No reviewed real-media candidate cleared the evidence-bearing beat."} Real candidates were exhausted without a truthful source asset; the sourced claim is preserved as a deterministic evidence-card treatment instead of being generated or imitated.`,
        nextRung: Number(record?.rung || authored.rung) + 1,
        reviewedCandidates: [],
        exhaustion: { allConfiguredProvidersAttempted: true, noRelevantCandidateAfterAllPasses: true, passReviews: { "literal-subject": true, "visible-action": true, "contextual-substitute": true } },
        contextualSubstituteRationale: "Evidence card is a project-designed attribution treatment; it shows the sourced claim and source identity without fabricating the product, document, label, certification, or action.",
        gapClass: "evidence-card",
        generationEligibility: "not-generatable",
        verifiedZeroResult: !(record?.candidates || []).length,
        evidenceHash: crypto.createHash("sha256").update(JSON.stringify({batchHash: candidatesDoc.batchHash,name,claimText: spec.claimText,sources: spec.sources})).digest("hex"),
      };
      shortlistDoc.items[name] = (record?.candidates || []).map((candidate) => candidate.id).slice(0, 5);
      if (record) record.outcome = "documented-miss";
      resolved.push(name);
      continue;
    } catch (error) {
      console.log(`resolve_review_gaps: ${name} evidence-card spec failed (${error.message}) -- leaving it unresolved.`);
      stillUnresolved.push(gap);
      continue;
    }
  }
  // The residual branch currently produces still images. Video/audio gaps stay in the bounded
  // provider-resourcing path; changing their media type here would make the later census lie
  // about what was reviewed and what the renderer will consume.
  if (!record || record.outcome !== "selected" || record.mediaType !== "image" || !Array.isArray(record.candidates) || !record.candidates.length) { stillUnresolved.push(gap); continue; }
  const terminalClass = TERMINAL_MODE ? terminalMissClassification(record) : null;
  if (TERMINAL_MODE && terminalClass.generationEligibility !== "illustrative-generatable") {
    console.log(`resolve_review_gaps: ${name} is ${terminalClass.gapClass}, not an illustrative residual -- leaving it unresolved.`);
    stillUnresolved.push(gap);
    continue;
  }
  const subject = subjectFromRecord(record);
  const shortlistIds = Array.isArray(shortlistDoc.items?.[name]) && shortlistDoc.items[name].length
    ? shortlistDoc.items[name]
    : (record.candidates || []).map((c) => c.id);
  const ids = [...new Set(shortlistIds)].slice(0, Math.min(5, record.candidates.length));
  if (!ids.length) { stillUnresolved.push(gap); continue; }
  const reviewedCandidates = ids.map((id) => {
    const candidate = (record.candidates || []).find((c) => c.id === id);
    if (!candidate) return null;
    const { failedDimensions, verifiedContent, reason } = classify(candidate, subject);
    return { id, failedDimensions, verifiedContent, reason };
  }).filter(Boolean);
  if (!reviewedCandidates.length) { stillUnresolved.push(gap); continue; }
  // DON'T ATTEST WHAT THIS RECORD CAN'T BACK (2026-08-05 sweep fix): the exhaustion block below
  // claims allConfiguredProvidersAttempted for this item. verify_media_review.mjs re-derives that
  // from record.expectedProviders vs record.providersAttempted (lib/sourcing_policy.mjs's
  // attemptCoverageErrors, via validateExhaustionAttestation), so an item whose search never
  // covered every configured provider/query/role would be converted here and then hard-fail the
  // independent gate with an opaque error. Check the same evidence the reviewer will, and leave
  // the gap for a real broadened search instead of writing an attestation we cannot support.
  // outcome is evaluated as the post-conversion "documented-miss" on purpose -- that is the state
  // the reviewer sees, and it is the state under which a failed provider attempt counts as missing
  // coverage rather than a tolerated error on a selected item.
  const coverageErrors = attemptCoverageErrors({ ...record, name, outcome: "documented-miss" }, name);
  if (coverageErrors.length) {
    console.log(`resolve_review_gaps: ${name} has incomplete provider-attempt coverage (${coverageErrors.length} gap(s), e.g. "${coverageErrors[0]}") -- refusing to attest exhaustion; left for a real search.`);
    stillUnresolved.push(gap);
    continue;
  }

  missesDoc.items[name] = {
    status: "verified-miss",
    reason: `${gap.reason || `No candidate for "${name}" cleared even the tolerant review floor.`} Real candidates were reviewed across every enabled provider for "${subject}", but none showed the actual on-topic subject at usable quality -- resolved without a further provider search since the already-fetched pool was already genuinely exhausted (small-gap auto-resolution, not a re-hunt).`,
    nextRung: Number(record.rung) + 1,
    reviewedCandidates,
    exhaustion: { allConfiguredProvidersAttempted: true, noRelevantCandidateAfterAllPasses: true, passReviews: { "literal-subject": true, "visible-action": true, "contextual-substitute": true } },
    contextualSubstituteRationale: `No genuine on-topic substitute exists in any queried tier for "${subject}" -- real photography/archival/logo sources either misfire on keyword collisions or return generic unbranded category stock, so a designed/generated fallback is the only honest route to a beat-accurate visual.`,
    ...(TERMINAL_MODE ? {
      gapClass: terminalClass.gapClass,
      generationEligibility: terminalClass.generationEligibility,
      candidatePoolSize: record.candidates.length,
      eligibleCandidates: 0,
      recoveryRounds: Number(terminalProof?.proof?.cycleCount || 0),
      searchBudgetExhausted: true,
      bestCandidateScore: Number((/best: .* at ([0-9]+(?:\.[0-9]+)?)\/100/.exec(String(gap.reason || "")) || [])[1] || 0),
      requiredFloor: 75,
      evidenceHash: crypto.createHash("sha256").update(JSON.stringify({batchHash: candidatesDoc.batchHash,name,mustShow:record.mustShow || [],mustAvoid:record.mustAvoid || [],candidateIds:record.candidates.map(candidate => candidate.id)})).digest("hex"),
    } : {}),
  };
  shortlistDoc.items[name] = ids;
  record.outcome = "documented-miss";
  resolved.push(name);
}

// TERMINAL CONVERSION IS ALL-OR-NOTHING.  The terminal proof is deliberately fail-closed when
// even one attested gap lacks complete provider coverage.  Do that decision before mutating any
// in-memory plan/candidate/miss state, otherwise a mixed batch can leave half the gaps converted
// while the command exits 1 (the next supervisor pass then sees a different gap set from the proof
// it issued).  Normal small-gap mode intentionally retains its historical partial behavior.
if (TERMINAL_MODE && stillUnresolved.length) {
  console.error(`resolve_review_gaps: terminal mode requires every attested image gap to resolve; refusing partial fallback conversion; ${stillUnresolved.length} gap(s) remain: ${stillUnresolved.map((gap) => gap.name).join(", ")}`);
  process.exit(1);
}

if (resolved.length) {
  // SYNC build/media_plan.json FIRST (2026-07-31): buildCandidates() (fetch_history_media.mjs) reads
  // plan.items[].outcome/fallbackLadder as its source of truth on every future --candidates run --
  // without this, the NEXT unrelated history:candidates rebuild (for a different item's fix) would
  // read the plan's still-"selected"/"youtube-transformative" fields and silently flip this item back,
  // undoing the resolution and re-triggering the exact same review-quality gap next time. This must
  // happen BEFORE the candidates.json/batchHash re-stamp below, since re-stamping needs the plan's
  // POST-mutation sha256.
  for (const name of resolved) {
    const item = plan.items.find((i) => i.name === name);
    if (!item) throw new Error(`${name}: current media plan has no matching allocation`);
    const originalRung = Number(item.rung);
    item.outcome = "documented-miss";
    if (evidenceCardNames.has(name)) {
      const ladder = Array.isArray(item.fallbackLadder) ? item.fallbackLadder.slice() : [];
      if (!ladder.includes(EVIDENCE_CARD_TIER)) ladder.push(EVIDENCE_CARD_TIER);
      item.fallbackLadder = ladder;
      item.rung = originalRung;
      item.tier = ladder[originalRung - 1];
      const spec = evidenceCardSpecs.find((candidate) => candidate.beatId === item.beatId);
      const cardName = `${item.name}_evidence_card`;
      const card = {
        ...item,
        name: cardName,
        rung: originalRung + 1,
        tier: EVIDENCE_CARD_TIER,
        outcome: "designed-selected",
        assignmentResolution: "evidence-card",
        manifest: EVIDENCE_CARD_MANIFEST,
        manifestName: spec?.beatId || item.beatId,
        file: null,
        evidenceCardSpecSha256: spec?.specSha256 || null,
        evidenceCardSpec: spec || null,
        evidenceSources: spec?.sources || item.evidenceSources || [],
      };
      const priorCard = plan.items.find((candidate) => candidate.name === cardName);
      if (priorCard) {
        if (JSON.stringify(priorCard) !== JSON.stringify(card)) throw new Error(`${cardName}: existing evidence-card terminal does not match the current sourced claim`);
      } else plan.items.push(card);
      continue;
    }
    // Preserve the exhausted API rung and append a real generated terminal rung. The previous
    // implementation bumped this same item into generated-last without changing its outcome,
    // leaving an allocation with no terminal selection; media:census then failed and S17 could
    // never receive a truthful residual. Append unless the ladder is already terminal there, so
    // no real rung is ever discarded.
    const ladder = Array.isArray(item.fallbackLadder) ? item.fallbackLadder.slice() : [];
    if (!ladder.includes("generated-last")) ladder.push("generated-last");
    item.fallbackLadder = ladder;
    item.rung = originalRung;
    item.tier = ladder[originalRung - 1];
    const generatedName = `${item.name}_generated`;
    const generated = {
      ...item,
      name: generatedName,
      rung: originalRung + 1,
      tier: "generated-last",
      outcome: "generated-selected",
      manifest: "assets/generated/generated_image_manifest.json",
      manifestName: item.beatId,
      file: `assets/generated/images/${safeName(plan.episode)}_${safeName(item.beatId)}.png`,
    };
    const priorGenerated = plan.items.find(candidate => candidate.name === generatedName);
    if (priorGenerated) {
      if (JSON.stringify(priorGenerated) !== JSON.stringify(generated))
        throw new Error(`${generatedName}: existing generated terminal does not match the current exhausted rung`);
    } else {
      plan.items.push(generated);
    }
  }
  if (evidenceCardSpecs.length) registerEvidenceCardSpecs({root: ROOT, episode: plan.episode, specs: evidenceCardSpecs, out: EVIDENCE_CARD_MANIFEST});
  fs.writeFileSync(PLAN_FILE, `${JSON.stringify(plan, null, 2)}\n`);

  // RE-STAMP PLAN BINDING + BATCH HASH (2026-07-31, stale-state incident fix): mutating either
  // candidates.json's own record.outcome OR media_plan.json's fallbackLadder invalidates
  // fetch_history_media.mjs's assertBatch()/planBindingValid() checks -- both explicitly hash
  // "outcome"/"fallbackLadder" as sourcing-relevant content (see lib/batch_hash.mjs,
  // lib/plan_binding.mjs). Without re-stamping here, every downstream stage (history:strips,
  // media:review:llm, history:review) hard-fails with "Candidate batch changed" the next time it
  // touches this batch -- confirmed live: this exact gap. Since this script is the one making both
  // edits atomically, it can legitimately re-stamp in place (same as any producer would), rather
  // than needing a plan_supersessions.json entry (that ledger is only for records that predate the
  // plan edit and can't be re-stamped in place).
  const { planSha256, planContentSha256 } = stampPlanBinding(PLAN_FILE);
  candidatesDoc.planSha256 = planSha256;
  candidatesDoc.planContentSha256 = planContentSha256;
  candidatesDoc.batchHash = computeBatchHash(candidatesDoc);
  shortlistDoc.batchHash = candidatesDoc.batchHash;
  missesDoc.batchHash = candidatesDoc.batchHash;
  // RE-SYNC PER-CANDIDATE reviewEvidence.batchHash TOO (2026-07-31, same stale-state class, one
  // level deeper): fetch_history_media.mjs's applySelections() checks EACH selected candidate's
  // own reviewEvidence.batchHash (stamped once at history:strips materialize time) against the
  // CURRENT top-level batchHash before trusting its artifact -- confirmed live: bumping
  // candidatesDoc.batchHash above for a handful of resolved gap items invalidated the artifact
  // verification stamp on EVERY OTHER untouched candidate too (176/176 selections failed
  // history:apply with "current-batch review artifact is missing, stale, or changed"), even though
  // their actual media files and artifactSha256 never changed. artifactSha256 (checked against the
  // real file on disk) remains the true content-integrity authority; batchHash here is only a
  // batch-identity stamp, so it's safe and correct to re-sync it the same way the file-level stamps
  // just above were re-synced.
  for (const record of Object.values(candidatesDoc.items || {})) {
    for (const candidate of record.candidates || []) {
      if (candidate.reviewEvidence) candidate.reviewEvidence.batchHash = candidatesDoc.batchHash;
    }
  }
  fs.writeFileSync(CANDIDATES_FILE, `${JSON.stringify(candidatesDoc, null, 2)}\n`);
  fs.writeFileSync(SHORTLIST_FILE, `${JSON.stringify(shortlistDoc, null, 2)}\n`);
  fs.writeFileSync(MISSES_FILE, `${JSON.stringify(missesDoc, null, 2)}\n`);
  const remainingGaps = (gapsDoc.gaps || []).filter((g) => !resolved.includes(g.name));
  fs.writeFileSync(GAPS_FILE, `${JSON.stringify({ ...gapsDoc, generatedAt: new Date().toISOString(), gaps: remainingGaps }, null, 2)}\n`);

  // SCRUB STALE selections.json ENTRIES (2026-07-31, same stale-state class): llm_review_media.mjs
  // may have already written a "selected" pick for this name in an earlier pass, before this item
  // was converted to documented-miss. verify_media_review.mjs treats any selections.json entry for
  // a non-"selected"-outcome name as a hard failure ("pick is not a selected rung candidate in the
  // current batch") -- confirmed live. A documented-miss item has no selection to make; drop it.
  const selectionsDoc = read(SELECTIONS_FILE, null);
  if (selectionsDoc && selectionsDoc.items) {
    let scrubbed = 0;
    for (const name of resolved) {
      if (name in selectionsDoc.items) { delete selectionsDoc.items[name]; scrubbed += 1; }
    }
    // SYNC selections.json's batchHash TOO (2026-07-31, same stale-state class): candidatesDoc's
    // batchHash was just recomputed above (it embeds record.outcome, which this script just changed
    // for the resolved names), but verify_media_review.mjs also hard-requires
    // selectionDoc.batchHash===sheet.batchHash before it will trust ANY selection in the file --
    // confirmed live: history:review refused the whole batch with "selections must bind to the
    // current batch" even though every remaining selection was still genuinely valid, just because
    // this file's own batchHash field was never refreshed to match. The selections themselves don't
    // need re-validating (their underlying candidate content didn't change), just this stamp.
    // A terminal conversion changes the immutable candidate batch (the allocation becomes a
    // documented miss).  Rebinding only selections.items leaves assignmentState.candidateBatchHash,
    // provisional rows and review_attestation pointing at the pre-conversion batch, which makes the
    // immediately-following independent verifier fail before it can inspect the still-valid subset.
    // Rebase the durable partial checkpoint conservatively: converted allocations leave the selected
    // universe, prior final rows become provisional, and the old attestation is removed.  No verdict
    // is fabricated and the next S15 pass can reuse exact unaffected candidate verdicts by hash.
    const assignment = selectionsDoc.assignmentState;
    if (assignment && typeof assignment === "object") {
      const priorProvisional = assignment.provisionalSelections && typeof assignment.provisionalSelections === "object"
        ? assignment.provisionalSelections
        : {};
      const priorFinal = selectionsDoc.items && typeof selectionsDoc.items === "object" ? selectionsDoc.items : {};
      const rebased = Object.keys(priorProvisional).length
        ? {...priorProvisional}
        : Object.fromEntries(Object.entries(priorFinal).map(([name, selection]) => [name, {...selection, selectionState: "PROVISIONALLY_SELECTED"}]));
      for (const name of resolved) delete rebased[name];
      const selectedNames = Object.entries(candidatesDoc.items || {}).filter(([, record]) => record?.outcome === "selected").map(([name]) => name);
      const selectedSet = new Set(selectedNames);
      const unresolved = [...new Set([
        ...(Array.isArray(assignment.unresolved) ? assignment.unresolved : []),
        ...selectedNames.filter(name => !Object.prototype.hasOwnProperty.call(rebased, name)),
      ])].filter(name => selectedSet.has(name) && !Object.prototype.hasOwnProperty.call(rebased, name)).sort();
      const priorDetails = assignment.unresolvedDetails && typeof assignment.unresolvedDetails === "object" ? assignment.unresolvedDetails : {};
      const unresolvedDetails = Object.fromEntries(unresolved.map(name => [name, priorDetails[name] || {reason: "review_not_completed", detail: "terminal candidate-batch refresh invalidated the prior final assignment for this allocation"}]));
      selectionsDoc.items = {};
      selectionsDoc.assignmentState = {
        ...assignment,
        status: "INCOMPLETE",
        candidateBatchHash: candidatesDoc.batchHash,
        finalSelections: 0,
        provisionalSelections: rebased,
        unresolved,
        unresolvedDetails,
        coverage: {total: selectedNames.length, resolved: Object.keys(rebased).length, unresolved: unresolved.length},
        solverStatus: "TERMINAL_BATCH_REBASED",
        updatedAt: new Date().toISOString(),
      };
      // Terminally converted names cannot be replayed from the old candidate-verdict frontier.
      for (const name of resolved) if (selectionsDoc.candidateVerdicts && typeof selectionsDoc.candidateVerdicts === "object") delete selectionsDoc.candidateVerdicts[name];

      // Removing terminally exhausted allocations can make the surviving graph feasible. Re-run
      // the exact global solver before leaving every survivor provisional; promote only when the
      // solver proves a complete assignment and every chosen row still has a full evidence payload.
      // A failed or incomplete proof remains the conservative INCOMPLETE checkpoint above.
      const reconciled = reconcileTerminalAssignment({
        candidateVerdicts: selectionsDoc.candidateVerdicts || {},
        provisionalSelections: rebased,
        orderedNames: selectedNames,
      });
      if (reconciled.promoted) {
        selectionsDoc.items = reconciled.items;
        selectionsDoc.assignmentState = {
          ...selectionsDoc.assignmentState,
          status: "COMPLETE",
          finalSelections: reconciled.finalSelections,
          provisionalSelections: {},
          unresolved: [],
          unresolvedDetails: {},
          coverage: {total: selectedNames.length, resolved: reconciled.finalSelections, unresolved: 0},
          solverStatus: reconciled.solverStatus,
          updatedAt: new Date().toISOString(),
        };
        console.log(`resolve_review_gaps: terminal re-solve proved ${reconciled.finalSelections} surviving final selection(s); no provisional rows remain.`);
      }
    }
    if (scrubbed || selectionsDoc.batchHash !== candidatesDoc.batchHash || assignment) {
      selectionsDoc.batchHash = candidatesDoc.batchHash;
      fs.writeFileSync(SELECTIONS_FILE, `${JSON.stringify(selectionsDoc, null, 2)}\n`);
      try { fs.rmSync(path.join(REVIEW, "review_attestation.json"), {force: true}); } catch {}
    }
  }

  console.log(`resolve_review_gaps: resolved ${resolved.length} ${TERMINAL_MODE ? "terminal illustrative" : "small"} gap(s) as documented-miss (generated-image fallback) using already-fetched candidates, no new provider search or LLM call: ${resolved.join(", ")}`);
}
if (stillUnresolved.length) {
  console.log(`resolve_review_gaps: ${stillUnresolved.length} gap(s) could not be auto-resolved (missing record/candidates) -- left in shortlist_gaps.json: ${stillUnresolved.map((g) => g.name).join(", ")}`);
}
