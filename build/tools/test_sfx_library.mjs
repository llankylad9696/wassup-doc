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
// (?<![-\w]) keeps HTML attribute selectors such as [data-role="map"] from reading as SFX roles.
const defaultRoles = [...gen.matchAll(/(?<![-\w])(?:sfxRole|role)\s*=\s*"([a-z-]+)"/g)].map((m) => m[1]);

const bindings = lib.roleBindings || {};
const profiles = ["_default", ...Object.keys(bindings._perProfile || {}).filter((k) => !k.startsWith("_"))];
const resolveRole = (role, profile) =>
  (profile === "_default" ? undefined : (bindings._perProfile?.[profile] || {})[role]) ?? (bindings._default || {})[role];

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
