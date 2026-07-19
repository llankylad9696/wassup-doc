#!/usr/bin/env node
// STAGED STORYBOARD ENGINE (overhaul 2026-07-12) — draft → review → final(LOCKED) → data.mjs.
// Never ship the first thought: the draft must survive a critic pass with written rejections
// before it can be locked, and gen refuses to run against a hand-drifted data.mjs.
//
// Files (build/storyboard/):
//   draft.json   — full beat list (agent-authored, from script + style profile + EDIT_DNA)
//   review.json  — critic pass output: per-beat verdicts, rejected_because entries, fixes
//   final.json   — the locked plan (post-review); every beat carries cue/visual/source/rationale
//   ../storyboard_lock.json — sha256 of final.json + episode id (written by `lock`)
//
// Commands:
//   node build/tools/storyboard.mjs review     — validate draft.json (structure + profile compliance)
//   node build/tools/storyboard.mjs lock       — validate final.json + review.json, write the lock
//   node build/tools/storyboard.mjs verify     — re-check the lock (guard_snap calls this when present)
//
// Beat schema (draft/final): { id, cue: "<spoken words>", spoken_summary, visual_intent,
//   media: { source: "own|pexels|pixabay|openmedia|archive|nasa|logos|ai-gen", query|file, rationale },
//   type: "takeover|broll|card|dataviz|map|document", estStart }
//
// Document-level fields (2026-07-13, footage-first storyboarding — see PRODUCTION_MASTER §2.0a):
//   nicheConfirmation: { method: "clear_from_script"|"explicit_user_input"|"competitor_edit_dna",
//     confidence: "high"|"medium"|"low", details }
//   footageResearch: { specificQueries: [{query, entity_or_event, source: "archive"|"loc"|"openmedia",
//     found: bool, candidateFile?, note}], notFound: [...] } — see fetch_archive.mjs --candidates.
// A beat placing SPECIFIC real footage found this way (not a generic keyword b-roll fill) should
// use media.source: "archive-specific" and set beat.treatment: "archival-fullbleed" (or another
// bespoke treatment) — distinct from source:"archive" generic keyword fills, so gen.mjs/the
// composition author can give it the deliberate, minimal-overlay treatment real footage deserves
// rather than the standard b-roll-tint pattern.
//   bgmSelection: { file: "<assets/bgm(_brand)/track.mp3 basename>", reason, candidatesConsidered }
//     — a deliberate mood/pacing pick, not the old random-shuffle-at-concat-time default.
// MULTI-INTERVAL SOURCE REUSE (2026-07-13, user-directed): a long-form single source (e.g. a
// 30-min archival video of an arrest) can legitimately supply footage to MORE THAN ONE beat, at
// DIFFERENT non-overlapping intervals — this is opportunistic full-utilization, not the default.
// A beat reusing a source another beat already references (same media.file) MUST set:
//   media.clipIn / media.clipOut  — explicit in/out points in SECONDS into that same source file
//   media.reuseRationale          — why THIS interval, at THIS beat, is a deliberate reuse (not
//                                   laziness/default) — same rigor bar as media.rationale.
//   media.sourceDuration          — optional, full duration (sec) of the source file, probed once
//                                   at fetch time via ffprobe (storyboard.mjs never shells out).
// Validation: two beats sharing media.file with OVERLAPPING [clipIn,clipOut] is a hard FAIL
// (duplicate use of the identical interval). Non-overlapping intervals of the same file are
// expected and fine. clipOut must be > clipIn, and both within [0, sourceDuration] when present.
// Actual slicing happens via build/tools/slice_source.mjs (--src --in --out --dest), which
// verifies the sliced output for real before gen/render ever sees it (no silent fallback).
// Every other asset-fetch tool (fetch_stock/fetch_archive/fetch_openmedia --candidates, and
// fetch_sfx --pick/--reason) now also requires an explicit reasoned selection, never a silent
// top-result auto-pick — the same standard applies suite-wide, not just to footage placement.
// SCENE REPEAT (2026-07-13, user-directed) — a SEPARATE, STRICTER rule from MULTI-INTERVAL
// SOURCE REUSE above. Read the distinction carefully, they are easy to conflate:
//   - MULTI-INTERVAL SOURCE REUSE = same SOURCE FILE, DIFFERENT footage shown (different
//     clipIn/clipOut intervals of one long clip). Always fine with media.reuseRationale —
//     this is opportunistic full-utilization of a rich source, not laziness.
//   - SCENE REPEAT (this rule) = the LITERAL SAME SHOT shown twice — identical media.file (or,
//     at draft stage before a file is fetched, the identical media.query + chosen candidate)
//     with NO clipIn/clipOut differentiation. Showing a viewer the exact same footage/photo
//     twice reads as cheap and repetitive by default and is a hard FAIL — UNLESS the beat
//     carries media.repeatJustification: { reason: "hook"|"story-callback"|
//     "illustrative-anchor", detail }. "hook" = the same shot deliberately opens AND closes
//     the video as a bookend; "story-callback" = a later beat intentionally re-shows an
//     earlier shot to invoke it (e.g. returning to the same mugshot when the verdict lands);
//     "illustrative-anchor" = one strong image is deliberately reused as the fixed visual
//     anchor for a recurring motif. Missing/empty repeatJustification on a genuine repeat is
//     die()'d — this is the "last resort" case the user described, not a default.
// SUB-BEAT SEGMENTS + NO-SILENT-LOOP + THEMATIC FALLBACK (2026-07-13, user-directed, EP021
// real-world confirmed defects — see PRODUCTION_MASTER §2.0b): a beat spanning several concrete
// visual concepts (white rice -> lentils -> canned vegetables -> "impossible to force down") may
// carry beat.segments: [{cue, startWord, endWord, media:{...same shape as beat.media...},
// holdSec?, thematicFallback?, thematicReason?}] — each segment word-anchored (cue-snap
// infrastructure, not arbitrary time splits), non-overlapping and monotonic by startWord/endWord,
// and validated with the SAME rigor as a top-level beat (substantive rationale, scene-repeat via
// repeatJustification). NO-SILENT-LOOP: a beat/segment whose declared holdSec exceeds its
// media.sourceDuration with no valid distinct source interval is refused; there is no loop waiver.
// — the "chicken-boiling clip visibly loops for the whole item" defect, never a silent default.
// THEMATIC FALLBACK: segments with no exact-match footage (an emotional/conceptual line) may set
// thematicFallback:true + thematicReason explaining the broader visual chosen for the THEME —
// this is agent judgment at authoring time; the code only validates the reasoning was recorded,
// it does not and cannot auto-classify themes (no ML/embeddings — see PRODUCTION_MASTER §2.0b).
// audit_all.mjs additionally cross-checks the RENDERED item timings in data.mjs (not just the
// storyboard) for the same two real-world defects: ITEM-BOUNDARY BLEED (a primaryBroll insert's
// stock file must keyword-match the ITEMS entry whose announce/end window contains its start
// time) and LOOP VISIBILITY (an item's stock[] pool's total ffprobed duration must cover its
// b-roll window without repeating any source; there is no loop waiver).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
verifyGateIntegrity("storyboard.mjs");

const ROOT = process.cwd();
const SB = path.join(ROOT, "build", "storyboard");
const cmd = process.argv[2];
const die = (m) => { console.error("✘ storyboard: " + m); process.exit(1); };
const load = (f) => { const p = path.join(SB, f); if (!fs.existsSync(p)) die(`missing ${path.relative(ROOT, p)}`); return JSON.parse(fs.readFileSync(p, "utf8")); };
const fullSha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
function verifyCycleLock(){
  const file=path.join(ROOT,"build","storyboard_cycle_lock.json");if(!fs.existsSync(file))die("missing storyboard_cycle_lock.json — media census plus three distinct revisions and independent reviews are mandatory before lock");
  let lock;try{lock=JSON.parse(fs.readFileSync(file,"utf8"));}catch{die("storyboard_cycle_lock.json unreadable");}
  for(const binding of [...(lock.revisions||[]),...(lock.reviews||[])]){const target=path.resolve(ROOT,binding.file);if(!fs.existsSync(target)||fullSha(target)!==binding.fileSha256)die(`storyboard cycle evidence changed: ${binding.file}`);}
  for(const [relative,expected] of [[lock.censusFile,lock.censusFileSha256],[lock.policyFile,lock.policyFileSha256],[lock.finalFile,lock.finalFileSha256]]){const target=path.resolve(ROOT,relative||"");if(!relative||!fs.existsSync(target)||fullSha(target)!==expected)die(`storyboard cycle binding changed or missing: ${relative||"unknown"}`);}
  return lock;
}

// PRESENCE-IS-NOT-CORRECTNESS helper (2026-07-13, user-directed, all projects): a rationale/
// reason/detail field that merely exists is trivially satisfiable ("x", "ok", "-") and proves
// nothing. Require a minimum length AND reject a fixed list of known-generic filler so a field
// must contain an actual explanation to pass. The 15-char floor is deliberately low (this is a
// floor, not a quality bar) — it exists to structurally block one-word non-answers, not to judge
// prose quality, which no automated check can do reliably.
const GENERIC_FILLER = new Set(["ok", "okay", "good", "fine", "x", "-", "n/a", "na", "yes", "no",
  "looks good", "correct", "valid", "done", "fits", "works", "test", "placeholder", "tbd", "todo"]);
function hasSubstance(s, minLen = 15) {
  if (typeof s !== "string") return false;
  const t = s.trim();
  if (t.length < minLen) return false;
  if (GENERIC_FILLER.has(t.toLowerCase())) return false;
  return true;
}

// Fetched tiers (searched, not owned/generated) — the beats that need semantic direction
// BEFORE search and visual confirmation AFTER. Shared by the semantic-beat gate, the reuse
// advisory, and the lock-time relevance gate below.
const FETCHED_TIER_SOURCES = new Set(["pexels", "pixabay", "stock", "openmedia", "archive", "nasa"]);
const isVideoMedia = (m) => m?.mediaType === "video" || /\.(mp4|mov|webm)$/i.test(m?.file || "");
const isStillMedia = (m) => m?.mediaType === "image" || /\.(png|jpe?g|webp|gif)$/i.test(m?.file || "");
const IMAGE_TREATMENT_POLICY = JSON.parse(fs.readFileSync(
  path.join(ROOT, "build", "config", "image_treatment_policy.json"), "utf8"));
