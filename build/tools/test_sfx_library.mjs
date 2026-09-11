#!/usr/bin/env node
// SFX LIBRARY TEST (2026-08-06). Guards the two defects found on this date, both of which only
// showed up at render time on a clean tree — the worst place to find them.
//
//  1. RESET SURVIVAL. gen.mjs names cues in its own source, but their only approval record lived in
//     an episode-scoped manifest that reset_episode.mjs deletes by design. After any reset — the
//     normal state at the start of every episode — gen.mjs could not render at all.
//  2. PHANTOM CUES. gen.mjs referenced a cue whose file an earlier reset had already deleted, and
//     which was never reviewed. It rendered silent for a while, then hard-failed once the approval
//     gate landed.
//
// Both reduce to one invariant: EVERY cue role the renderer resolves must be bound to an approved
// cue whose file is on disk, using only sources that survive an episode reset.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { qualificationFixtureGlobalPlacements } from "./lib/build1_qualification_fixture_reasoning.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const GEN = path.join(ROOT, "build", "gen.mjs");
const LIB = path.join(ROOT, "production", "OWNED_SFX_LIBRARY.json");
const CONTRAST = path.join(ROOT, "build", "audit_contrast.json");

const failures = [];
const fail = (msg) => failures.push(msg);

if (!fs.existsSync(LIB)) { console.error(`SFX LIBRARY TEST FAIL: ${path.relative(ROOT, LIB)} is missing.`); process.exit(1); }
const lib = JSON.parse(fs.readFileSync(LIB, "utf8"));
const gen = fs.readFileSync(GEN, "utf8");
const contrast = JSON.parse(fs.readFileSync(CONTRAST, "utf8"));

