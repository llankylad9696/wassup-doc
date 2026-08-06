const DIMENSIONS = ["semantic", "action", "tone", "audienceFit", "editability", "quality"];
const WEIGHTS = {semantic: 0.30, action: 0.20, tone: 0.10, audienceFit: 0.10, editability: 0.15, quality: 0.15};

// ASSET REUSE CAP (2026-07-31, user-directed): "the same media can be used across the same video
// maximum of 2 to 3 times ... I am sure competitors do the same." The reference-video forensics
// (research/reference_videos/REFERENCE_VIDEO_FORENSICS.md) back this: "Generic food footage supplies
// context" is treated as normal, repeatable coverage, distinct from "exact packages and label
// close-ups" which must stay literal -- generic b-roll reuse across a handful of beats is authentic
// competitor grammar, not a defect. Previously an asset could be picked by exactly ONE beat in the
// whole episode (P2g, "close cross-batch asset uniqueness hole") -- that was the right fix for the
// original bug (byte-identical duplicates slipping through under different candidate ids) but went
// further than needed, forbidding ANY reuse at all. Shared here so shortlist authoring (pre-filter),
// review-time collision awareness (pick preference), and the final hard gate (authoritative) all
// enforce the exact identical threshold -- three independently-drifting copies of "how many times can
// an asset repeat" is exactly the failure mode this file's own header warns about.
export const MAX_ASSET_REUSE = 3;
export function reuseAllowed(owners, name) {
  const list = Array.isArray(owners) ? owners : [];
  if (list.some(o => (typeof o === "string" ? o : o?.name) === name)) return true;
  return list.length < MAX_ASSET_REUSE;
}

// REUSE SPACING (2026-07-31, user-directed): "they should not be ontop of each other... spaced out
// adequately so that they arent back to back and hurt retention". The cap above allows the SAME
// asset in up to MAX_ASSET_REUSE beats total, but said nothing about WHERE -- two of those beats
// could be adjacent, reading on screen as an accidental repeat rather than deliberate coverage.
// MIN_REUSE_GAP is the minimum distance, in beat/allocation order, between two uses of the same
// asset. Owners here must be {name, position} objects (position = the beat's index in the episode's
// authored order, e.g. Object.keys(candidates.json.items)) -- an owner with no position (legacy
// string, or a cross-batch history_manifest row with no ordering info) cannot be spacing-checked and
// is skipped rather than treated as a false violation.
export const MIN_REUSE_GAP = 4;

// SHORTLIST WIDTH (2026-08-06): the producer (author_stock_shortlist.mjs) and the authoritative
// gate (verify_media_review.mjs) each carried their OWN copy of "how wide may a shortlist be", and
// they already drifted apart once for real -- the producer widened 4->6/7 to fix a confirmed
// attrition failure while the gate stayed at 5, so every batch that reached a documented-miss item
// was silently capped below the width the producer had deliberately chosen. Same bug class as
// MAX_ASSET_REUSE above; one definition, imported by both.
export const SHORTLIST_MAX = 6;              // ordinary item
export const SHORTLIST_MAX_LIKELY_MISS = 7;  // zero-clean-candidate item: already gets +1 of headroom
export function spacingAllowed(owners, name, position) {
  const list = Array.isArray(owners) ? owners : [];
  if (!Number.isFinite(position)) return true;
  return list.every(o => {
    if (typeof o === "string" || o?.name === name || !Number.isFinite(o?.position)) return true;
    return Math.abs(o.position - position) >= MIN_REUSE_GAP;
  });
}