const SHOWCASE_TREATMENTS = new Set(Object.keys(IMAGE_TREATMENT_POLICY.primaryTreatments || {}));
const IMAGE_MODIFIERS = new Set(Object.keys(IMAGE_TREATMENT_POLICY.modifiers || {}));

function validateBeats(doc, stage) {
  if (!doc.episode) die(`${stage}: no episode id`);
  if (!doc.styleProfile) die(`${stage}: no styleProfile — briefing must select one (build/style_profiles/)`);
  const profPath = path.join(ROOT, "build", "style_profiles", `${doc.styleProfile}.json`);
  if (!fs.existsSync(profPath)) die(`${stage}: unknown styleProfile "${doc.styleProfile}"`);
  const prof = JSON.parse(fs.readFileSync(profPath, "utf8"));
  const errs = [];

  // WEIGHTED CHANNEL PROFILE (2026-07-13 architecture upgrade, doc P1 "Dynamic audience and
  // niche profiles"): the single styleProfile pick is no longer the ONLY audience input — every
  // episode requires build/intelligence/channel_profile.json (per-project, NOT synced) with a
  // profile_mix (weights over the style profiles), an audience block, editorial block,
  // confidence >= 0.6, and substantive evidence[]. styleProfile stays but MUST equal the
  // dominant mix component — a hybrid format (e.g. medical documentary) is expressed by the
  // mix, not by forcing one pure profile. Hard gate, no bypass: a low-confidence or
  // evidence-free profile means the niche was guessed, which PASS 0 already forbids.
  {
    const cpPath = path.join(ROOT, "build", "intelligence", "channel_profile.json");
    if (!fs.existsSync(cpPath)) die(`${stage}: no build/intelligence/channel_profile.json — author the weighted channel profile (profile_mix, audience, editorial, confidence, evidence[]) before storyboarding. See PRODUCTION_MASTER §0d. The briefing step prints a template when it is missing.`);
    let cp;
    try { cp = JSON.parse(fs.readFileSync(cpPath, "utf8")); } catch (e) { die(`${stage}: channel_profile.json unreadable: ${e.message}`); }
    if (!cp.profile_mix || typeof cp.profile_mix !== "object" || !Object.keys(cp.profile_mix).length)
      die(`${stage}: channel_profile.json has no profile_mix — weights over build/style_profiles/ ids (e.g. {"explainer":0.55,"documentary":0.25,"listicle_senior":0.20})`);
    const mixSum = Object.values(cp.profile_mix).reduce((a, b) => a + b, 0);
    if (Math.abs(mixSum - 1) > 0.05) die(`${stage}: channel_profile.json profile_mix weights sum to ${mixSum.toFixed(2)} — must sum to 1.0 (±0.05)`);
    for (const k of Object.keys(cp.profile_mix))
      if (!fs.existsSync(path.join(ROOT, "build", "style_profiles", `${k}.json`))) die(`${stage}: channel_profile.json profile_mix names unknown profile "${k}"`);
    if (!(typeof cp.confidence === "number" && cp.confidence >= 0.6))
      die(`${stage}: channel_profile.json confidence ${cp.confidence ?? "(missing)"} < 0.6 — do not storyboard on a low-confidence audience model; confirm with the user or a competitor reference set first (same bar as nicheConfirmation)`);
    if (!Array.isArray(cp.evidence) || !cp.evidence.some(e => hasSubstance(e)))
      die(`${stage}: channel_profile.json evidence[] is missing or all-filler — record the REAL signals behind this profile (script terminology, host framing, competitor set, audience metadata)`);
    if (!cp.audience || typeof cp.audience !== "object" || !Object.keys(cp.audience).length)
      die(`${stage}: channel_profile.json has no audience block (age_range, language, knowledge_level, reading_speed, visual_sensitivity...)`);
    const dominant = Object.entries(cp.profile_mix).sort((a, b) => b[1] - a[1])[0][0];
    if (dominant !== doc.styleProfile)
      die(`${stage}: styleProfile "${doc.styleProfile}" is not the dominant channel_profile.json mix component ("${dominant}" at ${cp.profile_mix[dominant]}) — styleProfile is DERIVED from the mix, not chosen independently. Fix one of them.`);
  }

  // NICHE CONFIRMATION (2026-07-13, user-directed) — a style profile can be auto-picked wrong
  // silently; the fix is a real record of HOW it was decided, hard-gated, not left to agent
  // discretion mid-session. Low confidence without the user or a competitor EDIT_DNA behind it
  // is not allowed to reach a draft at all.
  const nc = doc.nicheConfirmation;
  if (!nc || !nc.method || !nc.confidence) die(`${stage}: no nicheConfirmation {method, confidence, details} — how was styleProfile "${doc.styleProfile}" decided? (clear_from_script | explicit_user_input | competitor_edit_dna)`);
  if (nc.confidence === "low" && nc.method !== "explicit_user_input" && nc.method !== "competitor_edit_dna")
    die(`${stage}: nicheConfirmation.confidence is "low" but method is "${nc.method}" — ask the user to pinpoint niche/audience, or ask for a competitor video to run through study_competitor.mjs, before drafting further. Guessing on a low-confidence niche is not allowed.`);
  // PRESENCE-IS-NOT-CORRECTNESS (2026-07-13): {method,confidence} existing proves nothing about
  // HOW the decision was actually made — "details" was documented in the schema comment since
  // 2026-07-13 PASS 0 but never actually checked, so `details: "x"` (or an omitted field) was
  // silently accepted. Require a real explanation.
  if (!hasSubstance(nc.details)) die(`${stage}: nicheConfirmation.details is missing or too thin ("${nc.details || ""}") — write the actual reasoning behind method "${nc.method}"/confidence "${nc.confidence}", not a placeholder`);

  // SPECIFIC-FOOTAGE RESEARCH (2026-07-13, user-directed) — before generic b-roll planning,
  // the agent must have actively searched for REAL, NAMED footage the script's content plausibly
  // has (an arrest, a mugshot, a real interview, a real historical event) via fetch_archive.mjs
  // (Internet Archive + LoC) and fetch_openmedia.mjs (Wikimedia), not just defaulted straight to
  // keyword b-roll. A finding of "searched, nothing real exists for this beat" is a legitimate,
  // valid outcome and satisfies this — skipping the search entirely does not.
  const fr = doc.footageResearch;
  if (!fr || !Array.isArray(fr.specificQueries)) die(`${stage}: no footageResearch {specificQueries[], found[], notFound[]} — record every specific-footage search attempted (query + outcome) before drafting generic b-roll fills. If truly nothing in this episode plausibly has real archival footage, record specificQueries: [] with a note explaining why, don't just omit the field.`);
  // PRESENCE-IS-NOT-CORRECTNESS: an empty-but-unexplained specificQueries[] used to pass this
  // gate outright (an array exists, checked, done) — that's exactly the "searched" claim with no
  // evidence the search actually happened. Each entry must name what was searched and its real
  // outcome; a genuinely-empty array must carry fr.note explaining why nothing was worth searching.
  if (fr.specificQueries.length === 0 && !hasSubstance(fr.note))
    die(`${stage}: footageResearch.specificQueries is empty with no fr.note — explain why this episode plausibly has nothing worth archive/openmedia searching, don't just leave the array empty`);
  fr.specificQueries.forEach((q, i) => {
    if (!q.query || !q.entity_or_event) errs.push(`footageResearch.specificQueries[${i}]: missing query/entity_or_event — record what was actually searched, not just that a search "happened"`);
    if (typeof q.found !== "boolean") errs.push(`footageResearch.specificQueries[${i}] "${q.query || "?"}": found must be true/false, not omitted`);
    else if (q.found && !q.candidateFile) errs.push(`footageResearch.specificQueries[${i}] "${q.query || "?"}": found:true but no candidateFile — a "found" search with nothing pointed to is unverifiable`);
    else if (!q.found && !hasSubstance(q.note)) errs.push(`footageResearch.specificQueries[${i}] "${q.query || "?"}": found:false needs a substantive note (what was tried / why nothing fit), not just the flag`);
  });

  // RIGOROUS ASSET SELECTION, universal (2026-07-13, user-directed) — the same standard PASS 0
  // set for footage now applies to every asset type, not just archive footage: a one-pass blind
  // fetch/default-pick is not allowed anywhere. BGM specifically used to be pure random shuffle
  // at concat time (final_concat.sh) — the least rigorous choice in the whole pipeline. It is now
  // a deliberate storyboard-time decision, hard-gated the same way as nicheConfirmation.
  const bgm = doc.bgmSelection;
  if (!bgm || !bgm.file || !bgm.reason) die(`${stage}: no bgmSelection {file, reason, candidatesConsidered} — pick deliberately from assets/bgm/ and record why. final_concat.sh has no random or environment fallback.`);
  if (!(Number.isInteger(bgm.candidatesConsidered) && bgm.candidatesConsidered >= 3)) die(`${stage}: bgmSelection.candidatesConsidered must be an integer >=3 — a single un-compared track cannot lock`);
  // PRESENCE-IS-NOT-CORRECTNESS: `reason` truthy ("x" passes) proved nothing about whether the
  // pick was actually deliberate — require a real explanation of the mood/pacing fit.
  if (!hasSubstance(bgm.reason)) die(`${stage}: bgmSelection.reason is missing or too thin ("${bgm.reason || ""}") — explain why "${bgm.file}" fits this episode's mood/pacing, not a placeholder`);
  // BASENAME-ONLY (2026-07-13, real EP021 defect): final_concat.sh joins bgm.file onto its own
  // BGM_DIR ("assets/bgm/" + bgm.file) — a file value that ALREADY includes the "assets/bgm/"
  // prefix produces a doubled, nonexistent path ("assets/bgm/assets/bgm/track.mp3") and CONCAT
  // hard-fails. This is exactly the kind of authoring mistake a schema check should make
  // impossible rather than relying on the agent to remember the convention correctly every time.
  if (/[\\/]/.test(bgm.file)) die(`${stage}: bgmSelection.file "${bgm.file}" must be a bare filename (e.g. "kitchen_glow.mp3"), not a path — final_concat.sh joins it onto assets/bgm/ itself; including the directory prefix produces a doubled, nonexistent path and hard-fails CONCAT.`);

  const beats = doc.beats || [];
  if (beats.length < 5) die(`${stage}: only ${beats.length} beats — a full episode plan has every scene`);
  const pacingPolicy=JSON.parse(fs.readFileSync(path.join(ROOT,"build","config","storyboard_intelligence.json"),"utf8")),pacing=doc.pacingPlan?.beatDecisions;
  if(!Array.isArray(pacing)||pacing.length!==beats.length||new Set(pacing.map(item=>item.beatId)).size!==beats.length||pacing.some(item=>!beats.some(beat=>beat.id===item.beatId)))die(`${stage}: pacingPlan.beatDecisions must cover every beat exactly once`);
  for(const decision of pacing){
    if(!["high","medium","low"].includes(decision.informationDensity))errs.push(`pacing ${decision.beatId}: informationDensity must be high|medium|low`);
    if(!pacingPolicy.shotRangesSec[decision.pacingClass])errs.push(`pacing ${decision.beatId}: unknown pacingClass "${decision.pacingClass}"`);
    if(!["single-hold","subcuts","rapid-montage","breathing-hold"].includes(decision.cutStrategy))errs.push(`pacing ${decision.beatId}: invalid cutStrategy`);
    if(!hasSubstance(decision.rationale,30))errs.push(`pacing ${decision.beatId}: substantive cut/pacing rationale required`);
    const range=pacingPolicy.shotRangesSec[decision.pacingClass]||[0,0],factor=pacingPolicy.densityAdjustment[decision.informationDensity]||1,min=range[0]*factor,max=range[1]*factor;
    if(!(typeof decision.plannedShotSec==="number"&&decision.plannedShotSec>=min-0.05&&decision.plannedShotSec<=max+0.05))errs.push(`pacing ${decision.beatId}: plannedShotSec ${decision.plannedShotSec} outside adaptive ${min.toFixed(2)}-${max.toFixed(2)}s range`);
  }
  const durationSec=Number(doc.durationSec),continuity=Number(pacingPolicy.timeline.continuityToleranceSec||0.05);
  if(!Number.isFinite(durationSec)||durationSec<=0)errs.push(`${stage}: durationSec must be the positive transcript-bound episode duration`);
  for(let i=0;i<beats.length;i++){
    const beat=beats[i],start=Number(beat.timelineStartSec),end=Number(beat.timelineEndSec);
    if(!Number.isFinite(start)||!Number.isFinite(end)||end<=start)errs.push(`beat ${beat.id||i}: timelineStartSec/timelineEndSec must define a positive exact interval`);
    if(i===0&&Math.abs(start)>continuity)errs.push(`beat ${beat.id||i}: timeline must begin at 0s`);
    if(i&&Number.isFinite(start)&&Number.isFinite(Number(beats[i-1].timelineEndSec))&&Math.abs(start-Number(beats[i-1].timelineEndSec))>continuity)errs.push(`beats ${beats[i-1].id} -> ${beat.id}: timeline gap/overlap exceeds ${continuity}s`);
    const media=[beat.media,...(beat.segments||[]).map(segment=>segment.media)].filter(Boolean),visualIntervals=[];
    for(const [mi,item] of media.entries()){
      const mediaStart=Number(item.timelineStartSec),mediaEnd=Number(item.timelineEndSec),span=mediaEnd-mediaStart;
      if(!item.allocationId||!item.mediaType||!Number.isFinite(mediaStart)||!Number.isFinite(mediaEnd)||span<=0)errs.push(`beat ${beat.id} media[${mi}]: allocationId, mediaType, and a positive exact timeline interval are mandatory`);
      else if(mediaStart<start-continuity||mediaEnd>end+continuity)errs.push(`beat ${beat.id} media[${mi}]: interval ${mediaStart}-${mediaEnd} escapes beat ${start}-${end}`);
      else visualIntervals.push({start:mediaStart,end:mediaEnd,index:mi});
      if((item.mediaType==="image"||/\.(?:png|jpe?g|webp|gif|svg)$/i.test(item.file||""))&&span>Number(pacingPolicy.timeline.stillStaticMaxSec||3)&&(!item.motionTreatment||/^(?:hold|static|none)$/i.test(item.motionTreatment)))errs.push(`beat ${beat.id} media[${mi}]: still spans ${span.toFixed(2)}s without a governed moving treatment`);
    }
    visualIntervals.sort((a,b)=>a.start-b.start);if(!visualIntervals.length)errs.push(`beat ${beat.id}: no exact-timeline visual allocation`);else{if(Math.abs(visualIntervals[0].start-start)>continuity||Math.abs(visualIntervals.at(-1).end-end)>continuity)errs.push(`beat ${beat.id}: planned visual media must cover the beat from ${start} through ${end}`);for(let mi=1;mi<visualIntervals.length;mi++)if(Math.abs(visualIntervals[mi].start-visualIntervals[mi-1].end)>continuity)errs.push(`beat ${beat.id}: media[${visualIntervals[mi-1].index}] -> media[${visualIntervals[mi].index}] has a visual gap or overlap`);}
  }
  if(beats.length&&Number.isFinite(durationSec)&&Math.abs(Number(beats.at(-1).timelineEndSec)-durationSec)>continuity)errs.push(`${stage}: final beat must end at durationSec ${durationSec}`);
  if(Number.isFinite(durationSec)&&durationSec>0){
    const windows=Math.ceil(durationSec/300),heroes=beats.filter(beat=>beat.heroMoment&&typeof beat.heroMoment==="object");
    const allowedHeroTypes=new Set(["full-takeover","data-viz","evidence-reveal","parallax-2.5d","collage-build","map-sequence","source-document"]);
    for(const beat of heroes)if(!allowedHeroTypes.has(beat.heroMoment.type)||!hasSubstance(beat.heroMoment.rationale,30))errs.push(`beat ${beat.id}: heroMoment needs an approved type and substantive rationale`);
    for(let window=0;window<windows;window++){const count=heroes.filter(beat=>Number(beat.timelineStartSec)>=window*300&&Number(beat.timelineStartSec)<Math.min(durationSec,(window+1)*300)).length,min=Number(pacingPolicy.timeline.heroMomentsPerFiveMinutes.min),max=Number(pacingPolicy.timeline.heroMomentsPerFiveMinutes.max);if(count<min||count>max)errs.push(`hero cadence window ${window+1}/${windows}: ${count} hero moments outside ${min}-${max}`);}
    // DESIGNED-SCENE VISIBILITY IN PATTERN-FATIGUE ACCOUNTING (2026-07-19, user-approved fix —
    // see PIPELINE_STATE.md "S20 genuine architecture blocker"). This loop used to select media
    // via `.filter(item=>item?.file)`, which silently excluded every designed-scene beat (no file
    // by design, see the DESIGNED-SCENE EXEMPTION above) from the same-visual-type streak/runtime-
    // share fatigue check entirely. That is not a neutral omission: a cut to a native designed
    // motion-graphics card is a REAL cut the viewer sees and a genuine pattern-interrupt — treating
    // it as invisible meant a long run of stock stills with designed cards interleaved between them
    // measured as one unbroken image streak (confirmed on EP001: real max consecutive-image streak
    // dropped from 30 beats to 6 once designed beats were counted in the sequence, because they are
    // well-distributed throughout the episode and legitimately break up runs of stills). Designed
    // beats now participate using their own `media.mediaType` ("designed") kind, same as image/
    // video; only a media entry with neither a file nor a designed-scene sourceType is excluded
    // (nothing real to plot on the timeline).
    const runtime=new Map(),visualSequence=[];for(const beat of beats)for(const media of [beat.media,...(beat.segments||[]).map(segment=>segment.media)].filter(item=>item?.file||item?.sourceType==="designed-scene")){const kind=beat.heroMoment?"hero":media.mediaType||(/\.(?:mp4|mov|webm)$/i.test(media.file||"")?"video":/\.(?:png|jpe?g|webp|gif|svg)$/i.test(media.file||"")?"image":media.source||beat.type||"other"),span=Math.max(0,Number(media.timelineEndSec)-Number(media.timelineStartSec));runtime.set(kind,(runtime.get(kind)||0)+span);visualSequence.push({kind,start:Number(media.timelineStartSec),beatId:beat.id});}for(const [kind,seconds] of runtime)if(seconds/durationSec>Number(pacingPolicy.timeline.sameVisualTypeRuntimeShareMax)+.001)errs.push(`${stage}: visual class ${kind} occupies ${(seconds/durationSec*100).toFixed(1)}% > ${(pacingPolicy.timeline.sameVisualTypeRuntimeShareMax*100).toFixed(1)}% ceiling`);visualSequence.sort((a,b)=>a.start-b.start);let streak=0,lastKind=null;for(const row of visualSequence){streak=row.kind===lastKind?streak+1:1;lastKind=row.kind;if(streak>Number(pacingPolicy.timeline.sameVisualTypeConsecutiveMax))errs.push(`${stage}: visual class ${row.kind} appears ${streak} times consecutively at beat ${row.beatId}, above the ${pacingPolicy.timeline.sameVisualTypeConsecutiveMax} pattern-fatigue ceiling`);}
    const uses=new Map();for(const beat of beats)for(const media of [beat.media,...(beat.segments||[]).map(segment=>segment.media)].filter(item=>item?.file)){const key=String(media.file).replaceAll("\\","/");if(!uses.has(key))uses.set(key,[]);uses.get(key).push({beat,media});}for(const [file,rowsUnsorted] of uses){const rows=rowsUnsorted.sort((a,b)=>Number(a.media.timelineStartSec)-Number(b.media.timelineStartSec));if(rows.length>Number(pacingPolicy.timeline.sameAssetReuseMax)){if(rows.length>Number(pacingPolicy.timeline.callbackReuseMax))errs.push(`${file}: exact asset used ${rows.length} times > callback ceiling ${pacingPolicy.timeline.callbackReuseMax}`);for(let i=1;i<rows.length;i++){const separation=Number(rows[i].media.timelineStartSec)-Number(rows[i-1].media.timelineEndSec);if(separation<Number(pacingPolicy.timeline.callbackMinimumSeparationSec)||!hasSubstance(rows[i].media.repeatJustification?.detail,30))errs.push(`${file}: callback reuse needs ${pacingPolicy.timeline.callbackMinimumSeparationSec}s separation and substantive repeatJustification.detail`);}}}
  }
  // REUSE-VS-FETCH ADVISORY (2026-07-13, user-directed): the goal per PRODUCTION_MASTER §7
  // Tier 1 is to INTELLIGENTLY choose between an existing asset and a fresh fetch at draft
  // time, not just eventually place whatever gets fetched. Cross-checking that judgment call
  // programmatically is inherently fuzzy (asset filenames vs. a beat's query text have no
  // reliable exact-match key) — a HARD fail here would trade one false-positive class (missed
  // reuse) for another (blocking a genuinely-correct fresh fetch that happens to share a word
  // with an unrelated existing file), which the user explicitly does not want. So this is
  // WARN-only, surfaced loudly during `review`/`lock` so it can't be silently missed, never a
  // die(): it's a nudge to double-check, not a gate that can be wrong and still block a render.
  {
    const libFiles = [];
    for (const dir of ["assets/stock", "assets/cutouts", "assets/illus"]) {
      const p = path.join(ROOT, dir);
      if (fs.existsSync(p)) for (const f of fs.readdirSync(p)) if (fs.statSync(path.join(p, f)).isFile()) libFiles.push(f);
    }
    const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/).filter(w => w.length > 3);
    const FRESH_FETCH_SOURCES = new Set(["pexels", "pixabay", "stock", "openmedia", "archive", "nasa"]);
    for (const b of beats) {
      const m = b.media || {};
      if (!FRESH_FETCH_SOURCES.has(m.source)) continue;
      const queryWords = new Set(norm(m.query));
      if (!queryWords.size) continue;
      for (const f of libFiles) {
        const fileWords = norm(f);
        const overlap = fileWords.filter(w => queryWords.has(w));
        if (overlap.length >= 2) {
          console.warn(`  ⚠ REUSE CHECK beat ${b.id}: media.query "${m.query}" (source: ${m.source}) shares ${overlap.length} word(s) [${overlap.join(", ")}] with existing library file "${f}" — double-check this isn't a beat that should reuse an existing asset instead of fetching new (§7 Tier 1). Not a hard fail (fuzzy match, could be a coincidence) — a deliberate fresh-fetch decision is fine if the existing file genuinely doesn't fit.`);
        }
      }
    }
  }
  // STRUCTURED SEMANTIC BEATS (2026-07-13 architecture upgrade, doc §4 — supersedes the thin
  // visual_intent-only requirement; visual_intent stays for backward compat but these fields are
  // the real gate). Keyword search on the cue's literal nouns is exactly how "foods you will
  // struggle to eat" becomes a search for "difficult food" — the fix is a structured record of
  // MEANING before any search: what the viewer must take away, what must be visible, what must
  // not, and 2+ genuinely DIFFERENT query families (literal/situational/reaction/detail/
  // metaphorical) so retrieval explores interpretations, not synonyms. Required for every beat
  // whose media comes from a FETCHED tier (searched, not owned/generated) — own/ai-gen/logos
  // beats are authored, not retrieved, and skip this. Enforced at draft AND final.
  const QUERY_FAMILIES = ["literal", "situational", "reaction", "detail", "metaphorical"];
  function checkSemantics(b, label) {
    const m = b.media || {};
    const segFetched = (b.segments || []).some(s => FETCHED_TIER_SOURCES.has(s.media?.source));
    if (!FETCHED_TIER_SOURCES.has(m.source) && !segFetched) return;
    if (!hasSubstance(b.viewer_takeaway))
      errs.push(`${label}: fetched-tier media but no substantive viewer_takeaway — state what the viewer must understand or feel at this beat (the MEANING the search must serve), not just the spoken words`);
    if (!Array.isArray(b.must_show) || !b.must_show.some(x => hasSubstance(x, 4)))
      errs.push(`${label}: fetched-tier media but no must_show[] — list the concrete things that MUST be visible for this beat's media to count as correct (e.g. ["older adult","meal or plate of food"])`);
    if (!hasSubstance(b.narrative_function, 4))
      errs.push(`${label}: no narrative_function (e.g. "human_consequence", "evidence", "mechanism", "hook") — every fetched beat declares its editorial job`);
    if (!Array.isArray(b.emotional_tone) || !b.emotional_tone.some(x => hasSubstance(x, 3)))
      errs.push(`${label}: no emotional_tone[] — name the feeling(s) the media must carry (e.g. ["fatigue","frustration","isolation"]); tone is a scored dimension, it needs a target`);
    if (!Array.isArray(b.avoid))
      errs.push(`${label}: no avoid[] — list what must NOT appear (empty array is an explicit "nothing to avoid" decision; absence is an unmade decision)`);
    if (!hasSubstance(b.literalness_limit, 4))
      errs.push(`${label}: no literalness_limit (exact_only | adjacent_allowed | metaphor_allowed) — how far from the literal subject may the media drift?`);
    const qf = b.query_families;
    const goodFamilies = qf && typeof qf === "object"
      ? QUERY_FAMILIES.filter(f => Array.isArray(qf[f]) && qf[f].some(q => hasSubstance(q, 8)))
      : [];
    if (goodFamilies.length < 2)
      errs.push(`${label}: query_families needs >=2 of [${QUERY_FAMILIES.join(", ")}] each with >=1 substantive query (${goodFamilies.length} found) — diverse interpretations (situation, reaction, detail, metaphor), NOT minor synonyms of one literal query`);
    if (isVideoMedia(m) || (m.source && !m.file && (m.mediaType || "video") === "video")) {
      if (!hasSubstance(b.required_action))
        errs.push(`${label}: video beat but no required_action — state what must visibly HAPPEN in the clip (e.g. "eating slowly, hesitating, or disengaging from food"); strip review verifies this against the actual footage`);
    }
  }
  // MOTION GRAMMAR (2026-07-13 architecture upgrade, doc §9): Ken-Burns-by-default is retired.
  // Every still-image media pick declares media.motionTreatment from the style profile's
  // motionGrammar.treatments — missing/unknown treatment hard-fails. The complementary gate
  // (push/zoom on a hasCameraMotion:true clip) runs at lock time in checkRelevance below,
  // where the manifest's strip-review record is available.
  const grammar = prof.motionGrammar?.treatments || [];
  function checkMotion(m, label) {
    if (!m || !isStillMedia(m)) return;
    if (!m.motionTreatment)
      errs.push(`${label}: still-image media but no media.motionTreatment — pick one of profile "${doc.styleProfile}"'s motionGrammar treatments [${grammar.join(", ")}]. Ken-Burns-by-default is retired: motion is a decision, not an automatic.`);
    else if (grammar.length && !grammar.includes(m.motionTreatment))
      errs.push(`${label}: media.motionTreatment "${m.motionTreatment}" is not in profile "${doc.styleProfile}"'s motionGrammar treatments [${grammar.join(", ")}]`);
    if (!hasSubstance(m.motionRationale || m.rationale))
      errs.push(`${label}: still-image motion needs a substantive motionRationale (or media rationale explaining the treatment choice).`);
    if (m.motionTreatment === "parallax-2.5d") {
      if (!m.foregroundFile) errs.push(`${label}: parallax-2.5d requires foregroundFile; a flattened image is not a depth separation.`);
      else if (stage === "final" && !fs.existsSync(path.join(ROOT, m.foregroundFile)))
        errs.push(`${label}: parallax-2.5d foregroundFile is missing: ${m.foregroundFile}`);
    }
    if (m.motionTreatment === "collage-build") {
      const entries = Array.isArray(m.collageFiles) ? m.collageFiles : [];
      const files = entries.map(x => x && typeof x === "object" ? x.file : null);
      if (entries.some(x => !x || typeof x !== "object" || !x.source || !x.file || !hasSubstance(x.rationale)))
        errs.push(`${label}: collageFiles entries must be media descriptors {source,file,rationale}; bare paths cannot carry provenance.`);
      if (files.length < 3 || files.length > 5 || files.some(x => !x) || new Set(files).size !== files.length)
        errs.push(`${label}: collage-build requires 3-5 distinct collageFiles media descriptors.`);
      if (m.file && !files.includes(m.file))
        errs.push(`${label}: collageFiles is the complete locked collage set and must include media.file; the generator may not add/drop a file silently.`);
      if (stage === "final") for (const f of files.filter(Boolean)) if (!fs.existsSync(path.join(ROOT, f)))
        errs.push(`${label}: collage-build asset is missing: ${f}`);
    }
    if (m.motionModifiers != null) {
      if (!Array.isArray(m.motionModifiers)) errs.push(`${label}: motionModifiers must be an array.`);
      else for (const mod of m.motionModifiers) if (!IMAGE_MODIFIERS.has(mod))
        errs.push(`${label}: unknown motion modifier "${mod}"; allowed [${[...IMAGE_MODIFIERS].join(", ")}].`);
    }
    if (SHOWCASE_TREATMENTS.has(m.motionTreatment) && m.motionTreatment === "contextual-evidence"
        && !/evidence|source|document|archive|histor|proof|record/i.test(`${m.rationale || ""} ${m.motionRationale || ""}`))
      errs.push(`${label}: contextual-evidence rationale must explain the evidence/document/archive function.`);
  }
  beats.forEach((b, i) => {
    if (!b.id) errs.push(`beat[${i}]: no id`);
    if (!b.cue || b.cue.split(/\s+/).length < 1) errs.push(`beat ${b.id || i}: no spoken cue (timing anchor is MANDATORY)`);
    if (!b.visual_intent) errs.push(`beat ${b.id || i}: no visual_intent`);
    if (!b.media?.source) errs.push(`beat ${b.id || i}: no media.source`);
    // RENDERABILITY IS NOT A LABEL (2026-07-14, EP021 render review).  A query,
    // rationale, or a named editorial job describes a visual; it is not the visual.
    // The old generator converted unresolved `own` queries into handsome full-frame
    // cards labelled WHY IT BELONGS / GUIDANCE / ACTION.  A full-screen card remains
    // valid when it is itself the deliberately authored asset (for example a source
    // capture, chart, mechanism diagram, or branded CTA).  That let a storyboard pass
    // while the finished video displayed production notes instead of the promised
    // media, diagram, chart, source capture, or b-roll.  At lock every beat must
    // therefore point at a concrete, local renderable asset.  Generated diagrams and
    // native data graphics are valid, but must first be exported to assets/ and named
    // here; there is no query-to-card fallback and no exemption by agent or mode.
    //
    // DESIGNED-SCENE EXEMPTION (2026-07-19, user-approved fix — see PIPELINE_STATE.md "S20
    // genuine architecture blocker"). media_census.mjs's designed-takeover tier is FIRST-CLASS
    // coverage (2026-07-19 CLAUDE.md media-sourcing default) for a beat with no genuine sourced
    // evidence: a NATIVE HyperFrames motion-graphics/logo-takeover scene rendered at composition-
    // generation time (build/gen.mjs), not a pre-fetched or pre-rendered asset — it has no
    // media.file by design (selectedMediaType:"designed" always pairs with selectedFile:null in
    // build/storyboard/media_census.json). Every OTHER check in this function already tolerates a
    // fileless media object via its own early return (checkFileProvenance/checkRelevance/
    // checkMotion/scene-repeat identity all guard on `if (!media?.file) return`/`isStillMedia`),
    // so this was the one place that needed an explicit exemption. A designed-scene beat still
    // must declare media.sourceType:"designed-scene" and a substantive media.designRationale — the
    // requirement moves from "renderable file" to "real, accountable reason", it does not vanish.
    // Pre-rendering a static "card" image to dodge this check is NOT the fix — that is exactly the
    // banned materializer pattern (checkFileProvenance's assets/storyboard/ ban above,
    // PRODUCTION_MASTER §14c) this exemption must not be confused with.
    if (stage === "final" && b.media?.sourceType === "designed-scene") {
      if (!hasSubstance(b.media?.designRationale, 30))
        errs.push(`beat ${b.id || i}: designed-scene requires a substantive media.designRationale (>=30 chars) explaining what native motion-graphics/logo-takeover scene renders here and why no sourced or generated asset was used for this beat.`);
    } else if (stage === "final" && !b.media?.file) {
      errs.push(`beat ${b.id || i}: media.file is mandatory at lock — media.query/rationale describes a visual but is not a renderable asset. Source or generate the actual image, diagram, chart, document capture, logo, or footage first; generic explanatory cards are forbidden.`);
    }
    checkSemantics(b, `beat ${b.id || i}`);
    checkMotion(b.media, `beat ${b.id || i}`);
    for (const [xi, x] of (b.media?.extraFiles || []).entries()) checkMotion(x, `beat ${b.id || i} extraFiles[${xi}]`);
    for (const [si, seg] of (b.segments || []).entries()) checkMotion(seg.media, `beat ${b.id || i} segment[${si}]`);
    for (const [si, seg] of (b.segments || []).entries())
      for (const [xi, x] of (seg.media?.extraFiles || []).entries()) checkMotion(x, `beat ${b.id || i} segment[${si}] extraFiles[${xi}]`);
    if (!hasSubstance(b.media?.rationale)) errs.push(`beat ${b.id || i}: media.rationale is missing or too thin ("${b.media?.rationale || ""}") — every pick must be justified with a real reason, not a placeholder`);
    // MULTI-INTERVAL SOURCE REUSE checks (see header comment)
    const m = b.media || {};
    if (m.clipIn != null || m.clipOut != null || m.reuseRationale) {
      if (!m.file) errs.push(`beat ${b.id || i}: clipIn/clipOut/reuseRationale set but no media.file to slice from`);
      if (typeof m.clipIn !== "number") errs.push(`beat ${b.id || i}: media.clipIn must be a number (seconds)`);
      if (typeof m.clipOut !== "number") errs.push(`beat ${b.id || i}: media.clipOut must be a number (seconds)`);
      if (typeof m.clipIn === "number" && typeof m.clipOut === "number" && m.clipOut <= m.clipIn)
        errs.push(`beat ${b.id || i}: media.clipOut (${m.clipOut}) must be > media.clipIn (${m.clipIn})`);
      if (!hasSubstance(m.reuseRationale)) errs.push(`beat ${b.id || i}: clipIn/clipOut set but media.reuseRationale is missing or too thin ("${m.reuseRationale || ""}") — explain why reusing this source at this interval makes sense here, not a default`);
      if (typeof m.sourceDuration === "number") {
        if (typeof m.clipIn === "number" && (m.clipIn < 0 || m.clipIn > m.sourceDuration))
          errs.push(`beat ${b.id || i}: media.clipIn (${m.clipIn}) outside [0, sourceDuration=${m.sourceDuration}]`);
        if (typeof m.clipOut === "number" && (m.clipOut < 0 || m.clipOut > m.sourceDuration))
          errs.push(`beat ${b.id || i}: media.clipOut (${m.clipOut}) outside [0, sourceDuration=${m.sourceDuration}]`);
      }
    }
    // NO-SILENT-LOOP RULE (2026-07-13, user-directed, EP021 real-world confirmed defect — see
    // "chicken-boiling clip visibly loops" in the item-boundary bleed header). A beat/segment
    // declaring a spoken hold (holdSec, or endWord-derived duration for segments) longer than its
    // own source's KNOWN duration, with no clipIn/clipOut pointing elsewhere and no second stitched
    // source, must not pass through to render as a default loop. There is no exception field.
    function checkNoSilentLoop(media, holdSec, label) {
      if (!media || typeof holdSec !== "number" || typeof media.sourceDuration !== "number") return;
      const hasClipBounds = typeof media.clipIn === "number" && typeof media.clipOut === "number";
      const available=hasClipBounds?media.clipOut-media.clipIn:media.sourceDuration;
      if (holdSec > available + 0.25)
        errs.push(`${label}: declared hold ${holdSec}s exceeds the usable source interval ${available}s — loops are prohibited with no exception. Add distinct media/cuts or shorten the hold.`);
    }
    checkNoSilentLoop(b.media, b.holdSec, `beat ${b.id || i}`);
    // PACING-AWARE SEGMENTATION (2026-07-13, user-directed clarification): segmentation is a
    // DELIBERATE PACING DECISION, not a mandatory minimum granularity. "it is not a must that it
    // changes at every beat or word level but it must determine that — would a sequence look
    // better with more visual beats (which it would during a hook) or should I use one b-roll/
    // image/stock and its sufficient to cover the section" (user's exact words). A beat is always
    // allowed ZERO segments (one visual covers its whole span) OR multiple — there is NO minimum
    // segment count anywhere in this file, and none is added here. The only new check: if a beat
    // has no segments AND its own holdSec exceeds the style profile's existing pacing floor
    // (`prof.pacing.brollSegmentMax` — the per-profile "how long can one static visual run before
    // it should have cut" figure already defined per niche in build/style_profiles/*.json, reused
    // here rather than inventing a new number), the beat must record `media.pacingRationale`
    // explaining why ONE visual sufficiently covers that much time (e.g. "explanatory beat, not a
    // hook — profile's pacing target doesn't call for a cut here"). This is a floor on the
    // JUSTIFICATION for a long unsegmented hold, not a floor on segment count — a calm section
    // holding one visual with a real pacingRationale passes cleanly, no segmentation forced.
    if ((b.segments == null || b.segments.length === 0) && typeof b.holdSec === "number") {
      const segMax = prof.pacing?.brollSegmentMax;
      if (typeof segMax === "number" && b.holdSec > segMax && !hasSubstance(b.media?.pacingRationale)) {
        errs.push(`beat ${b.id || i}: no segments and holdSec ${b.holdSec}s exceeds profile "${doc.styleProfile}"'s pacing.brollSegmentMax (${segMax}s) with no media.pacingRationale — explain why one static visual sufficiently covers this much runtime (e.g. "explanatory beat, not a hook"), or split into beat.segments if the pacing genuinely wants more visual beats here. Not a minimum-segmentation rule: a calm section holding one visual is fine WITH a real rationale.`);
      }
    }
    // SUB-BEAT SEGMENTS (2026-07-13, user-directed) — a beat whose narration spans multiple
    // concrete visual concepts (e.g. "white rice... lentils... canned vegetables... [emotional
    // beat]") should cut its own spoken duration into several word-anchored segments, each with
    // its own media pick, instead of one static b-roll for the whole beat. Validated with the
    // SAME rigor as top-level beat.media (substantive rationale, no-silent-loop, scene-repeat via
    // repeatJustification), plus segment-specific ordering and thematic-fallback honesty checks.
    if (b.segments != null) {
      if (!Array.isArray(b.segments) || !b.segments.length) errs.push(`beat ${b.id || i}: segments must be a non-empty array when present`);
      else {
        let prevEndWord = -1;
        b.segments.forEach((seg, si) => {
          const sl = `beat ${b.id || i} segment[${si}]`;
          if (!seg.cue) errs.push(`${sl}: no cue (word-anchored timing is mandatory, same as top-level beats — segments must transition ON WORDS, not arbitrary time splits)`);
          if (typeof seg.startWord !== "number" || typeof seg.endWord !== "number") errs.push(`${sl}: startWord/endWord must be numbers (word indices into the beat's cue) — segments are cue-anchored, not time-split`);
          else {
            if (seg.endWord <= seg.startWord) errs.push(`${sl}: endWord (${seg.endWord}) must be > startWord (${seg.startWord})`);
            if (seg.startWord < prevEndWord) errs.push(`${sl}: startWord (${seg.startWord}) overlaps previous segment's endWord (${prevEndWord}) — segments must be non-overlapping and monotonic within the beat`);
            prevEndWord = seg.endWord;
          }
          if (!seg.media?.source) errs.push(`${sl}: no media.source`);
          if (stage === "final" && !seg.media?.file)
            errs.push(`${sl}: media.file is mandatory at lock — a cue/query cannot be emitted as a generic explanation card. Attach the exact renderable asset (image, SVG/chart export, document capture, cutout, or reviewed video).`);
          if (seg.thematicFallback) {
            // THEMATIC FALLBACK HONESTY (2026-07-13, user-directed): this is an agent-judgment
            // call at authoring time (recognizing "that food becomes almost impossible to force
            // down" is about hardship/family-eating-dinner, not a literal food item) — the CODE
            // side only validates that the decision was actually recorded with real substance,
            // it cannot itself judge whether "family eating dinner" is the RIGHT theme. Do not
            // fake an automatic theme-classifier here.
            if (!hasSubstance(seg.thematicReason)) errs.push(`${sl}: thematicFallback:true but thematicReason is missing or too thin ("${seg.thematicReason || ""}") — explain what THEME this phrase is about and why the chosen broader visual fits, not a placeholder`);
          } else if (!hasSubstance(seg.media?.rationale)) {
            errs.push(`${sl}: media.rationale is missing or too thin ("${seg.media?.rationale || ""}") — every segment pick must be justified, same bar as top-level beat.media`);
          }
          checkNoSilentLoop(seg.media, typeof seg.holdSec === "number" ? seg.holdSec : undefined, sl);
          const sm = seg.media || {};
          if (sm.clipIn != null || sm.clipOut != null || sm.reuseRationale) {
            if (!sm.file) errs.push(`${sl}: clipIn/clipOut/reuseRationale set but no media.file to slice from`);
            if (typeof sm.clipOut === "number" && typeof sm.clipIn === "number" && sm.clipOut <= sm.clipIn) errs.push(`${sl}: media.clipOut (${sm.clipOut}) must be > media.clipIn (${sm.clipIn})`);
            if (!hasSubstance(sm.reuseRationale)) errs.push(`${sl}: clipIn/clipOut set but media.reuseRationale is missing or too thin ("${sm.reuseRationale || ""}")`);
          }
        });
      }
    }
  });
  // OVERLAP CHECK across beats sharing the same media.file (hard FAIL — identical interval reuse
  // is accidental duplication, not intentional multi-interval reuse). Non-overlapping is fine.
  {
    const byFile = new Map();
    beats.forEach((b, i) => {
      const m = b.media || {};
      if (!m.file || typeof m.clipIn !== "number" || typeof m.clipOut !== "number") return;
      if (!byFile.has(m.file)) byFile.set(m.file, []);
      byFile.get(m.file).push({ id: b.id || i, in: m.clipIn, out: m.clipOut });
    });
    for (const [file, ranges] of byFile) {
      for (let a = 0; a < ranges.length; a++) for (let bIdx = a + 1; bIdx < ranges.length; bIdx++) {
        const r1 = ranges[a], r2 = ranges[bIdx];
        if (r1.in < r2.out && r2.in < r1.out)
          errs.push(`media.file "${file}": beat ${r1.id} [${r1.in},${r1.out}] overlaps beat ${r2.id} [${r2.in},${r2.out}] — identical-interval reuse is accidental duplication, not allowed. Use non-overlapping intervals of the same source.`);
      }
    }
  }
  // SCENE REPEAT CHECK (2026-07-13, user-directed — see header comment for the full distinction
  // from MULTI-INTERVAL SOURCE REUSE above). Identity = media.file when a file is fetched; at
  // draft stage before fetch, media.source+media.query(+candidateFile if a candidate is already
  // picked) stands in for it. Beats with clipIn/clipOut are differentiated reuse, not a repeat,
  // and are excluded here (they're governed by the OVERLAP CHECK above instead).
  {
    const identityOf = (b) => {
      const m = b.media || {};
      if (m.clipIn != null || m.clipOut != null) return null; // differentiated reuse, not a literal repeat
      if (m.file) return `file:${m.file}`;
      if (m.query) return `q:${m.source || "?"}::${m.query}${m.candidateFile ? "::" + m.candidateFile : ""}`;
      return null;
    };
    const byIdentity = new Map();
    beats.forEach((b, i) => {
      const id = identityOf(b);
      if (id) { if (!byIdentity.has(id)) byIdentity.set(id, []); byIdentity.get(id).push({ bid: b.id || i, beatIndex:i, m: b.media }); }
      // segments count into the same identity map — a segment reusing an exact clip already
      // used elsewhere (another beat OR another segment) needs the same repeatJustification rigor.
      for (const [si, seg] of (b.segments || []).entries()) {
        const sid = identityOf({ media: seg.media });
        if (!sid) continue;
        if (!byIdentity.has(sid)) byIdentity.set(sid, []);
        byIdentity.get(sid).push({ bid: `${b.id || i} segment[${si}]`, beatIndex:i, m: seg.media });
      }
    });
    const VALID_REPEAT_REASONS = new Set(["hook", "story-callback", "illustrative-anchor"]);
    for (const [identity, uses] of byIdentity) {
      if (uses.length < 2) continue;
      if(uses.length>2)errs.push(`same exact shot (${identity}) is used ${uses.length} times — callback reuse is capped at two total appearances`);
      if(uses.length===2&&Math.abs(uses[1].beatIndex-uses[0].beatIndex)<5)errs.push(`same exact shot (${identity}) repeats too soon (${Math.abs(uses[1].beatIndex-uses[0].beatIndex)} beat positions apart) — callbacks require meaningful narrative separation`);
      for (const { bid, m } of uses) {
        const rj = m?.repeatJustification;
        if (!rj || !VALID_REPEAT_REASONS.has(rj.reason) || !hasSubstance(rj.detail))
          errs.push(`beat ${bid}: same exact shot (${identity}) is shown in ${uses.length} places with no clipIn/clipOut differentiation — this is the SCENE REPEAT rule (identical footage shown twice), distinct from multi-interval source reuse. Requires media.repeatJustification {reason: "hook"|"story-callback"|"illustrative-anchor", detail: "<real reason>"} — this should be the LAST resort, not a default, and an empty/missing one is a hard fail.`);
      }
    }
  }
  // BROLL VISUAL RELEVANCE — SECOND ENFORCEMENT POINT (2026-07-13, user-directed). Mirrors the
  // multi-layer-defense pattern already used for storyboard-lock enforcement elsewhere in the
  // suite (guard_snap.mjs / pipeline.contract.mjs / audit_all.mjs each independently re-check the
  // lock so no single alternate path bypasses it — see PRODUCTION_MASTER §0c.7). Visual-relevance
  // confirmation (relevance.score>=5 + substantive relevance.reason) was previously checked ONLY
  // in audit_all.mjs's B-ROLL RELEVANCE GATE, which runs AFTER storyboard lock and AFTER the real
  // fetch — a storyboard could LOCK before its media was ever visually confirmed. This closes that
  // gap: at the "final"/"lock" stage ONLY (draft stage can't require this — fetches may not have
  // happened yet), every beat/segment whose media.source is a fetched tier (pexels/pixabay/stock/
  // openmedia/archive — NOT own/ai-gen/logos/nasa, which have their own provenance) is cross-
  // checked against the relevant manifest for a relevance record matching its media.file. Reuses
  // the EXACT SAME beat+segments flattening pattern as the SCENE REPEAT CHECK above
  // (`beats.forEach` + `(b.segments || []).entries()`), not a second slightly-different flattener.
  if (stage === "final") {
    const FETCHED_TIER_MANIFEST = {
      pexels: ["assets", "history", "history_manifest.json"],
      pixabay: ["assets", "history", "history_manifest.json"],
      unsplash: ["assets", "history", "history_manifest.json"],
      wikimedia: ["assets", "history", "history_manifest.json"],
      loc: ["assets", "history", "history_manifest.json"],
      europeana: ["assets", "history", "history_manifest.json"],
      smithsonian: ["assets", "history", "history_manifest.json"],
      "internet-archive": ["assets", "history", "history_manifest.json"],
      dpla: ["assets", "history", "history_manifest.json"],
      openverse: ["assets", "history", "history_manifest.json"],
      nasa: ["assets", "history", "history_manifest.json"],
      "logo-dev": ["assets", "history", "history_manifest.json"],
      brandfetch: ["assets", "history", "history_manifest.json"],
      klipy: ["assets", "history", "history_manifest.json"],
      freesound: ["assets", "history", "history_manifest.json"],
      history: ["assets", "history", "history_manifest.json"],
      "historical-api": ["assets", "history", "history_manifest.json"],
      "open-media-api": ["assets", "history", "history_manifest.json"],
      "stock-api": ["assets", "history", "history_manifest.json"],
      "logo-api": ["assets", "history", "history_manifest.json"],
    };
    const manifestCache = new Map();
    const loadManifest = (rel) => {
      const key = rel.join("/");
      if (manifestCache.has(key)) return manifestCache.get(key);
      const p = path.join(ROOT, ...rel);
      let data = [];
      if (fs.existsSync(p)) { try { data = JSON.parse(fs.readFileSync(p, "utf8")); } catch { data = []; } }
      manifestCache.set(key, data);
      return data;
    };
    const checkRelevance = (media, label) => {
      if (!media || !media.source || !media.file) return;
      const rel = FETCHED_TIER_MANIFEST[media.source];
      if (!rel) return; // own/ai-gen/logos/nasa/etc. carry their own provenance, not this gate
      const manifestDoc = loadManifest(rel);
      const manifest = Array.isArray(manifestDoc) ? manifestDoc : manifestDoc?.assets;
      const entry = Array.isArray(manifest)
        ? manifest.find(m => m.file && path.basename(media.file) === path.basename(m.file))
        : null;
      if (!entry) {
        errs.push(`${label}: media.source "${media.source}" file "${media.file}" has no matching entry in ${rel.join("/")} — a fetched-tier beat cannot LOCK without a real manifest record of the fetch (PRODUCTION_MASTER §0c.5/§0c.7 B-ROLL RELEVANCE GATE). Run the real fetch tool (--candidates / --apply-selections) first.`);
        return;
      }
      // MULTIDIMENSIONAL SCORECARD (2026-07-13 architecture upgrade, doc §6 — supersedes the
      // single relevance.score>=5). NO GRANDFATHERING: an old-format {score, reason} record no
      // longer passes lock — productions are restarting, every referenced fetched asset must be
      // (re-)reviewed through the scorecard flow. Floors mirror fetch_stock.mjs exactly.
      const sc = entry.relevance?.scorecard;
      if (!sc) {
        errs.push(`${label}: media.file "${media.file}" (${rel.join("/")}) has no multidimensional scorecard record — old single-score relevance records no longer pass (2026-07-13 architecture upgrade, no grandfathering). Re-review via --candidates → [--strips for video] → --apply-selections with {semantic, action, tone, audienceFit, editability, quality} scores.`);
        return;
      }
      const isVid = /\.(mp4|mov|webm)$/i.test(media.file) || entry.type === "video";
      const floors = [["semantic", 8], ...(isVid ? [["action", 8]] : []), ["audienceFit", 7], ["editability", 7], ["quality", 7]];
      for (const [dim, floor] of floors)
        if (!(sc[dim] >= floor)) errs.push(`${label}: media.file "${media.file}" scorecard.${dim}=${sc[dim] ?? "(missing)"} is below the hard floor ${floor}/10 — this pick cannot lock`);
      const dimensions = isVid ? ["semantic","action","tone","audienceFit","editability","quality"] : ["semantic","tone","audienceFit","editability","quality"];
      const weights = {semantic:.30,action:.20,tone:.10,audienceFit:.10,editability:.15,quality:.15};
      const activeWeight = dimensions.reduce((sum, dimension) => sum + weights[dimension], 0);
      const total = dimensions.reduce((sum, dimension) => sum + Number(sc[dimension] || 0) * weights[dimension] * 10, 0) / activeWeight;
      if (!(total >= 75)) errs.push(`${label}: media.file "${media.file}" weighted scorecard total ${total.toFixed(1)} < 75/100`);
      if (!hasSubstance(entry.relevance.reason))
        errs.push(`${label}: media.file "${media.file}" scorecard has no substantive reason — a score grid with no real justification is not a review (PRESENCE-IS-NOT-CORRECTNESS §0a).`);
      // STRIP-VERIFIED ACTION (doc §5 stage 5, laptop-adapted): video picks must carry the
      // strip-review record — what is ACTUALLY visible and when, not what the thumbnail implied.
      if (isVid) {
        if (!entry.stripReviewed || !hasSubstance(entry.verifiedContent))
          errs.push(`${label}: media.file "${media.file}" is video but has no stripReviewed/verifiedContent record — thumbnail-only review is retired for video.`);
        if (!(typeof entry.actionVisibleFrom === "number" && typeof entry.actionVisibleUntil === "number" && entry.actionVisibleUntil > entry.actionVisibleFrom))
          errs.push(`${label}: media.file "${media.file}" has no valid actionVisibleFrom/actionVisibleUntil window — the selection must name when the required action is on screen`);
        // MOTION GRAMMAR cross-gate (doc §9): never stack a push/zoom on footage that already moves.
        if (entry.hasCameraMotion === true && /push|zoom|punch/i.test(media.motionTreatment || ""))
          errs.push(`${label}: media.file "${media.file}" was strip-reviewed as hasCameraMotion:true but motionTreatment "${media.motionTreatment}" adds push/zoom — video already containing camera movement gets NO additional zoom (motionGrammar hard rule)`);
      }
    };
    beats.forEach((b, i) => {
      checkRelevance(b.media, `beat ${b.id || i}`);
      for (const [si, seg] of (b.segments || []).entries()) checkRelevance(seg.media, `beat ${b.id || i} segment[${si}]`);
    });
    // ASSET PROVENANCE AT LOCK (2026-07-14 Codex-incident remediation — kills the materializer
    // class structurally). Every media.file (and extraFiles[]) must trace to exactly one of:
    //   (a) a fetch-manifest entry (stock/openmedia/archive/logos) — cross-checked to exist;
    //   (b) assets/cutouts/ | assets/illus/ (rgba-verified persistent library);
    //   (c) build/approved_designed_assets.json — a USER-ONLY allowlist ({approvedBy:"user"});
    //       the file is in the gate-integrity manifest, so an agent appending to it trips the
    //       integrity gate;
    //   (d) ai-gen tier with the §7b prompts-file trail (user-stop image generation).
    // Anything else — most importantly anything under assets/storyboard/, or a same-session
    // fabricated file in an arbitrary directory — refuses the lock. An agent can no longer
    // invent its own "assets" and lock them in the same session.
    {
      const allowPath = path.join(ROOT, "build", "approved_designed_assets.json");
      let allow = [];
      if (fs.existsSync(allowPath)) {
        try { allow = (JSON.parse(fs.readFileSync(allowPath, "utf8")).assets || []).filter(a => a && a.approvedBy === "user" && a.file); }
        catch { errs.push("build/approved_designed_assets.json is unreadable — fix or remove it"); }
      }
      const manifestHas = (rel, file) => {
        const p = path.join(ROOT, ...rel);
        if (!fs.existsSync(p)) return false;
        try {
          const man = JSON.parse(fs.readFileSync(p, "utf8"));
          const base = path.basename(file);
          const rows = Array.isArray(man) ? man : man?.assets;
          return Array.isArray(rows) && rows.some(m => path.basename(String(m.file || m.name || "")) === base);
        } catch { return false; }
      };
      const aiManifestPath = path.join(ROOT, "assets", "illus", "ai_manifest.json");
      let aiManifest = [];
      if (fs.existsSync(aiManifestPath)) {
        try { aiManifest = JSON.parse(fs.readFileSync(aiManifestPath, "utf8")).assets || []; }
        catch { errs.push("assets/illus/ai_manifest.json is unreadable"); }
      }
      const checkAiFullFrame = (f, label) => {
        const entry = aiManifest.find(a => path.basename(String(a.file || "")) === path.basename(f));
        if (!entry) {
          errs.push(`${label}: AI full-frame "${f}" has no assets/illus/ai_manifest.json entry with prompt, verifiedContent, scorecard, dimensions, and hash.`);
          return;
        }
        if (entry.status !== "approved") errs.push(`${label}: AI full-frame "${f}" is ${entry.status || "unapproved"} in ai_manifest.json — unresolved candidates cannot lock.`);
        if (String(entry.prompt || "").trim().length < 80) errs.push(`${label}: AI full-frame "${f}" needs the exact substantive generation prompt in its manifest.`);
        if (!hasSubstance(entry.verifiedContent)) errs.push(`${label}: AI full-frame "${f}" needs substantive verifiedContent describing what is actually visible.`);
        const sc = entry.relevance?.scorecard;
        if (!sc || typeof sc !== "object") errs.push(`${label}: AI full-frame "${f}" has no multidimensional scorecard.`);
        else {
          for (const [dim, floor] of [["semantic",8],["audienceFit",7],["editability",7],["quality",7]])
            if (!(sc[dim] >= floor)) errs.push(`${label}: AI full-frame "${f}" scorecard.${dim}=${sc[dim] ?? "missing"} below ${floor}/10.`);
          const total = (["semantic","tone","audienceFit","editability","quality"].reduce((sum, dim) => sum + Number(sc[dim] || 0) * ({semantic:.30,tone:.10,audienceFit:.10,editability:.15,quality:.15}[dim]) * 10, 0) / .8);
          if (!(total >= 75)) errs.push(`${label}: AI full-frame "${f}" weighted scorecard total ${total.toFixed(1)} < 75/100.`);
        }
        if (!/^gpt-image-2/i.test(String(entry.engine || entry.model || "")) || String(entry.quality || "").toLowerCase() !== "high") errs.push(`${label}: AI full-frame "${f}" must use GPT Image 2 at high quality.`);
        const w=Number(entry.width||0),h=Number(entry.height||0),landscape=w>=h;if((landscape&&(w<1600||h<900))||(!landscape&&(w<900||h<1600)))errs.push(`${label}: AI full-frame "${f}" manifest dimensions ${w||"?"}x${h||"?"} below the clear production visibility floor.`);
        const actualHash = crypto.createHash("sha256").update(fs.readFileSync(path.join(ROOT, f))).digest("hex");
        if (!entry.fileSha256 || entry.fileSha256 !== actualHash) errs.push(`${label}: AI full-frame "${f}" fileSha256 does not match ai_manifest.json — regenerate/review and update the evidence.`);
      };
      const checkFileProvenance = (media, label) => {
        if (!media?.file) return;
        const f = String(media.file).replace(/\\/g, "/");
        const base = path.basename(f);
        if (/^assets\/storyboard\//i.test(f)) {
          errs.push(`${label}: media.file "${f}" is under BANNED directory assets/storyboard/ — same-session fabricated storyboard plates are a prohibited asset class (materializer incident 2026-07-14). No allowlist, no waiver.`);
          return;
        }
        if (!fs.existsSync(path.join(ROOT, f))) { errs.push(`${label}: media.file "${f}" does not exist on disk`); return; }
        if (/^assets\/history\//i.test(f)) {
          const rel = ["assets", "history", "history_manifest.json"];
          if (!manifestHas(rel, f)) errs.push(`${label}: media.file "${f}" has no entry in ${rel.join("/")} — a fetched asset without a manifest record cannot lock (provenance category (a))`);
          return;
        }
        if (/^assets\/library\//i.test(f)) {
          if (!manifestHas(["assets", "library", "library_manifest.json"], f)) errs.push(`${label}: media.file "${f}" has no independently reviewed owned-library manifest entry`);
          return;
        }
        if (media.source === "ai-gen" || /^assets\/(ai|nano|illus)\//i.test(f)) {
          if (/^assets\/illus\//i.test(f)) checkAiFullFrame(f, label);
          return;
        }
        if (/^assets\/cutouts\//i.test(f)) return; // category (b): verified persistent library
        // category (c): user-maintained allowlist — the ONLY home for bespoke designed assets
        if (!allow.some(a => path.basename(String(a.file)) === base)) {
          errs.push(`${label}: media.file "${f}" traces to NO provenance category — not a fetch manifest, not cutouts/illus, not ai-gen, and not in build/approved_designed_assets.json (user-only allowlist, {assets:[{file, approvedBy:"user", reason}]}). A designed asset must be approved by the USER before it can lock; agents cannot self-approve (that file is integrity-pinned).`);
        }
      };
      beats.forEach((b, i) => {
        const label = `beat ${b.id || i}`;
        checkFileProvenance(b.media, label);
        for (const [ci, x] of (b.media?.collageFiles || []).entries()) checkFileProvenance(x, `${label} collageFiles[${ci}]`);
        for (const x of (b.media?.extraFiles || [])) checkFileProvenance(x, `${label} extraFiles`);
        for (const [si, seg] of (b.segments || []).entries()) {
          checkFileProvenance(seg.media, `${label} segment[${si}]`);
          for (const [ci, x] of (seg.media?.collageFiles || []).entries()) checkFileProvenance(x, `${label} segment[${si}] collageFiles[${ci}]`);
          for (const x of (seg.media?.extraFiles || [])) checkFileProvenance(x, `${label} segment[${si}] extraFiles`);
        }
      });
    }
  }
  // profile compliance spot checks
  const tko = beats.filter(b => b.type === "takeover");
  const holdMax = prof.pacing?.takeoverHoldMax ?? 8;
  for (const b of tko) if (b.holdSec && b.holdSec > holdMax) errs.push(`beat ${b.id}: takeover hold ${b.holdSec}s > profile max ${holdMax}s`);
  if (errs.length) { for (const e of errs) console.error("  ✘ " + e); die(`${stage}: ${errs.length} violations`); }
  console.log(`✓ ${stage}: ${beats.length} beats structurally valid against profile "${doc.styleProfile}"`);
  return { prof, beats };
}

if (["validate","lock","verify"].includes(cmd)) {
  const final=load("final.json"),finalFile=path.join(SB,"final.json"),lockFile=path.join(ROOT,"build","storyboard_lock.json"),cycleFile=path.join(ROOT,"build","storyboard_cycle_lock.json"),policyFile=path.join(ROOT,"build","config","storyboard_intelligence.json"),censusFile=path.join(SB,"media_census.json"),fullSha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  validateBeats(final,"final");
  if(cmd==="validate"){console.log(`✓ storyboard policy validation passed for ${final.episode}`);process.exit(0);}
  verifyCycleLock();
  if(cmd==="lock"){
    const {spawnSync}=await import("node:child_process"),sequence=spawnSync(process.execPath,[path.join(ROOT,"build","tools","audit_sequence.mjs"),finalFile],{stdio:"inherit",cwd:ROOT,env:process.env});if(sequence.status!==0)die("lock refused: sequence audit failed");
    // TIMING-DRIFT INCIDENT REMEDIATION (2026-07-19): catch a storyboard whose beat timing has
    // drifted from the real narration transcript at LOCK time (S21), not only later at gen.mjs
    // render time (guard_snap.mjs runs the same check again as the final backstop). See
    // verify_transcript_sync.mjs for the full incident and what this independently re-verifies.
    if(fs.existsSync(path.join(ROOT,"build","data.mjs"))){
      const sync=spawnSync(process.execPath,[path.join(ROOT,"build","tools","verify_transcript_sync.mjs")],{stdio:"inherit",cwd:ROOT,env:process.env});if(sync.status!==0)die("lock refused: independent transcript-timing verification failed");
    }
    const doc={schemaVersion:2,episode:final.episode,styleProfile:final.styleProfile,finalFile:path.relative(ROOT,finalFile),finalSha256:fullSha(finalFile),cycleFile:path.relative(ROOT,cycleFile),cycleSha256:fullSha(cycleFile),censusFile:path.relative(ROOT,censusFile),censusSha256:fullSha(censusFile),policyFile:path.relative(ROOT,policyFile),policySha256:fullSha(policyFile),beats:final.beats.length,lockedAt:new Date().toISOString()};
    const temp=`${lockFile}.${process.pid}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(doc,null,2)}\n`,{flag:"wx"});fs.rmSync(lockFile,{force:true});fs.renameSync(temp,lockFile);console.log(`✓ LOCKED ${final.episode}: cycle, census, policy, and final storyboard are hash-bound`);process.exit(0);
  }
  if(!fs.existsSync(lockFile))die("no storyboard_lock.json — run the reviewed cycle lock, then storyboard lock");let lock;try{lock=JSON.parse(fs.readFileSync(lockFile,"utf8"));}catch{die("storyboard_lock.json unreadable");}
  if(lock.schemaVersion!==2||lock.episode!==final.episode||lock.finalSha256!==fullSha(finalFile)||lock.cycleSha256!==fullSha(cycleFile)||lock.censusSha256!==fullSha(censusFile)||lock.policySha256!==fullSha(policyFile))die("storyboard lock is stale or not bound to the current cycle/census/policy/final files");const expected=(process.env.EPISODE_ID||"").toUpperCase();if(expected&&expected!==lock.episode.toUpperCase())die(`storyboard lock is for ${lock.episode}, not ${expected}`);console.log(`✓ storyboard lock intact (${lock.episode}, ${lock.beats} beats)`);process.exit(0);
}
if (cmd === "review") {
  die("single-review storyboard flow is retired; use npm run storyboard:cycle for at least three immutable revisions and independent reviews");
  /* unreachable legacy documentation path */
  const draft = load("draft.json");
  validateBeats(draft, "draft");
  console.log(`NEXT: critic pass — write review.json with per-beat verdicts and rejected_because entries
(clash scan, cue coverage vs script, source-tier fit, profile compliance, improvement notes),
then produce final.json and run: storyboard.mjs lock`);
} else if (cmd === "lock") {
  verifyCycleLock();
  const review = load("review.json");
  if (!Array.isArray(review.rejections) && !Array.isArray(review.notes)) die("review.json must contain rejections[]/notes[] — a review that rejected nothing and noted nothing is not a review");
  // INDEPENDENT CRITIC (2026-07-13 architecture upgrade, doc §7): the same agent proposing and
  // approving its own picks is confirmation bias — the critic pass MUST be run as a SEPARATE
  // subagent (Task tool) given only beat intents + candidates + scorecards, never the director's
  // reasoning or preferred pick (PRODUCTION_MASTER §0d). The artifact side is enforced here:
  // review.json needs a critic block, and a review that challenged NOTHING across an entire
  // episode is auto-suspect — either >=1 real rejection (substantive, naming a beat) or an
  // explicit, substantive noRejectionsJustification. No third option.
  {
    const c = review.critic;
    if (!c || c.model_session !== "independent")
      die(`lock: review.json has no critic:{model_session:"independent", candidatesRejected[], overridesProposed[]} block — the critic pass must run as a separate subagent without access to the director's reasoning (PRODUCTION_MASTER §0d), and the artifact must attest it`);
    if (!Array.isArray(c.candidatesRejected) || !Array.isArray(c.overridesProposed))
      die("lock: review.critic must carry candidatesRejected[] and overridesProposed[] arrays (empty allowed only with noRejectionsJustification)");
    const realRejections = c.candidatesRejected.filter(r => r && (r.beat || r.beatId) && hasSubstance(r.reason));
    if (!realRejections.length && !hasSubstance(review.noRejectionsJustification, 40))
      die("lock: critic rejected/challenged nothing and review.noRejectionsJustification is missing or thin (needs 40+ chars of real reasoning) — a zero-rejection review across a whole episode is auto-suspect; either the critic genuinely examined and passed everything (say WHY at length) or it didn't run");
  }
  const final = load("final.json");
  validateBeats(final, "final");
  // SEQUENCE OPTIMIZATION GATE (2026-07-13 architecture upgrade, doc §8): per-beat quality does
  // not guarantee sequence quality — run the deterministic whole-timeline auditor; hard
  // violations (identical-file adjacency without justification, 4+ consecutive stills) refuse
  // the lock. Soft heuristics WARN there (promotion to hard per the warning-to-hard-gate doctrine
  // after the first confirmed real-world defect — see audit_sequence.mjs header).
  {
    const { spawnSync } = await import("node:child_process");
    const r = spawnSync(process.execPath, [path.join(ROOT, "build", "tools", "audit_sequence.mjs"), path.join(SB, "final.json")], { stdio: "inherit", cwd: ROOT });
    if (r.status !== 0) die("lock refused: audit_sequence.mjs reported hard sequence violations — fix the timeline (vary sources/media types) and re-run lock");
  }
  const hash = crypto.createHash("sha256").update(fs.readFileSync(path.join(SB, "final.json"))).digest("hex").slice(0, 16);
  // RE-LOCK INVALIDATION (2026-07-14 Codex-incident remediation): the incident agent mutated
  // final.json (binding fabricated assets) and simply re-locked — the review that "approved"
  // the plan predated the mutation. A re-lock where review.json is UNCHANGED but final.json
  // CHANGED is a mutate-and-relock without re-review: refuse unless review.json demonstrably
  // postdates the final.json change (fresh critic pass over the actual new plan).
  const reviewHash = crypto.createHash("sha256").update(fs.readFileSync(path.join(SB, "review.json"))).digest("hex").slice(0, 16);
  {
    const lockP = path.join(ROOT, "build", "storyboard_lock.json");
    if (fs.existsSync(lockP)) {
      let prev = null; try { prev = JSON.parse(fs.readFileSync(lockP, "utf8")); } catch {}
      if (prev && prev.reviewHash === reviewHash && prev.finalHash !== hash) {
        const reviewM = fs.statSync(path.join(SB, "review.json")).mtimeMs;
        const finalM = fs.statSync(path.join(SB, "final.json")).mtimeMs;
        if (reviewM < finalM)
          die(`lock refused: final.json changed since the previous lock (${prev.finalHash} → ${hash}) but review.json is byte-identical and OLDER than the change — mutate-and-relock without a fresh review is the materializer-incident signature. Run a fresh independent critic pass over the CURRENT final.json (updating review.json) before locking.`);
      }
    }
  }
  fs.writeFileSync(path.join(ROOT, "build", "storyboard_lock.json"), JSON.stringify({ episode: final.episode, styleProfile: final.styleProfile, finalHash: hash, reviewHash, lockedAt: new Date().toISOString(), beats: final.beats.length }, null, 2));
  console.log(`✓ LOCKED ${final.episode} storyboard (${final.beats.length} beats, ${hash}) — now derive data.mjs FROM final.json; any later plan change goes draft→review→final→lock again`);
} else if (cmd === "verify") {
  verifyCycleLock();
  const lockP = path.join(ROOT, "build", "storyboard_lock.json");
  if (!fs.existsSync(lockP)) die("no storyboard_lock.json — run: storyboard.mjs lock");
  const lock = JSON.parse(fs.readFileSync(lockP, "utf8"));
  const hash = crypto.createHash("sha256").update(fs.readFileSync(path.join(SB, "final.json"))).digest("hex").slice(0, 16);
  if (hash !== lock.finalHash) die(`final.json changed after lock (${hash} vs ${lock.finalHash}) — re-run review + lock`);
  // STALE-EPISODE CROSS-CHECK (2026-07-13, user-directed, all projects): a hash match only
  // proves final.json is internally self-consistent with its own lock — it says NOTHING about
  // whether that lock is for the episode currently in flight. If reset_episode.mjs (or a manual
  // reset) ever fails to clear build/storyboard/ + storyboard_lock.json between episodes, a
  // fully intact, hash-valid PRIOR episode's storyboard would pass this check untouched and
  // gen.mjs would silently build the wrong episode's video. The caller (guard_snap.mjs) already
  // knows EPISODE_ID by the time it invokes this — check it via env, don't just trust the hash.
  const expectedEp = (process.env.EPISODE_ID || "").toUpperCase();
  if (expectedEp && lock.episode?.toUpperCase() !== expectedEp)
    die(`storyboard_lock.json is for episode "${lock.episode}" but the current episode is "${expectedEp}" — this is stale data from a PRIOR episode that was never cleared (reset_episode.mjs gap, or a manual mistake). Re-run the full draft->review->final->lock sequence for ${expectedEp}; do not reuse another episode's lock.`);
  console.log(`✓ storyboard lock intact (${lock.episode}, ${lock.beats} beats)`);
} else {
  console.error("usage: storyboard.mjs review|lock|verify");
  process.exit(2);
}
