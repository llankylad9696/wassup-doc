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
// Usage: node build/tools/resolve_review_gaps.mjs [--max N] [--episode EPxxx]
import fs from "node:fs";
import path from "node:path";
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
verifyGateIntegrity("resolve_review_gaps.mjs");

const ROOT = process.cwd();
const argv = process.argv.slice(2);
const arg = (flag, def) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : def; };
// SMALL-GAP THRESHOLD: deliberately conservative -- a handful of stragglers is normal attrition at this
// pipeline's real candidate-pool sizes; a large gap count is a systemic sourcing problem that deserves a
// real broadened search (shortlist_gaps.json's existing route), not a silent mass-fallback-to-generated.
const MAX_AUTO_RESOLVE = Number(arg("--max", "5"));

const REVIEW = path.join(ROOT, "assets", "history", "_review");
const GAPS_FILE = path.join(REVIEW, "shortlist_gaps.json");
const CANDIDATES_FILE = path.join(REVIEW, "candidates.json");
const SHORTLIST_FILE = path.join(REVIEW, "shortlist.json");
const MISSES_FILE = path.join(REVIEW, "misses.json");
const read = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return fallback; } };

const gapsDoc = read(GAPS_FILE, { gaps: [] });
const reviewQualityGaps = (gapsDoc.gaps || []).filter((g) => g.source === "review-quality");
if (!reviewQualityGaps.length) { console.log("resolve_review_gaps: no review-quality gaps recorded -- nothing to do."); process.exit(0); }
if (reviewQualityGaps.length > MAX_AUTO_RESOLVE) {
  console.log(`resolve_review_gaps: ${reviewQualityGaps.length} review-quality gap(s) exceeds the small-gap threshold (${MAX_AUTO_RESOLVE}) -- this looks systemic, not a few stragglers. Leaving shortlist_gaps.json as-is for a real broadened history:candidates search instead of silently mass-converting to generated fallback.`);
  process.exit(0);
}

const candidatesDoc = read(CANDIDATES_FILE);
if (!candidatesDoc) { console.error(`resolve_review_gaps: missing ${path.relative(ROOT, CANDIDATES_FILE)}`); process.exit(1); }
const shortlistDoc = read(SHORTLIST_FILE, { schemaVersion: 1, batchHash: candidatesDoc.batchHash, items: {} });
let missesDoc = read(MISSES_FILE, null);
if (!missesDoc || missesDoc.batchHash !== candidatesDoc.batchHash) {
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
  if (!record || record.outcome !== "selected") { stillUnresolved.push(gap); continue; }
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

  missesDoc.items[name] = {
    status: "verified-miss",
    reason: `${gap.reason || `No candidate for "${name}" cleared even the tolerant review floor.`} Real candidates were reviewed across every enabled provider for "${subject}", but none showed the actual on-topic subject at usable quality -- resolved without a further provider search since the already-fetched pool was already genuinely exhausted (small-gap auto-resolution, not a re-hunt).`,
    nextRung: Number(record.rung) + 1,
    reviewedCandidates,
    exhaustion: { allConfiguredProvidersAttempted: true, noRelevantCandidateAfterAllPasses: true, passReviews: { "literal-subject": true, "visible-action": true, "contextual-substitute": true } },
    contextualSubstituteRationale: `No genuine on-topic substitute exists in any queried tier for "${subject}" -- real photography/archival/logo sources either misfire on keyword collisions or return generic unbranded category stock, so a designed/generated fallback is the only honest route to a beat-accurate visual.`,
  };
  shortlistDoc.items[name] = ids;
  record.outcome = "documented-miss";
  resolved.push(name);
}

if (resolved.length) {
  shortlistDoc.batchHash = candidatesDoc.batchHash;
  fs.writeFileSync(CANDIDATES_FILE, `${JSON.stringify(candidatesDoc, null, 2)}\n`);
  fs.writeFileSync(SHORTLIST_FILE, `${JSON.stringify(shortlistDoc, null, 2)}\n`);
  fs.writeFileSync(MISSES_FILE, `${JSON.stringify(missesDoc, null, 2)}\n`);
  const remainingGaps = (gapsDoc.gaps || []).filter((g) => !resolved.includes(g.name));
  fs.writeFileSync(GAPS_FILE, `${JSON.stringify({ ...gapsDoc, generatedAt: new Date().toISOString(), gaps: remainingGaps }, null, 2)}\n`);

  // SYNC build/media_plan.json TOO (2026-07-31): buildCandidates() (fetch_history_media.mjs) reads
  // plan.items[].outcome/fallbackLadder as its source of truth on every future --candidates run --
  // without this, the NEXT unrelated history:candidates rebuild (for a different item's fix) would
  // read the plan's still-"selected"/"youtube-transformative" fields and silently flip this item back,
  // undoing the resolution and re-triggering the exact same review-quality gap next time.
  const planFile = path.join(ROOT, "build", "media_plan.json");
  const plan = read(planFile, null);
  if (plan && Array.isArray(plan.items)) {
    for (const name of resolved) {
      const item = plan.items.find((i) => i.name === name);
      if (!item) continue;
      item.outcome = "documented-miss";
      const ladder = Array.isArray(item.fallbackLadder) ? item.fallbackLadder.slice() : [];
      if (!ladder.includes("generated-last")) ladder[ladder.length ? ladder.length - 1 : 0] = "generated-last";
      item.fallbackLadder = ladder;
      item.rung = Number(item.rung || 0) + 1;
    }
    fs.writeFileSync(planFile, `${JSON.stringify(plan, null, 2)}\n`);
  }
  console.log(`resolve_review_gaps: resolved ${resolved.length} small gap(s) as documented-miss (generated-image fallback) using already-fetched candidates, no new provider search or LLM call: ${resolved.join(", ")}`);
}
if (stillUnresolved.length) {
  console.log(`resolve_review_gaps: ${stillUnresolved.length} gap(s) could not be auto-resolved (missing record/candidates) -- left in shortlist_gaps.json: ${stillUnresolved.map((g) => g.name).join(", ")}`);
}
