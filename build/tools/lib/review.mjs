import { fileURLToPath } from "node:url";
import fs from "node:fs";
import path from "node:path";
import { effectiveActionRequirement } from "./action_intent.mjs";
import { resolveYoutubeChannelPolicy } from "./sot_plan.mjs";
import { deriveVisualRole } from "./media_role_policy.mjs";

/** Resolve reviewer-facing semantic vocabulary from the active domain strategy. */
export function resolveReviewVocabulary(root = process.cwd()) {
  try {
    const config = JSON.parse(fs.readFileSync(path.join(root, "build", "config", "domain_strategies.json"), "utf8"));
    const profile = JSON.parse(fs.readFileSync(path.join(root, "build", "intelligence", "channel_profile.json"), "utf8"));
    const aliases = config.aliases || {};
    const requested = String(profile.domain_strategy || profile.niche_id || config.defaultStrategy || "generic").trim().toLowerCase();
    const strategy = config.strategies?.[aliases[requested] || requested];
    if (!strategy?.review || !String(strategy.review.contextEvidenceRule || "").trim() || !Array.isArray(strategy.review.namedEvidenceTerms) || !strategy.review.namedEvidenceTerms.length || strategy.review.namedEvidenceTerms.some(term => typeof term !== "string" || !term.trim()) || !["contextual","evidence"].every(kind => typeof strategy.review.treatmentRules?.[kind] === "string" && strategy.review.treatmentRules[kind].trim())) throw new Error(`domain strategy review vocabulary is missing or malformed: ${requested}`);
    return structuredClone(strategy.review);
  } catch (cause) { // W541 DECISIONS: review criteria cannot silently switch on unreadable strategy input.
    const error = new Error(`review vocabulary input invalid: ${cause?.message || cause}`); error.code = "REVIEW_VOCABULARY_INVALID"; throw error;
  }
}

const DIMENSIONS = ["semantic", "action", "tone", "audienceFit", "editability", "quality"];
const WEIGHTS = {semantic: 0.30, action: 0.20, tone: 0.10, audienceFit: 0.10, editability: 0.15, quality: 0.15};

// IMAGE RESOLUTION FLOOR — ONE DEFINITION, REACHABLE BEFORE SELECTION (2026-08-08).
//
// The floor itself is not new: fetch_history_media.mjs's --apply-selections has always refused a
// downloaded image narrower than 1200px (512px for a brand-logo route). What WAS wrong is that the
// number existed ONLY inside that post-download branch, so no stage that actually CHOOSES a
// candidate could see it. Proven live on the current fixture episode: item_3_detail_shot001_stock selected
// fixture-local evidence sample (867px) and paid for a full independent review of it, while nine of the
// ten candidates in the very same pool were 1733-1880px. That is not a media shortage, it is a
// decision-input propagation defect -- a hard downstream requirement that never reached the
// earliest stage capable of excluding the invalid choice.
//
// This is the single definition. lib/candidate_eligibility.mjs uses it to make an undersized
// candidate deterministically ineligible before any reviewer is paid; validateSelection below uses
// it so history:review and history:apply both refuse an undersized pick from candidate metadata;
// and apply still re-measures the DOWNLOADED pixels against this same function afterwards, because
// provider metadata can lie and that check is defense-in-depth, not a duplicate to be deleted.
export const DEFAULT_IMAGE_MIN_WIDTH = 1200;
export const LOGO_IMAGE_MIN_WIDTH = 512;
export const LOGO_PROVIDERS = ["logo-dev", "brandfetch"];

// A media plan MAY author an explicit per-item minWidth; when it does that value governs. Absent
// one, the class default applies. Never returns undefined -- an unrecognized shape gets the strict
// default, so a malformed record fails closed rather than skipping the floor.
export function requiredImageMinWidth(requirements = {}, candidate = {}) {
  const authored = Number(requirements?.minWidth);
  if (Number.isFinite(authored) && authored > 0) return authored;
  const logoClass = requirements?.mediaType === "brand-logo"
    || requirements?.tier === "logo-api"
    || LOGO_PROVIDERS.includes(candidate?.provider);
  return logoClass ? LOGO_IMAGE_MIN_WIDTH : DEFAULT_IMAGE_MIN_WIDTH;
}