// Shared with llm_review_media.mjs (the producer) so it can rank multiple reviewed candidates by
// the EXACT same math this verifier will later grade them by -- two independently-drifting copies
// of "how do we score a scorecard" is this repo's most repeated failure mode (build/CLAUDE.md).
// Returns {weighted, passesFloor} so the producer can pick the best-scoring candidate the same way
// this verifier will accept or refuse it, without duplicating the floor logic.
export function scoreCandidate(scorecard, mediaType) {
  let weighted = 0, activeWeight = 0, valid = true;
  for (const dimension of DIMENSIONS) {
    if (mediaType !== "video" && dimension === "action") continue;
    activeWeight += WEIGHTS[dimension];
    const value = scorecard?.[dimension];
    if (typeof value !== "number" || value < 0 || value > 10) { valid = false; continue; }
    weighted += value * WEIGHTS[dimension] * 10;
  }
  weighted = activeWeight ? weighted / activeWeight : 0;
  const semantic = Number(scorecard?.semantic ?? 0);
  const passesFloor = valid && semantic >= 8 && weighted >= 75;
  // TOLERANT TIER (2026-07-30, user-directed): the strict floor above assumes every candidate must be
  // a near-exact literal match. Competitor practice (and the beats' own mustShow text, which already
  // says things like "generic food-industry b-roll... ALL acceptable") tolerates genuinely on-topic but
  // non-literal footage. passesTolerance is a real, lower bar for that case -- NOT a relaxation of
  // mustAvoid (wrong-brand/wrong-subject exclusions stay hard, checked identically in both tiers) --
  // only usable by the producer when NO candidate in a beat's whole reviewed pool clears passesFloor,
  // and always recorded as reviewTier:"tolerant" with an honest note, never silently substituted.
  const passesTolerance = valid && semantic >= 5 && weighted >= 55;
  return { weighted, passesFloor, passesTolerance };
}

export function normalizeLicense(text = "") {
  const value = String(text).toLowerCase();
  if (/public[ -]?domain|publicdomain|\bpd\b|pdm|no known copyright/.test(value)) return "public-domain";
  if (/cc0|creativecommons\.org\/publicdomain\/zero|creative commons zero/.test(value)) return "cc0";
  // Openverse rawRights is the bare API license slug plus version, e.g. "by 2.0" / "by-sa 4.0" --
  // no "cc"/"creativecommons" prefix at all (2026-07-31: confirmed live, item02_shot013_open-media's
  // candidate had rawRights="by 2.0" and fell through both branches below to "review-required", even
  // though Openverse's own query already restricts results to license:"by,by-sa,cc0,pdm" -- i.e. every
  // Openverse candidate reaching this function IS one of these four open licenses, this function just
  // wasn't recognizing the bare slug form). \bby-sa\b/\bby\b match the bare slug without requiring a
  // "cc" prefix; word boundaries keep this from matching unrelated rawRights text from other providers.
  if (/cc[- /]?by[- /]?sa|licenses\/by-sa|attribution-sharealike|\bby-sa\b/.test(value)) return "cc-by-sa";
  if ((/cc[- /]?by\b|licenses\/by\/|creative commons attribution|\bby\b/.test(value)) && !/noncommercial|\bnc\b|no.?derivatives|\bnd\b|licenses\/by-(nc|nd)/.test(value)) return "cc-by";
  return "review-required";
}

export function licenseAllowed(value, candidate = {}) {
  const explicit = String(value || "").toLowerCase();
  if (["pexels-license", "pixabay-content-license", "unsplash-license", "user-owned"].includes(explicit)) return true;
  if (candidate.provider === "logo-dev" && explicit === "logo-dev-brand-asset") return true;
  if (candidate.provider === "brandfetch" && explicit === "brandfetch-brand-asset") return true;
  if (candidate.provider === "klipy" && explicit === "klipy-content-license") return true;
  if (candidate.provider === "youtube" && explicit === "transformative-commentary-use") return true;
  // LIBRARY REUSE OF A YOUTUBE-TRANSFORMATIVE SOURCE (2026-08-02): the brand-footage reuse library
  // (assets/youtube_library/) registers a clip locally once it has already cleared the youtube-
  // transformative lane (transformativeUseNote, faceCheckEvidence, 9s clip cap -- all enforced at
  // ORIGINAL registration time), then serves it to later beats under provider:"library" so repeat
  // uses don't re-fetch/re-check the same source video. That reuse never changes the clip's real
  // rights basis -- it is still the same transformative-commentary-use YouTube source -- but this
  // check only recognized the combination when candidate.provider was literally "youtube", so every
  // reuse-library pick hard-failed here even though its underlying provenance was already vetted.
  // recordUrl is required to independently confirm the real origin, not just trust the license string.
  if (candidate.provider === "library" && explicit === "transformative-commentary-use" && /^https:\/\/(www\.)?youtube\.com\/watch\?v=/.test(String(candidate.recordUrl || ""))) return true;
  return ["public-domain", "cc0", "cc-by", "cc-by-sa"].includes(normalizeLicense(value) === "review-required" ? explicit : normalizeLicense(value));
}