// --- S24 item takeover contrast ---------------------------------------------------------------
// The qualification fixture renders real terra text in item takeovers. Once S27 coverage began
// declaring the true worst-case foreground, S24's structural audit correctly exposed that terra
// is only ~1.26:1 against the conservative takeover backing. The repair must change the rendered
// item-takeover accents too; changing only the declaration would recreate the false-pass candidate.
const relativeLuminance = (hex) => {
  const channels = String(hex).replace(/^#/, "").match(/../g).map((pair) => parseInt(pair, 16) / 255);
  const linear = channels.map((c) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
};
const contrastRatio = (a, b) => {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const itemTakeoverContrast = contrast.types?.itemtko;
assert.equal(itemTakeoverContrast?.fg, "#FFC53D", "itemtko contrast declaration must match its lowest-contrast rendered accent foreground");
assert.equal(itemTakeoverContrast?.bg, "#574741", "itemtko must retain the conservative brightest-backing bound used by S24/S27");
assert.equal(itemTakeoverContrast?.threshold, 4.5, "itemtko must retain the unchanged normal-text contrast floor");
assert(contrastRatio(itemTakeoverContrast.fg, itemTakeoverContrast.bg) >= itemTakeoverContrast.threshold,
  "itemtko's declared real foreground must meet the unchanged 4.5:1 floor against its conservative backing");
assert.match(gen, /\.itemtko \.tko-stat \.num \.suf\{[^}]*color:var\(--butter\);/,
  "itemtko stat suffix must render with the audited butter foreground");
assert.match(gen, /\.itemtko \.tko-store b\{[^}]*color:var\(--butter\);/,
  "itemtko STORE IT accent must render with the audited butter foreground");
assert.doesNotMatch(gen, /\.itemtko[^\n]*var\(--terra\)/,
  "itemtko must not retain an unaudited lower-contrast terra foreground");

// --- S24 comment-question contrast ------------------------------------------------------------
// The exact qualification S24 structural-audit failure is commentq-wash. Its shared poll styles render the
// kick in terra and the foot in brownmid on the cream wash, so merely changing audit data would be
// another false pass. The repair is commentQ-scoped: both non-brown foregrounds must be overridden
// to brown while poll2 and the shared brand tokens remain untouched.
const commentQContrast = contrast.types?.["commentq-wash"];
assert.equal(commentQContrast?.fg, "#0E1626", "commentq-wash contrast declaration must match the repaired rendered commentQ foreground");
assert.equal(commentQContrast?.bg, "#DCD8D1", "commentq-wash must retain the conservative darkest-wash bound used by S24/S27");
assert.equal(commentQContrast?.threshold, 4.5, "commentq-wash must retain the unchanged normal-text contrast floor");
assert(contrastRatio(commentQContrast.fg, commentQContrast.bg) >= commentQContrast.threshold,
  "commentq-wash's declared real foreground must meet the unchanged 4.5:1 floor against its conservative backing");
assert.match(gen, /\.card-host\[data-card-id="commentq"\] \.poll-kick\{[^}]*color:var\(--brown\);/,
  "commentQ kick must override shared terra with the audited brown foreground");
assert.match(gen, /\.card-host\[data-card-id="commentq"\] \.poll-foot\{[^}]*color:var\(--brown\);/,
  "commentQ foot must override shared brownmid with the audited brown foreground");
assert.match(gen, /fullWash\("commentq",\s*s,\s*"commentq-wash"/,
  "commentQ renderer must remain bound to the commentq-wash audit type");
// --- the two-key approval rule, mirroring gen.mjs approvedSfxNames() -------------------------
const reviewed = new Set(lib.review?.reviewedCueNames || []);
const approved = new Set();
for (const c of lib.cues || []) if (c.status === "approved" && reviewed.has(c.name)) approved.add(c.name);
if (!approved.size) fail("no cue is approved — the two-key rule (status 'approved' AND listed in review.reviewedCueNames) matched nothing");

// --- every declared cue's file exists and matches its recorded hash --------------------------
for (const c of lib.cues || []) {
  const abs = path.join(ROOT, String(c.file || "").replaceAll("\\", "/"));
  if (!fs.existsSync(abs)) { fail(`cue "${c.name}" declares ${c.file}, which is not on disk — this is defect (2), a phantom cue`); continue; }
  const bytes = fs.readFileSync(abs);
  if (c.sha256) {
    const actual = crypto.createHash("sha256").update(bytes).digest("hex").slice(0, 32);
    if (actual !== c.sha256) fail(`cue "${c.name}" file hash ${actual} does not match the recorded ${c.sha256} — the reviewed asset has been substituted`);
  }
  if (c.bytes && bytes.length !== c.bytes) fail(`cue "${c.name}" is ${bytes.length} bytes, recorded as ${c.bytes}`);
}

// --- every role gen.mjs resolves is bound, for every profile ---------------------------------
// Static roles are read out of gen.mjs's own source, so adding a cue("newRole") call without
// binding it fails here rather than at render.
const staticRoles = [...gen.matchAll(/\bcue\("([a-z-]+)"\)/g)].map((m) => m[1]);
// Dynamic call sites — cue(someVariable) — cannot be read statically. Their possible values come
// from parameter defaults, which are checked separately below.
const dynamicRoles = [...gen.matchAll(/\bcue\(([A-Za-z_$][\w$]*)\)/g)].map((m) => m[1]);
const defaultRoles = [...gen.matchAll(/\b(?:sfxRole|role)\s*=\s*"([a-z-]+)"/g)].map((m) => m[1]);

const bindings = lib.roleBindings || {};
const profiles = ["_default", ...Object.keys(bindings._perProfile || {}).filter((k) => !k.startsWith("_"))];
const resolveRole = (role, profile) =>
  (profile === "_default" ? undefined : (bindings._perProfile?.[profile] || {})[role]) ?? (bindings._default || {})[role];

// --- chapter-stinger keep-out authoring ------------------------------------------------------
// Build-1 qualification used to place every required global editorial scene at start=0.  That
// fixture defect is now forbidden.  The qualification author must schedule the required globals
// by their real hook/recap/outro semantic phases while leaving renderer track ownership here in
// gen.mjs; it may not pretend a contiguous storyboard has globally-free media gaps.  The generator
// keep-out remains a separate production safety invariant, so keep requiring the ch0/global accent
// call sites to suppress (never shift or invent) a redundant non-stinger cue whenever a chapter
// stinger owns that time.
const fixtureReasoning = fs.readFileSync(path.join(ROOT, "build", "tools", "lib", "build1_qualification_fixture_reasoning.mjs"), "utf8");
assert.match(fixtureReasoning, /qualificationFixtureGlobalPlacements/, "qualification global fixture scenes must use the deterministic semantic-phase allocator");
assert.match(fixtureReasoning, /semantic hook\/recap\/outro phase order/i, "qualification global placement must bind to real fixture semantic phases rather than globally-free media time");
assert.doesNotMatch(fixtureReasoning, /data-track-index|rendererTrack/, "qualification S21 must not duplicate gen.mjs renderer-track authority");
assert.doesNotMatch(fixtureReasoning, /key\s*===\s*"start"\s*\?\s*0\s*:\s*span/, "qualification globals must never regress to the all-at-zero placement that caused the S24 render-plan collision");
const transitionCue = resolveRole("transition", "_default");
assert.equal(transitionCue, "soft-whoosh", "the live qualification transition role must still resolve to the reviewed soft-whoosh cue");
// fullWash accepts a semantic ROLE and resolves it through cue(). Passing an approved cue name as
// that parameter defeats the role/cue boundary: cue("soft-whoosh") is correctly unbound even though
// roleBindings.transition resolves to that reviewed cue. Pin both production call sites that exposed
// this defect so future refactors cannot reintroduce a concrete owned-cue name as an sfxRole.
for (const [label, pattern] of [
  ["commentQ", /fullWash\("commentq"[\s\S]{0,1600}\},\s*"soft-whoosh"\s*\);/],
  ["poll2", /fullWash\("poll2"[\s\S]{0,1600}\},\s*"soft-whoosh"\s*\);/],
]) {
  assert.doesNotMatch(gen, pattern, `${label} fullWash must use the semantic transition role, never the concrete soft-whoosh cue name`);
}
const liveKeepOutError = `gen sfx: ${transitionCue}@${(0).toFixed(2)} (ch0_fixture) is inside the mandatory stinger keep-out`;
if (/(?:^|\n)\s*sfx\(tlines,\s*h\.e,\s*cue\("transition"\)\);/.test(gen)) throw new Error(liveKeepOutError);
assert.match(gen, /const\s+chapterNonStingerSfxAllowed\s*=\s*\(t\)\s*=>\s*t\s*>=\s*0\.95\s*&&\s*t\s*<=\s*dur\s*-\s*0\.95/, "intro authoring guard must preserve the scheduler's exact 0.95s keep-out boundary");
for (const [pattern, label] of [
  [/if\s*\(chapterNonStingerSfxAllowed\(h\.e\+0\.2\)\)\s*sfx\(tlines,\s*h\.e\+0\.2,\s*cue\("transition"\)\);/, "intro title transition"],
  [/if\s*\(chapterNonStingerSfxAllowed\(h\.e\)\)\s*sfx\(tlines,\s*h\.e,\s*cue\("transition"\)\);/, "intro hook transition"],
  [/if\s*\(chapterNonStingerSfxAllowed\(srcRel\)\)\s*sfx\(tlines,\s*srcRel,\s*cue\("reveal-stamp"\)\);/, "intro source reveal"],
]) if (!pattern.test(gen)) fail(`${label} must be suppressed at authoring time inside the chapter stinger keep-out; scheduler keep-out authority must not be weakened`);

// The required outro global still carries authored start/end timing.  Its exact qualification time
// is no longer fixed at zero, so this regression must not hardcode a synthetic timestamp.  Instead
// require the production authoring call itself to retain the same keep-out predicate.
const legacyContract = JSON.parse(fs.readFileSync(path.join(ROOT, "build", "config", "legacy_data_contract.json"), "utf8"));
assert.equal(legacyContract?.exports?.SPECIAL?.slots?.outro?.required, true, "qualification must still author the required outro global used by the live S23 predicate");
assert.deepEqual(legacyContract.exports.SPECIAL.slots.outro.placement, ["start", "end"], "outro must remain placement-bound by start/end");
if (/(?:^|\n)\s*sfx\(tlines,\s*h\.e\+0\.3,\s*cue\("transition"\)\);/.test(gen)) {
  throw new Error("intro outro transition bypasses the mandatory chapter-stinger keep-out");
}
if (!/if\s*\(chapterNonStingerSfxAllowed\(h\.e\+0\.3\)\)\s*sfx\(tlines,\s*h\.e\+0\.3,\s*cue\("transition"\)\);/.test(gen)) {
  fail("intro outro transition must suppress only the redundant non-stinger accent when h.e+0.3 is inside the chapter stinger keep-out");
}

// recapWindow remains a required authored SPECIAL global and render_input_producer still derives
// RECAP[0].t directly from recapWindow.start.  Qualification now supplies the exact authored recap
// interval prescription.end -> poll2.start while keeping every derived RECAP timestamp before
// gen.mjs's buffered visible-host cutoff, so the regression checks the invariant wiring and keep-out
// guard without inventing a renderer track in S21.
assert.equal(legacyContract?.exports?.SPECIAL?.recapWindow?.required, true, "qualification must still author the required recapWindow global used by the live S23 reveal predicate");
assert.deepEqual(legacyContract.exports.SPECIAL.recapWindow.placement, ["start", "end"], "recapWindow must remain placement-bound by start/end");
const renderInputProducer = fs.readFileSync(path.join(ROOT, "build", "tools", "lib", "render_input_producer.mjs"), "utf8");
assert.match(renderInputProducer, /const\s+recap\s*=\s*timedItems\.map\(\(item,\s*index\)\s*=>\s*\(\{[^}]*t:\s*recapWindow\.start\s*\+\s*\(span\s*\*\s*index\s*\/\s*timedItems\.length\)/s,
  "render-input producer must still derive the first RECAP timestamp exactly from recapWindow.start");
assert.match(renderInputProducer, /return\s*\{\s*id:\s*chapter\.id,\s*membership,\s*start:\s*i\s*===\s*0\s*\?\s*0\s*:/,
  "render-input producer must still derive the opening qualification chapter start as 0");
const revealCue = resolveRole("reveal-stamp", "_default");
assert.equal(revealCue, "evidence-tick", "the live qualification reveal-stamp role must still resolve to the reviewed evidence-tick cue");
if (/(?:^|\n)\s*sfx\(tlines,\s*at,\s*cue\("reveal-stamp"\)\);/.test(gen)) {
  throw new Error("recap reveal-stamp bypasses the mandatory chapter-stinger keep-out");
}
assert.doesNotMatch(gen, /recapRevealTimes\.filter\(chapterNonStingerSfxAllowed\)/,
  "recap punctuation must scan the original ordered timestamps; filtering rejected entries would erase the required dense-run reset boundary");

// Exact b10ae close-queue regression. Reconstruct the current 64.904s/17-beat qualification
// scaffold, derive every required closing placement through the real S21 allocator, then run a local
// mirror of gen.mjs's immutable priority/min-gap/later-shift scheduler. This prevents a narrow oracle
// that merely checks recap siblings while ignoring the prescription/poll/outro/tail cues that make the
// observed evidence-tick@60.36 failure real.
const exactQualificationBeats = [
  ["hook_shot001", "hook", 0, 3.825], ["hook_shot002", "hook", 3.825, 7.65],
  ["source_pass_shot001", "source_pass", 7.65, 10.925], ["source_pass_shot002", "source_pass", 10.925, 14.2],
  ["source_detail_shot001", "source_detail", 14.2, 18], ["source_detail_shot002", "source_detail", 18, 21.8],
  ["context_pass_shot001", "context_pass", 21.8, 25.25], ["context_pass_shot002", "context_pass", 25.25, 28.7],
  ["context_detail_shot001", "context_detail", 28.7, 32.32], ["context_detail_shot002", "context_detail", 32.32, 35.94],
  ["contrast_pass_shot001", "contrast_pass", 35.94, 39.565], ["contrast_pass_shot002", "contrast_pass", 39.565, 43.19],
  ["contrast_detail_shot001", "contrast_detail", 43.19, 49.131], ["contrast_detail_shot002", "contrast_detail", 49.131, 51.47],
  ["recap_shot001", "recap", 51.47, 57.411], ["recap_shot002", "recap", 57.411, 59.06],
  ["outro_shot001", "outro", 59.06, 64.904],
].map(([id, scriptBeatId, timelineStartSec, timelineEndSec]) => ({id, scriptBeatId, timelineStartSec, timelineEndSec}));
const requiredCloseSpecs = [
  ...Object.entries(legacyContract.exports.SPECIAL.slots).filter(([, spec]) => spec.required === true).map(([slot, spec]) => ({slot, ...spec})),
  {slot: "recapWindow", ...legacyContract.exports.SPECIAL.recapWindow},
];
const exactPlacements = qualificationFixtureGlobalPlacements({
  duration: 64.904,
  beats: exactQualificationBeats,
  slotSpecs: requiredCloseSpecs,
  itemCount: 3,
});
const exactPlacementBySlot = new Map(requiredCloseSpecs.map((spec, index) => [spec.slot, exactPlacements[index]]));
const q25 = value => Math.round(Number(value) * 25) / 25;
const cueAt = (slot, offset) => q25(q25(exactPlacementBySlot.get(slot).start) + offset);
const recapWindow = exactPlacementBySlot.get("recapWindow");
const exactRecapTimes = [0, 1, 2].map(index => q25(recapWindow.start + ((recapWindow.end - recapWindow.start) * index / 3)));
assert.deepEqual(exactRecapTimes, [60.16, 60.36, 60.56], "exact qualification recap punctuation times must reproduce the live S23 cluster");
const recapLifecycleMatch = gen.match(/function\s+fitRecapLifecycle\(durationSec\)\s*\{[\s\S]*?\n\}/);
assert(recapLifecycleMatch, "recap renderer must fit its visual reveal/fade lifecycle inside the exact host without moving authored recap/SFX timing");
assert.match(gen, /const\s+recapLifecycle\s*=\s*fitRecapLifecycle\(h\.d\)/,
  "the live recap host must consume the fitted lifecycle derived from its exact rendered duration");
assert.match(gen, /duration:\$\{recapLifecycle\.bgRevealSec\}/,
  "the recap background reveal must use the fitted lifecycle rather than a hardcoded duration that can cross the visual-QA midpoint");
assert.match(gen, /h\.d-recapLifecycle\.fadeOutSec/,
  "the recap host fade-out start must use the fitted lifecycle rather than beginning before the visual-QA midpoint");
const fitRecapLifecycle = new Function("FPS", `${recapLifecycleMatch[0]}; return fitRecapLifecycle;`)(25);
const exactRecapHostDuration = q25(recapWindow.end - recapWindow.start - 0.15);
const exactRecapLifecycle = fitRecapLifecycle(exactRecapHostDuration);
const exactRecapMidpoint = exactRecapHostDuration / 2;
const exactFrame = 1 / 25;
assert(exactRecapLifecycle.bgRevealSec <= exactRecapMidpoint - exactFrame,
  `recap background reveal must complete at least one 25fps frame before audit_visual's exact host midpoint (${exactRecapLifecycle.bgRevealSec.toFixed(2)} > ${(exactRecapMidpoint - exactFrame).toFixed(2)})`);
assert(exactRecapHostDuration - exactRecapLifecycle.fadeOutSec >= exactRecapMidpoint + exactFrame,
  `recap host fade-out must begin at least one 25fps frame after audit_visual's exact host midpoint (${(exactRecapHostDuration - exactRecapLifecycle.fadeOutSec).toFixed(2)} < ${(exactRecapMidpoint + exactFrame).toFixed(2)})`);
assert.deepEqual(fitRecapLifecycle(2), {bgRevealSec: 0.5, fadeOutSec: 0.45},
  "ordinary recap hosts with sufficient lifecycle budget must preserve the established 0.50s reveal and 0.45s fade-out");
const softWhoosh = (lib.cues || []).find(cueRow => cueRow.name === transitionCue);
assert.equal(softWhoosh?.durationSec, 3.592, "full-close model must use the owned soft-whoosh duration that fixes the tail stinger position");
const exactDuration = 64.904, exactMinGap = 0.35, exactMaxShift = 0.8;
const exactCloseQueue = [
  {id: "tail-stinger", t: q25(exactDuration - softWhoosh.durationSec - 0.05), prio: 3},
  {id: "summary-transition", t: cueAt("summary", 0.1), prio: 2},
  {id: "prescription-transition", t: cueAt("prescription", 0.1), prio: 2},
  {id: "poll2-transition", t: cueAt("poll2", 0.1), prio: 2},
  {id: "outro-transition", t: cueAt("outro", 0.3), prio: 2},
  ...exactRecapTimes.map((t, index) => ({id: `recap-${index}`, t, prio: 1})),
];
assert.deepEqual(exactCloseQueue.map(({id, t, prio}) => [id, t, prio]), [
  ["tail-stinger", 61.28, 3], ["summary-transition", 59.44, 2], ["prescription-transition", 60.04, 2],
  ["poll2-transition", 60.84, 2], ["outro-transition", 61.36, 2],
  ["recap-0", 60.16, 1], ["recap-1", 60.36, 1], ["recap-2", 60.56, 1],
], "full-close queue must stay bound to the exact current fixture and renderer timing");
const scheduleExactClose = queue => {
  const accepted = [];
  const clashes = t => accepted.some(row => Math.abs(row.t - t) < exactMinGap);
  for (const cueRow of [...queue].sort((a, b) => (b.prio - a.prio) || (a.t - b.t))) {
    if (cueRow.prio < 3 && (cueRow.t < 0.95 || cueRow.t > exactDuration - 0.95)) throw new Error(`keep-out:${cueRow.id}`);
    let t = cueRow.t;
    if (clashes(t)) {
      let shifted = null;
      for (let delta = 0.05; delta <= exactMaxShift + 1e-9; delta += 0.05) {
        const candidate = q25(cueRow.t + delta);
        if (candidate <= exactDuration - 0.95 && !clashes(candidate)) { shifted = candidate; break; }
      }
      if (shifted == null) throw new Error(`gen sfx: ${revealCue}@${cueRow.t.toFixed(2)} (ch0_fixture) collides (priority ${cueRow.prio}) and has no legal shift room`);
      t = shifted;
    }
    accepted.push({...cueRow, t});
  }
  return accepted.sort((a, b) => a.t - b.t);
};
assert.throws(() => scheduleExactClose(exactCloseQueue), /evidence-tick@60\.36 \(ch0_fixture\) collides \(priority 1\) and has no legal shift room/,
  "raw three-tick recap punctuation must reproduce the authoritative b10ae S23 failure against the full close queue");
const coalesceRapidPunctuationForOracle = (times, allowed = () => true) => {
  const heads = [];
  let previousEligible = null;
  for (const at of times) {
    if (!allowed(at)) {
      previousEligible = null;
      continue;
    }
    if (previousEligible == null || at - previousEligible >= exactMinGap) heads.push(at);
    previousEligible = at;
  }
  return heads;
};
const coalescedOracleTimes = coalesceRapidPunctuationForOracle(exactRecapTimes);
assert.deepEqual(coalescedOracleTimes, [60.16], "rapid transitive recap cluster must coalesce to one retained punctuation cue, not disappear entirely");
const resetProbeTimes = [1.00, 1.20, 1.40, 1.60].map(q25);
const resetProbeHeads = coalesceRapidPunctuationForOracle(resetProbeTimes, at => at !== q25(1.40));
assert.deepEqual(resetProbeHeads, [1.00, 1.60],
  "a rejected ordered recap timestamp must terminate the current dense run; later eligible punctuation starts a new run even when filtering would have connected across the rejection");
const coalescedCloseQueue = [
  ...exactCloseQueue.filter(row => !row.id.startsWith("recap-")),
  ...coalescedOracleTimes.map((t, index) => ({id: `recap-cluster-${index}`, t, prio: 1})),
];
assert.deepEqual(scheduleExactClose(coalescedCloseQueue).map(({id, t}) => [id, t]), [
  ["summary-transition", 59.44], ["prescription-transition", 60.04], ["recap-cluster-0", 60.4],
  ["poll2-transition", 60.84], ["tail-stinger", 61.28], ["outro-transition", 61.68],
], "one retained recap cluster-head cue must make the exact full close queue schedulable without changing scheduler semantics");
assert.match(gen, /coalesceRapidRecapPunctuation/, "gen.mjs must explicitly coalesce rapid low-priority recap punctuation instead of dropping every dense recap cue");
assert.match(gen, /for\s*\(const at of times\)[\s\S]*if\s*\(!chapterNonStingerSfxAllowed\(at\)\)\s*\{[\s\S]*previousEligible\s*=\s*null;[\s\S]*continue;/,
  "recap coalescing must scan original ordered timestamps and explicitly reset the dense run whenever keep-out rejects an entry");
assert.match(gen, /coalescedRecapPunctuation[\s\S]*sfx\(tlines,\s*at,\s*cue\("reveal-stamp"\),\s*1\)/,
  "gen.mjs must emit each retained recap cluster head explicitly as priority-1 owned reveal-stamp punctuation");

const rolesToCheck = [...new Set([...staticRoles, ...defaultRoles])];
if (!rolesToCheck.length) fail("gen.mjs resolves no cue roles at all — the role indirection has been removed or renamed");

for (const role of rolesToCheck) {
  for (const profile of profiles) {
    const name = resolveRole(role, profile);
    if (!name) { fail(`role "${role}" is unbound for profile "${profile}" — gen.mjs resolves it, so a render on that profile throws`); continue; }
    if (!approved.has(name)) fail(`role "${role}" on profile "${profile}" binds cue "${name}", which is not approved in the owned library`);
  }
}

// --- an unbound role must NOT be silently referenced ------------------------------------------
for (const role of Object.keys(lib.unboundRoles || {})) {
  if (staticRoles.includes(role)) {
    fail(`role "${role}" is documented as unbound in OWNED_SFX_LIBRARY.json but gen.mjs still resolves it — every render hits the throw`);
  }
}

// --- reset survival: the approval source must not be episode-scoped ---------------------------
const reset = fs.readFileSync(path.join(ROOT, "build", "tools", "reset_episode.mjs"), "utf8");
if (!reset.includes("OWNED_SFX_LIBRARY.json")) {
  fail("reset_episode.mjs does not reference OWNED_SFX_LIBRARY.json — it cannot know which cues are permanent, so it will delete them as episode media (defect 1)");
}
if (!gen.includes("OWNED_SFX_LIBRARY.json")) {
  fail("gen.mjs no longer reads OWNED_SFX_LIBRARY.json — approval has regressed to an episode-scoped source that reset deletes");
}
// The episode manifest must remain OPTIONAL. If gen.mjs ever requires it again, defect (1) is back.
if (/cannot load reviewed SFX manifest/.test(gen)) {
  fail("gen.mjs still hard-fails on a missing episode SFX manifest — an episode with no generated cues is valid, and this reintroduces defect (1)");
}

if (failures.length) {
  console.error(`\nSFX LIBRARY TEST FAIL: ${failures.length} problem(s)`);
  for (const f of failures) console.error(`  ✘ ${f}`);
  process.exit(1);
}
console.log(`SFX LIBRARY TEST PASS: ${approved.size} approved cue(s), ${rolesToCheck.length} role(s) bound across ${profiles.length} profile(s), files hash-verified, approval source survives reset.` +
  (dynamicRoles.length ? ` (${dynamicRoles.length} dynamic call site(s) checked via parameter defaults.)` : ""));