// Only answers for a candidate whose width is actually known. A missing width is not "fine" -- it
// is simply unanswerable from metadata, and apply's post-download measurement is what resolves it.
export function imageWidthShortfall(requirements, candidate) {
  if (!candidate || ["video", "audio"].includes(candidate.mediaType)) return null;
  const width = Number(candidate.width);
  if (!Number.isFinite(width) || width <= 0) return null;
  const minimum = requiredImageMinWidth(requirements, candidate);
  return width < minimum ? {width, minimum} : null;
}

// ASSET REUSE CAP (2026-07-31, user-directed): "the same media can be used across the same video
// maximum of 2 to 3 times ... I am sure competitors do the same." The reference-video forensics
// (research/reference_videos/REFERENCE_VIDEO_FORENSICS.md) back this: "Generic contextual footage supplies
// context" is treated as normal, repeatable coverage, distinct from exact source artifacts which must
// stay literal -- generic b-roll reuse across a handful of beats is authentic
// competitor grammar, not a defect. Previously an asset could be picked by exactly ONE beat in the
// whole episode (P2g, "close cross-batch asset uniqueness hole") -- that was the right fix for the
// original bug (byte-identical duplicates slipping through under different candidate ids) but went
// further than needed, forbidding ANY reuse at all. Shared here so shortlist authoring (pre-filter),
// review-time collision awareness (pick preference), and the final hard gate (authoritative) all
// enforce the exact identical threshold -- three independently-drifting copies of "how many times can
// an asset repeat" is exactly the failure mode this file's own header warns about.
// Floors are policy data so each visual role can use an explicit threshold without changing the
// evidence role's semantic floor. review_contract_identity.mjs includes this value in the frozen
// verdict identity, so a policy edit cannot silently reuse an older result.
function loadReviewPolicy() {
  const file = fileURLToPath(new URL("../../config/media_review_policy.json", import.meta.url));
  const policy = JSON.parse(fs.readFileSync(file, "utf8"));
  const floors = policy?.acceptanceFloors;
  for (const [name, row] of Object.entries({strict: floors?.strict, tolerant: floors?.tolerant, evidence: floors?.roles?.evidence, narrativeBroll: floors?.roles?.["narrative-broll"]})) {
    if (!Number.isFinite(Number(row?.semantic)) || !Number.isFinite(Number(row?.weighted)))
      throw new Error(`media_review_policy.json: acceptanceFloors.${name} needs numeric semantic and weighted values`);
  }
  if (floors?.roles?.designed?.reviewRequired !== false || floors?.roles?.designed?.treatmentRegistryRequired !== true ||
      !Array.isArray(policy.treatmentLadder) || policy.treatmentLadder.join("|") !== "bounded-widening|narrative-broll|still-motion|designed-registry|generated-illustrative-last")
    throw new Error("media_review_policy.json: designed role and ordered treatment ladder are required");
  return floors;
}
export const REVIEW_FLOORS = Object.freeze(loadReviewPolicy());

export function beatVisualRole(requirements = {}) {
  const authored = String(requirements.visualRole || "").trim().toLowerCase();
  if (["evidence", "narrative-broll", "designed"].includes(authored)) return authored;
  if (requirements.outcome === "designed-selected" || requirements.tier === "designed-scene" || requirements.productionClass === "designed-takeover") return "designed";
  return deriveVisualRole(requirements);
}

