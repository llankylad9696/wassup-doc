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

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const GEN = path.join(ROOT, "build", "gen.mjs");
const LIB = path.join(ROOT, "production", "OWNED_SFX_LIBRARY.json");

const failures = [];
const fail = (msg) => failures.push(msg);

if (!fs.existsSync(LIB)) { console.error(`SFX LIBRARY TEST FAIL: ${path.relative(ROOT, LIB)} is missing.`); process.exit(1); }
const lib = JSON.parse(fs.readFileSync(LIB, "utf8"));
const gen = fs.readFileSync(GEN, "utf8");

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
if (!/if\s*\(chapterNonStingerSfxAllowed\(at\)\)\s*sfx\(tlines,\s*at,\s*cue\("reveal-stamp"\)\);/.test(gen)) {
  fail("recap reveal-stamp must suppress only the redundant non-stinger accent when its exact RECAP timestamp is inside the chapter stinger keep-out");
}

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
