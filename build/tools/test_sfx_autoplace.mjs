#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizeCues, deriveDefaultCues } from "./lib/sfx_cues.mjs";
import { autoPlaceSfx, shiftFromNarration } from "./lib/sfx_autoplace.mjs";
import { validateSfxPlan } from "./validate_sfx_plan.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "sfx-autoplace-"));
const episode = "EP901";
const transcriptFile = path.join(root, "videos", episode, "build", "transcript", "audio.json");
fs.mkdirSync(path.dirname(transcriptFile), { recursive: true });
fs.writeFileSync(transcriptFile, JSON.stringify({
  segments: [{ start: 0, end: 12, words: [
    { text: "spoken", start: 1, end: 1.4 },
    { text: "word", start: 3, end: 3.4 },
  ] }],
}));

// Contract normalization clamps intensity, sorts, and de-duplicates without mutating input.
const sourceCues = [{ atSec: 1, kind: "hit", intensity: 2, anchor: "number" }, { atSec: 0.4, kind: "whoosh", intensity: .2 }, { atSec: 1, kind: "hit", intensity: .6, anchor: "number" }];
const normalized = normalizeCues(sourceCues);
assert.deepEqual(normalized, [{ atSec: .4, kind: "whoosh", intensity: .2 }, { atSec: 1, kind: "hit", intensity: 1, anchor: "number" }]);
assert.equal(sourceCues[0].intensity, 2);
assert.throws(() => normalizeCues([{ atSec: 1, kind: "bad" }]), /kind/);

// Known chart reveals become a capped tick sequence; a treatment's explicit cues win.
const chartDefaults = deriveDefaultCues({ treatmentId: "chart", beat: { durationSec: 8 }, renderOutput: { timeline: "tl.fromTo('#a',{}, {}, t0 + 0.5);tl.to('#b',{}, {}, t0 + 2.5);tl.to('#c',{}, {}, t0 + 4.5);tl.to('#d',{}, {}, t0 + 6.5);tl.to('#e',{}, {}, t0 + 7.5);" } });
assert.equal(chartDefaults.length, 4);
assert(chartDefaults.every(cue => cue.kind === "tick"));
assert.deepEqual(deriveDefaultCues({ treatmentId: "stat-callout", beat: { durationSec: 3 }, renderOutput: { cues: [{ atSec: 1, kind: "impact", intensity: .8, anchor: "stat" }] } }), [{ atSec: 1, kind: "impact", intensity: .8, anchor: "stat" }]);

// A stressed word is shifted to a deterministic gap, never left in its first 150ms.
const shifted = shiftFromNarration(1.05, { segments: [{ words: [{ start: 1, end: 1.4 }, { start: 2, end: 2.2 }] }] });
assert.equal(shifted.dropped, undefined);
assert(shifted.atSec >= 1.15 || shifted.atSec < 1);

const library = {
  review: { reviewedCueNames: ["soft-whoosh", "evidence-tick"] },
  cues: [
    { name: "soft-whoosh", file: "assets/sfx/soft-whoosh.mp3", sha256: "abc", durationSec: 3.5, roles: ["transition"], status: "approved" },
    { name: "evidence-tick", file: "assets/sfx/evidence-tick.mp3", sha256: "def", durationSec: 1, roles: ["reveal-stamp"], status: "approved" },
  ],
  roleBindings: { _default: { transition: "soft-whoosh", "reveal-stamp": "evidence-tick" } },
};
const beats = [
  { id: "intro", startSec: 0, durationSec: 2, treatmentId: "map-route" },
  { id: "stat", startSec: 3, durationSec: 2, treatmentId: "stat-callout", cues: [{ atSec: .2, kind: "hit", intensity: .9, anchor: "number" }] },
  { id: "chart", startSec: 6, durationSec: 3, treatmentId: "chart", cues: [{ atSec: .1, kind: "tick", intensity: .4, anchor: "bar" }] },
];
const first = autoPlaceSfx({ episode, beats, transcript: JSON.parse(fs.readFileSync(transcriptFile, "utf8")), library, look: { sfxPalette: ["soft-whoosh", "evidence-tick"] }, root, maxPerMinute: 10 });
assert.equal(first.cues.length, 3);
assert(first.cues.every(row => row.mode === "owned-library"));
assert.deepEqual(first.cues.map(row => row.startSec), [.24, 3.2, 6.1]);
assert(first.cues.every(row => Number.isFinite(row.duckDb)));
assert.equal(JSON.stringify(first), JSON.stringify(autoPlaceSfx({ episode, beats, transcript: JSON.parse(fs.readFileSync(transcriptFile, "utf8")), library, look: { sfxPalette: ["soft-whoosh", "evidence-tick"] }, root, maxPerMinute: 10 })));

const candidates = autoPlaceSfx({ episode, beats: [{ id: "one", startSec: 0, durationSec: 2, cues: [{ atSec: .2, kind: "impact", intensity: .8, anchor: "reveal" }] }], transcript: { segments: [{ start: 0, end: 2 }] }, library: { cues: [] }, root, maxPerMinute: 10 });
assert.equal(candidates.cues[0].mode, "freesound-candidate");
assert.equal(candidates.cues[0].license, "CC0");
assert.match(candidates.cues[0].searchQuery, /impact/);

// The produced mixed plan is accepted by the existing S20 validator; generated rows retain its strict last-resort contract.
const validation = validateSfxPlan(first, root);
assert.equal(validation.totalCues, 3);
assert.equal(validateSfxPlan({ episode, cues: [] }, root).cues, 0);
const generated = autoPlaceSfx({ episode, beats: [{ id: "fallback", startSec: 0, durationSec: 2, cues: [{ atSec: .2, kind: "impact", intensity: .8, anchor: "reveal" }] }], transcript: { segments: [{ start: 0, end: 2 }] }, library: { cues: [] }, root, allowProviderCandidates: false, maxPerMinute: 10 });
assert.equal(generated.cues[0].mode, "generated-sfx");
assert.doesNotThrow(() => validateSfxPlan(generated, root));

fs.rmSync(root, { recursive: true, force: true });
console.log("test_sfx_autoplace: PASS");