function acceptanceFloor(requirements = {}, tolerant = false) {
  const role = beatVisualRole(requirements);
  if (role === "evidence") return REVIEW_FLOORS.roles.evidence;
  if (role === "narrative-broll") return tolerant ? REVIEW_FLOORS.roles["narrative-broll"] : REVIEW_FLOORS.strict;
  if (role === "designed") return REVIEW_FLOORS.strict;
  return tolerant ? REVIEW_FLOORS.tolerant : REVIEW_FLOORS.strict;
}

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
// ONE IMPLEMENTATION OF THE COMPOSITE (2026-08-07, Phase 2.5). scoreCandidate and validateSelection
// each carried their own copy of this loop -- same weights, same active-weight renormalisation, same
// 0-10 range check -- twenty lines apart in this very file, which is the drift this file's own
// header warns about at MAX_ASSET_REUSE and SHORTLIST_MAX. They had not diverged yet. The point of
// merging them is that they now cannot: the producer ranks by exactly the math the verifier grades
// by, because it is the same function.
//
// `invalid` names the offending dimensions rather than returning a bare boolean, because
// validateSelection has to report per-dimension errors and would otherwise need its own loop again.
function weightedScore(scorecard, mediaType) {
  let weighted = 0, activeWeight = 0;
  const invalid = [];
  for (const dimension of DIMENSIONS) {
    if (mediaType !== "video" && dimension === "action") continue;
    activeWeight += WEIGHTS[dimension];
    const value = scorecard?.[dimension];
    if (typeof value !== "number" || value < 0 || value > 10) { invalid.push(dimension); continue; }
    weighted += value * WEIGHTS[dimension] * 10;
  }
  return { weighted: activeWeight ? weighted / activeWeight : 0, invalid };
}

export function scoreCandidate(scorecard, mediaType, requirements = {}) {
  const { weighted, invalid } = weightedScore(scorecard, mediaType);
  const valid = invalid.length === 0;
  const semantic = Number(scorecard?.semantic ?? 0);
  const role = beatVisualRole(requirements);
  if (role === "designed") return {weighted, passesFloor: false, passesTolerance: false, role, reviewRequired: false};
  const floor = acceptanceFloor(requirements, false);
  const passesFloor = valid && semantic >= floor.semantic && weighted >= floor.weighted;
  // TOLERANT TIER (2026-07-30, user-directed): the strict floor above assumes every candidate must be
  // a near-exact literal match. Competitor practice (and the beats' own mustShow text, which already
  // says contextual b-roll is acceptable) tolerates genuinely on-topic but
  // non-literal footage. passesTolerance is a real, lower bar for that case -- NOT a relaxation of
  // mustAvoid (wrong-brand/wrong-subject exclusions stay hard, checked identically in both tiers) --
  // only usable by the producer when NO candidate in a beat's whole reviewed pool clears passesFloor,
  // and always recorded as reviewTier:"tolerant" with an honest note, never silently substituted.
  const tolerantFloor = role === "narrative-broll" ? REVIEW_FLOORS.roles["narrative-broll"] : REVIEW_FLOORS.tolerant;
  const passesTolerance = role !== "evidence" && role !== "designed" && valid && semantic >= tolerantFloor.semantic && weighted >= tolerantFloor.weighted;
  return { weighted, passesFloor, passesTolerance, role };
}

// PROPRIETARY MARKERS WIN OVER EVERYTHING (2026-08-07, Phase 2.5). Checked first and unconditionally:
// no combination of open-license-looking text can rescue a string that also says the asset is
// reserved, rights-managed, editorial-only, or licensed by permission. Fail closed -- on a monetised
// channel, mis-reading a proprietary asset as CC-BY is the expensive direction of this error.
const PROPRIETARY_RE = /all rights reserved|rights[- ]managed|editorial use only|used by permission|with permission|\bgetty\b|\bshutterstock\b|\balamy\b|\breuters\b|\bassociated press\b|\bap photo\b|royalty[- ]free license|licen[cs]ed to/;