export function validateSelection(selection, candidate, candidatesOrCount, requirements = {}) {
  const errors = [];
  const candidates = Array.isArray(candidatesOrCount) ? candidatesOrCount : [];
  const candidateCount = candidates.length || Number(candidatesOrCount || 0);
  if (!selection || typeof selection !== "object") return ["selection missing"];
  const score = selection.scorecard;
  if (!score || typeof score !== "object") errors.push(`scorecard must include ${DIMENSIONS.join(", ")}`);
  let weighted = 0;
  let activeWeight = 0;
  for (const dimension of DIMENSIONS) {
    if (candidate.mediaType !== "video" && dimension === "action") continue;
    activeWeight += WEIGHTS[dimension];
    const value = score?.[dimension];
    if (typeof value !== "number" || value < 0 || value > 10) errors.push(`scorecard.${dimension} must be 0-10`);
    else weighted += value * WEIGHTS[dimension] * 10;
  }
  weighted = activeWeight ? weighted / activeWeight : 0;
  // TOLERANT TIER (2026-07-30, user-directed): a real episode run failed 186/193 items against the
  // strict floor even where the beat's OWN mustShow text explicitly allowed generic/adjacent footage
  // ("generic food-industry b-roll... ALL acceptable") -- the reviewer was scoring stricter than the
  // criteria it was given. reviewTier:"tolerant" (set by the producer, llm_review_media.mjs, ONLY when
  // no candidate in the beat's whole reviewed pool clears the strict floor) unlocks a real but still
  // meaningful lower bar, and requires an honestMissNote explaining why -- it never touches mustAvoid,
  // which stays hard-required exactly as before regardless of tier.
  const tolerant = selection.reviewTier === "tolerant";
  const semanticFloor = tolerant ? 5 : 8;
  const weightedFloor = tolerant ? 55 : 75;
  if ((score?.semantic ?? 0) < semanticFloor) errors.push(`scorecard.semantic must be at least ${semanticFloor}/10`);
  if (tolerant && String(selection.honestMissNote || "").trim().length < 20) errors.push("tolerant-tier selection requires honestMissNote (>=20 chars) explaining why no stricter-floor candidate existed");
  // action was previously a hard >=8/10 FLOOR on every video candidate, independent of whether the
  // beat's mustShow ever asked for real action footage (2026-07-29, user-directed removal): most
  // Grocery Verdict video beats are treated category b-roll or push/blur/parallax stills-as-video,
  // matching documented competitor grammar (research/reference_videos/REFERENCE_VIDEO_FORENSICS.md)
  // -- they were never meant to show real human/production action, so a universal action floor was
  // structurally unpassable for them regardless of candidate quality. action stays a scored,
  // WEIGHTED dimension (20% of the composite) so a genuinely action-heavy pick still scores higher
  // than a static one, it's just no longer an absolute pass/fail gate on its own.
  if (weighted < weightedFloor) errors.push(`weighted score ${weighted.toFixed(1)} is below ${weightedFloor}/100`);
  if (String(selection.reason || "").trim().length < 30) errors.push("reason must substantively explain why this candidate fits the beat");
  if (String(selection.verifiedContent || "").trim().length < 20) errors.push("verifiedContent must describe what is actually visible/audible");
  const show=Array.isArray(requirements.mustShow)?requirements.mustShow:[],avoid=Array.isArray(requirements.mustAvoid)?requirements.mustAvoid:[];
  if(show.length){const evidence=selection.mustShowEvidence;if(!Array.isArray(evidence)||evidence.length!==show.length)errors.push("mustShowEvidence must cover every required visual fact exactly once");else for(const requirement of show){const row=evidence.find(entry=>entry?.requirement===requirement);if(!row||String(row.evidence||"").trim().length<12)errors.push(`mustShowEvidence missing substantive proof for: ${requirement}`);}}
  if(avoid.length){const evidence=selection.mustAvoidEvidence;if(!Array.isArray(evidence)||evidence.length!==avoid.length)errors.push("mustAvoidEvidence must verify every forbidden visual exactly once");else for(const exclusion of avoid){const row=evidence.find(entry=>entry?.exclusion===exclusion);if(!row||row.verifiedAbsent!==true||String(row.evidence||"").trim().length<12)errors.push(`mustAvoidEvidence missing verified absence for: ${exclusion}`);}}
  if (!licenseAllowed(selection.rightsVerdict || candidate.license,candidate)) errors.push("rightsVerdict is not allowed for this exact provider and asset class");
  if (String(selection.rightsEvidence || "").trim().length < 12) errors.push("rightsEvidence must identify the record/license evidence reviewed");
  if (candidate.mediaType === "video") {
    if (!Number.isFinite(selection.actionVisibleFrom) || !Number.isFinite(selection.actionVisibleUntil) || selection.actionVisibleUntil <= selection.actionVisibleFrom) errors.push("video requires a valid actionVisibleFrom/actionVisibleUntil interval");
    if (Number.isFinite(candidate.duration) && selection.actionVisibleUntil > candidate.duration + 0.25) errors.push(`actionVisibleUntil exceeds candidate duration ${candidate.duration}s`);
    if (typeof selection.hasCameraMotion !== "boolean") errors.push("video requires hasCameraMotion boolean");
  }
  if (candidate.mediaType === "audio") {
    if (selection.auditioned !== true) errors.push("audio requires auditioned=true after listening to the review file");
    if (!Number.isFinite(selection.audibleFrom) || !Number.isFinite(selection.audibleUntil) || selection.audibleUntil <= selection.audibleFrom) errors.push("audio requires a valid audibleFrom/audibleUntil interval");
    const duration = Number(candidate.actualReviewDuration || candidate.duration || 0);
    if (duration > 0 && selection.audibleUntil > duration + 0.25) errors.push(`audibleUntil exceeds candidate duration ${duration}s`);
  }
  if (candidate.provider === "youtube") {
    if (String(selection.transformativeUseNote || "").trim().length < 40) errors.push("youtube pick requires transformativeUseNote (>=40 chars) proving narration comments on/analyzes/contextualizes the clip rather than decorating it");
    if (String(selection.faceCheckEvidence || "").trim().length < 12) errors.push("youtube pick requires faceCheckEvidence recording the thumbnail and clip-window face-check results");
    if (Number.isFinite(selection.actionVisibleFrom) && Number.isFinite(selection.actionVisibleUntil) && (selection.actionVisibleUntil - selection.actionVisibleFrom) > 9) errors.push("youtube-transformative clip window exceeds the 9s maximumClipSeconds cap");
  }
  const rejected = selection.rejected;
  const minimumRejected = Math.min(Math.max(candidateCount - 1, 0), 3);
  if (!Array.isArray(rejected) || rejected.length < minimumRejected) errors.push(`record at least ${minimumRejected} comparative rejected candidates`);
  for (const rejection of rejected || []) {
    if (!rejection?.id || !rejection?.failedDimension || String(rejection.note || "").trim().length < 12) errors.push("each rejected entry needs id, failedDimension, and a substantive note");
    if (rejection?.id === selection.pick) errors.push("selected candidate cannot also appear in rejected[]");
    if (candidates.length && rejection?.id && !candidates.some(item => item.id === rejection.id)) errors.push(`rejected candidate ${rejection.id} is not in the current candidate batch`);
  }
  const rejectionIds = (rejected || []).map(item => item?.id).filter(Boolean);
  if (new Set(rejectionIds).size !== rejectionIds.length) errors.push("rejected[] contains duplicate candidate IDs");
  return errors;
}