export function normalizeLicense(text = "") {
  const value = String(text).toLowerCase();
  if (PROPRIETARY_RE.test(value)) return "review-required";
  if (/public[ -]?domain|publicdomain|\bpd\b|pdm|no known copyright/.test(value)) return "public-domain";
  if (/cc0|creativecommons\.org\/publicdomain\/zero|creative commons zero/.test(value)) return "cc0";
  if (/noncommercial|\bnc\b|no.?derivatives|\bnd\b|licenses\/by-(nc|nd)/.test(value)) return "review-required";
  // Openverse rawRights is the bare API license slug plus version, e.g. "by 2.0" / "by-sa 4.0" --
  // no "cc"/"creativecommons" prefix at all (2026-07-31: confirmed live, item02_shot013_open-media's
  // candidate had rawRights="by 2.0" and fell through both branches below to "review-required", even
  // though Openverse's own query already restricts results to license:"by,by-sa,cc0,pdm").
  //
  // THE BARE SLUG IS NOW ANCHORED AND SHAPED (2026-08-07). The original patch used \bby\b and
  // \bby-sa\b, with a comment claiming "word boundaries keep this from matching unrelated rawRights
  // text from other providers". That reasoning was exactly backwards: "by" is one of the most common
  // words in English, and it appears in almost every attribution string. Measured against real-world
  // license text, this classified ALL of the following as cc-by and passed them through
  // licenseAllowed:
  //     "Photo by John Smith, all rights reserved"
  //     "copyright 2026 by Acme Corp"
  //     "Getty Images, used by permission"
  //     "Editorial use only, by Reuters"
  // A rights gate that green-lights "all rights reserved" is worse than no rights gate, because the
  // run records a positive verdict. Openverse's real shape is the slug at the START of the string
  // followed by a version number, so that is what is matched now -- "by 2.0" still resolves, the
  // English preposition no longer does.
  const bareSlugSa = /^by-sa(\s+\d|$)/;
  const bareSlugBy = /^by(\s+\d|$)/;
  if (/cc[- /]?by[- /]?sa|licenses\/by-sa|attribution-sharealike/.test(value) || bareSlugSa.test(value)) return "cc-by-sa";
  if (/cc[- /]?by\b|licenses\/by\/|creative commons attribution/.test(value) || bareSlugBy.test(value)) return "cc-by";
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
  const { weighted, invalid } = weightedScore(score, candidate.mediaType);
  for (const dimension of invalid) errors.push(`scorecard.${dimension} must be 0-10`);
  // TOLERANT TIER (2026-07-30, user-directed): a real episode run failed 186/193 items against the
  // strict floor even where the beat's OWN mustShow text explicitly allowed generic/adjacent footage
  // (contextual b-roll is acceptable) -- the reviewer was scoring stricter than the
  // criteria it was given. reviewTier:"tolerant" (set by the producer, llm_review_media.mjs, ONLY when
  // no candidate in the beat's whole reviewed pool clears the strict floor) unlocks a real but still
  // meaningful lower bar, and requires an honestMissNote explaining why -- it never touches mustAvoid,
  // which stays hard-required exactly as before regardless of tier.
  const role = beatVisualRole(requirements);
  if (role === "designed") errors.push("designed-role beat must use its registered treatment without footage review");
  if (role === "narrative-broll") {
    const fit=selection.contextFit;
    if (!fit || typeof fit.fit !== "boolean" || ["subjectEvidence","placeTypeEvidence","eraEvidence","activityEvidence"].some(key=>String(fit?.[key]||"").trim().length<8)) errors.push("narrative B-roll requires observed context-fit evidence for subject, place type, era, and activity");
    else if (fit.fit !== true) errors.push("narrative B-roll scene does not fit the beat's subject, place type, era, and activity context");
  }
  const tolerant = selection.reviewTier === "tolerant" || selection.reviewTier === "narrative-broll";
  const { semantic: semanticFloor, weighted: weightedFloor } = acceptanceFloor(requirements, tolerant);
  if (tolerant && (role === "evidence" || role === "designed")) errors.push(`${role} beats cannot use a contextual review tier`);
  if ((score?.semantic ?? 0) < semanticFloor) errors.push(`scorecard.semantic must be at least ${semanticFloor}/10`);
  if (tolerant && String(selection.honestMissNote || "").trim().length < 20) errors.push("contextual review-tier selection requires honestMissNote (>=20 chars) explaining why no stricter-floor candidate existed");
  // action was previously a hard >=8/10 FLOOR on every video candidate, independent of whether the
  // beat's mustShow ever asked for real action footage (2026-07-29, user-directed removal): most
  // Video beats may be treated as contextual b-roll or push/blur/parallax stills-as-video,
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
  const avoidEvidence = selection.mustAvoidEvidence;
  const supersededSoft = new Set(role === "narrative-broll" && Array.isArray(requirements.softMustAvoid) ? requirements.softMustAvoid : []);
  if (avoid.length || Array.isArray(avoidEvidence)) {
    if (!Array.isArray(avoidEvidence)) {
      if (avoid.length) errors.push("mustAvoidEvidence must verify every forbidden visual exactly once");
    } else {
      const hardEvidence = avoidEvidence.filter(entry => !supersededSoft.has(String(entry?.exclusion || "")));
      const legacySoftEvidence = avoidEvidence.filter(entry => supersededSoft.has(String(entry?.exclusion || "")));
      const unexpected = avoidEvidence.filter(entry => !avoid.includes(String(entry?.exclusion || "")) && !supersededSoft.has(String(entry?.exclusion || "")));
      const softNames = legacySoftEvidence.map(entry => String(entry?.exclusion || ""));
      if (hardEvidence.length !== avoid.length || unexpected.length || new Set(softNames).size !== softNames.length)
        errors.push("mustAvoidEvidence must verify every forbidden visual exactly once");
      else for (const exclusion of avoid) {
        const row = hardEvidence.find(entry => entry?.exclusion === exclusion);
        if (!row || row.verifiedAbsent !== true || String(row.evidence || "").trim().length < 12)
          errors.push(`mustAvoidEvidence missing verified absence for: ${exclusion}`);
      }
    }
  }
  // The resolution floor is checked here, not only after download, so an undersized pick is refused
  // by history:review and history:apply from the same evidence the reviewer saw. See the
  // requiredImageMinWidth header for why it was invisible to every selecting stage before.
  const shortfall = imageWidthShortfall(requirements, candidate);
  if (shortfall) errors.push(`candidate width ${shortfall.width}px is below the ${shortfall.minimum}px minimum for this beat; an undersized image cannot be selected`);
  if (!licenseAllowed(selection.rightsVerdict || candidate.license,candidate)) errors.push("rightsVerdict is not allowed for this exact provider and asset class");
  if (String(selection.rightsEvidence || "").trim().length < 12) errors.push("rightsEvidence must identify the record/license evidence reviewed");
  if (candidate.mediaType === "video") {
    // THE ACTION WINDOW IS GATED ON THE BEAT'S TYPED INTENT, NOT ON THE FILE TYPE (2026-08-07).
    //
    // This required a valid window from every video, full stop. That silently asserted "video
    // implies a discrete visible action", which is false for the atmospheric and category b-roll
    // that makes up most video coverage on this channel -- and the fixture proved the cost: 14 video
    // beats refused for honestly reporting no action window on clips that never contained one. The
    // model's only way through was to invent an interval, which is precisely the fabricated evidence
    // this gate exists to catch.
    //
    // NOT WEAKENED: where the beat's narration does assert an action, the window is still mandatory
    // and still bounded by the real duration. What changed is that the requirement now comes from
    // the episode's own words (media_plan actionRequirement.mode, derived per beat) instead of being
    // assumed. A beat with no typed decision is treated as action-required -- fail closed, so an
    // un-migrated or hand-edited plan cannot quietly drop the requirement.
    const actionRequirement = effectiveActionRequirement(requirements);
    const mode = actionRequirement?.mode;
    const actionRequired = mode === undefined ? true : mode === "required";
    const hasWindow = Number.isFinite(selection.actionVisibleFrom) && Number.isFinite(selection.actionVisibleUntil);
    if (actionRequired && (!hasWindow || selection.actionVisibleUntil <= selection.actionVisibleFrom)) {
      errors.push(`this beat's narration asserts a visible action, so a valid actionVisibleFrom/actionVisibleUntil interval is required${actionRequirement?.description ? ` (${actionRequirement.description})` : ""}`);
    }
    // A window that IS reported must be truthful whether or not it was demanded -- a contextual beat
    // does not get to record an interval running past the end of the clip.
    if (hasWindow && Number.isFinite(candidate.duration) && selection.actionVisibleUntil > candidate.duration + 0.25) errors.push(`actionVisibleUntil exceeds candidate duration ${candidate.duration}s`);
    if (typeof selection.hasCameraMotion !== "boolean") errors.push("video requires hasCameraMotion boolean");
  }
  if (candidate.mediaType === "audio") {
    if (selection.auditioned !== true) errors.push("audio requires auditioned=true after listening to the review file");
    if (!Number.isFinite(selection.audibleFrom) || !Number.isFinite(selection.audibleUntil) || selection.audibleUntil <= selection.audibleFrom) errors.push("audio requires a valid audibleFrom/audibleUntil interval");
    const duration = Number(candidate.actualReviewDuration || candidate.duration || 0);
    if (duration > 0 && selection.audibleUntil > duration + 0.25) errors.push(`audibleUntil exceeds candidate duration ${duration}s`);
  }
  if (candidate.provider === "youtube") {
    let youtubePolicy = requirements.youtubePolicy || candidate.youtubePolicy || null;
    if (!youtubePolicy) youtubePolicy = resolveYoutubeChannelPolicy({ root: requirements.root || process.cwd(), strategyId: requirements.domainStrategyId || null });
    const clipMaximum = Number(youtubePolicy?.maximumClipSeconds);
    if (!Number.isFinite(clipMaximum) || clipMaximum <= 0) errors.push("active YouTube domain contract has no valid maximumClipSeconds");
    const purpose = String(requirements.youtubePurpose || requirements.sourcePurpose || candidate.youtubePurpose || candidate.purpose || "transformative-broll").trim().toLowerCase();
    const facePolicy = youtubePolicy?.faceCheck || {};
    const faceAllowed = (facePolicy.allowFacesForPurposes || []).map(value => String(value).toLowerCase()).includes(purpose);
    if (String(selection.transformativeUseNote || "").trim().length < 40) errors.push("youtube pick requires transformativeUseNote (>=40 chars) proving narration comments on/analyzes/contextualizes the clip rather than decorating it");
    if (facePolicy.mandatory !== false && !faceAllowed && String(selection.faceCheckEvidence || "").trim().length < 12) errors.push(`youtube purpose ${purpose} requires faceCheckEvidence under the active domain contract`);
    if (Number.isFinite(clipMaximum) && Number.isFinite(selection.actionVisibleFrom) && Number.isFinite(selection.actionVisibleUntil) && (selection.actionVisibleUntil - selection.actionVisibleFrom) > clipMaximum) errors.push(`youtube clip window exceeds the ${clipMaximum}s maximumClipSeconds cap for ${youtubePolicy.strategyId || "the active domain"}`);
  }
  const rejected = selection.rejected;
  // THE COMPARATIVE FLOOR COUNTS COMPARISONS THAT HAPPENED (2026-08-08).
  //
  // It counted the whole candidate BATCH, which was equivalent while the reviewer scored every
  // shortlisted candidate. Once the initial review budget is decoupled from the reservoir width
  // (build/config/media_review_policy.json initialReviewBudgetPerBeat), a beat with a budget of 3
  // has exactly 2 reviewed losers, and a batch-derived floor of 3 would demand a comparison nobody
  // made. There are only two ways to satisfy that, and both are corruptions of the evidence this
  // gate exists to protect: buy a fourth review purely to fill the record, or label an unjudged
  // reservoir candidate "rejected". So the floor now derives from what was actually reviewed.
  //
  // NOT WEAKENED. The requirement is still "prove a real comparison happened" -- the same demand,
  // measured against the real denominator. Deterministic exclusions (wrong media type, undersized,
  // rights, not shortlisted) still appear in rejected[] with their own rejectionStage provenance and
  // still count, because those refusals genuinely occurred; they simply never masquerade as reviewer
  // verdicts. When the caller cannot report a reviewed count, the batch-derived floor stands.
  const reviewedCount = Number(requirements.semanticallyReviewedCount);
  const comparisonBase = Number.isFinite(reviewedCount) && reviewedCount > 0 ? reviewedCount : candidateCount;
  const minimumRejected = Math.min(Math.max(comparisonBase - 1, 0), 3);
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

// Candidate reservoirs can contain the same source id more than once when several query passes
// surface it.  Rejected evidence is keyed by candidate identity, so preserve the first truthful
// rejection and discard only later duplicate rows.  This is normalization of deterministic
// producer output; the independent verifier remains the authority for minimum counts, provenance,
// and all other admissibility rules.
export function dedupeRejectedEvidence(rejected = []) {
  if (!Array.isArray(rejected)) return rejected;
  const seen = new Set();
  return rejected.filter((row) => {
    const id = String(row?.id || "");
    if (!id || seen.has(id)) return !id;
    seen.add(id);
    return true;
  });
}
