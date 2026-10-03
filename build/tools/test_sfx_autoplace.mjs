#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizeCues, deriveDefaultCues } from "./lib/sfx_cues.mjs";
import { autoPlaceSfx, shiftFromNarration } from "./lib/sfx_autoplace.mjs";
import { adaptRetainedS05, writeNarrationAlignmentArtifact } from "./lib/narration_alignment.mjs";
import { validateSfxPlan } from "./validate_sfx_plan.mjs";
import { authorSfxAutoplace } from "./author_sfx_autoplace.mjs";
import { validateSfxAutoplace } from "./lib/audio_timeline.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("sfx-autoplace-");
const episode = "EP901";
const transcriptFile = path.join(root, "videos", episode, "build", "transcript", "audio.json");
fs.mkdirSync(path.dirname(transcriptFile), { recursive: true });
const audioFile = path.join(root, "assets", "fixture-voice.mp3");
fs.mkdirSync(path.dirname(audioFile), { recursive: true });
fs.writeFileSync(audioFile, "fixture narration audio");
const audioBytes = fs.readFileSync(audioFile);
const audioSha256 = crypto.createHash("sha256").update(audioBytes).digest("hex");
const transcript = {
  audioSha256,
  audioDurationMs: 430000,
  sampleRateHz: 48000,
  audioFile: path.relative(root, audioFile).replaceAll("\\", "/"),
  segments: [{ start: 0, end: 12, words: [
    { text: "spoken", start: 1, end: 1.4, confidence: 0.99 },
    { text: "word", start: 3, end: 3.4, confidence: 0.99 },
  ] }],
};
fs.writeFileSync(transcriptFile, JSON.stringify(transcript));
const alignment = adaptRetainedS05({
  transcript,
  audio: { sha256: audioSha256, durationMs: 430000, sampleRateHz: 48000 },
  chapters: [],
  episodeId: episode,
  engineCommit: "b".repeat(40),
});
writeNarrationAlignmentArtifact({ root, episode, artifact: alignment });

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
const shifted = shiftFromNarration(1.05, alignment);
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
const first = autoPlaceSfx({ episode, beats, transcript: alignment, library, look: { sfxPalette: ["soft-whoosh", "evidence-tick"] }, root, maxPerMinute: 10 });
assert.equal(first.policy.adaptiveContractSha256, null, "this isolated fixture has no adaptive contract; legacy density defaults apply");
assert.equal(first.cues.length, 4, "stat-callout adds an aligned riser ahead of the existing hit");
assert(first.cues.every(row => row.mode === "owned-library"));
assert.deepEqual(first.cues.map(row => row.startSec), [.24, 2, 3.2, 6.1]);
assert(first.cues.every(row => Number.isFinite(row.duckDb)));
assert.equal(JSON.stringify(first), JSON.stringify(autoPlaceSfx({ episode, beats, transcript: alignment, library, look: { sfxPalette: ["soft-whoosh", "evidence-tick"] }, root, maxPerMinute: 10 })));

const candidates = autoPlaceSfx({ episode, beats: [{ id: "one", startSec: 0, durationSec: 2, cues: [{ atSec: .2, kind: "impact", intensity: .8, anchor: "reveal" }] }], transcript: alignment, library: { cues: [] }, root, maxPerMinute: 10 });
assert.equal(candidates.cues[0].mode, "freesound-candidate");
assert.equal(candidates.cues[0].license, "CC0");
assert.match(candidates.cues[0].searchQuery, /impact/);
const pending = autoPlaceSfx({ episode, beats: [{ id: "pending", startSec: 0, durationSec: 2, cues: [{ atSec: .2, kind: "hit", intensity: .8 }] }], transcript: alignment, library: { cues: [{ name: "pending-hit", file: "assets/sfx/pending.wav", roles: ["reveal-stamp"], status: "pending-review" }] }, look: { sfxPalette: ["pending-hit"] }, root, approvedOwnedOnly: true, maxPerMinute: 10 });
assert.equal(pending.cues.length, 0, "pending kit cues must never be used");

// The produced mixed plan is accepted by the existing S20 validator; generated rows retain its strict last-resort contract.
const validation = validateSfxPlan(first, root);
assert.equal(validation.totalCues, 4);
assert.equal(validateSfxPlan({ episode, cues: [] }, root).cues, 0);
const generated = autoPlaceSfx({ episode, beats: [{ id: "fallback", startSec: 0, durationSec: 2, cues: [{ atSec: .2, kind: "impact", intensity: .8, anchor: "reveal" }] }], transcript: alignment, library: { cues: [] }, root, allowProviderCandidates: false, maxPerMinute: 10 });
assert.equal(generated.cues[0].mode, "generated-sfx");
assert.doesNotThrow(() => validateSfxPlan(generated, root));

const capped = autoPlaceSfx({
  episode, durationSec: 120, transcript: alignment, library: { cues: [] }, root,
  sectionSoundPolicy: JSON.parse(fs.readFileSync(path.resolve("build/config/section_sound_policy.json"), "utf8")),
  audioEventPolicy: JSON.parse(fs.readFileSync(path.resolve("build/config/audio_event_policy.json"), "utf8")),
  allowProviderCandidates: false, maxPerMinute: 10,
  beats: [
    ...[5, 20, 35, 50].map((startSec, index) => ({ id: `foley-${index}`, startSec, durationSec: 5, sectionRole: "conflict-action", arousal: 9, cues: [{ atSec: .2, kind: "paper-rustle", anchor: `paper-${index}` }] })),
    ...[65, 80, 95, 110].map((startSec, index) => ({ id: `impact-${index}`, startSec, durationSec: 5, sectionRole: "conflict-action", arousal: 9, cues: [{ atSec: .2, kind: index % 2 ? "hit" : "impact", anchor: `impact-${index}` }] })),
  ],
});
assert.equal(capped.cues.filter(row => row.kind === "paper-rustle").length, 3, "foley respects its per-minute cap");
assert.equal(capped.cues.filter(row => ["hit", "impact"].includes(row.kind)).length, 1, "hits and impacts share one per-minute cap");

const ownedOnly = autoPlaceSfx({ episode, beats: [{ id: "missing", startSec: 0, durationSec: 2, cues: [{ atSec: .2, kind: "impact", intensity: .8, anchor: "reveal" }] }], transcript: alignment, library: { cues: [] }, root, approvedOwnedOnly: true, allowProviderCandidates: false, maxPerMinute: 10 });
assert.deepEqual(ownedOnly.cues, []);
assert.equal(ownedOnly.dropped[0].reason, "no-approved-owned-kit-cue");
assert.equal(autoPlaceSfx({ episode, beats, look: { sfxPalette: [] }, library, root }).cues.length, 0, "disabled look is a valid empty no-op");

// Composition-time adapter consumes a fixture render_input and only promotes
// a hash-verified, independently approved owned cue.
const kitFile = path.join(root, "assets", "kit.wav");
fs.mkdirSync(path.dirname(kitFile), { recursive: true });
fs.writeFileSync(kitFile, "fixture-owned-sfx");
const kitHash = crypto.createHash("sha256").update(fs.readFileSync(kitFile)).digest("hex");
const authored = authorSfxAutoplace({ root, episode, renderInput: { episode, beats: [{ id: "locked", startSec: 0, durationSec: 2, cues: [{ atSec: .2, kind: "hit", intensity: .8 }] }] }, look: { sfxPalette: ["hit"] }, library: { review: { reviewedCueNames: ["kit-hit"] }, cues: [{ name: "kit-hit", file: "assets/kit.wav", fileSha256: kitHash, sha256: kitHash, roles: ["reveal-stamp"], durationSec: .4, status: "approved" }] }, outFile: path.join(root, "build", "sfx_autoplace_plan.json") });
assert.equal(authored.cues.length, 1);
assert.equal(authored.cues[0].mode, "owned-library");
assert.equal(authored.cues[0].fileSha256, kitHash);
const reviewLibrary={review:{reviewedCueNames:["kit-hit"]},cues:[{name:"kit-hit",file:"assets/kit.wav",fileSha256:kitHash,sha256:kitHash,status:"approved"}]};
fs.writeFileSync(path.join(root,"build","sfx_library.json"),JSON.stringify(reviewLibrary));
const seamPlanFile=path.join(root,"build","sfx_seam_plan.json"),seamPlan={schemaVersion:1,episode,cues:[{...authored.cues[0],editorialEvent:"transition-seam",authoredSeam:{seamId:"cut-1",type:"hard-cut",reason:"too short"}}]};
fs.writeFileSync(seamPlanFile,JSON.stringify(seamPlan));
assert.throws(()=>validateSfxAutoplace({root,episode,autoplaceFile:"build/sfx_seam_plan.json",libraryFile:"build/sfx_library.json"}),/authored seam id, type, or reason/);
seamPlan.cues[0].authoredSeam.reason="this cut marks the chapter reveal";fs.writeFileSync(seamPlanFile,JSON.stringify(seamPlan));
assert.doesNotThrow(()=>validateSfxAutoplace({root,episode,autoplaceFile:"build/sfx_seam_plan.json",libraryFile:"build/sfx_library.json"}));

const sectionSoundPolicy = JSON.parse(fs.readFileSync(path.resolve("build/config/section_sound_policy.json"), "utf8"));
const audioEventPolicy = JSON.parse(fs.readFileSync(path.resolve("build/config/audio_event_policy.json"), "utf8"));
const editorial = autoPlaceSfx({
  episode, durationSec: 430, transcript: alignment,
  look: { sfxEnabled: true, sfxDuckDb: -3, sonicIdentity: { id: "test", densityCap: 8, intensity: 1 } },
  sectionSoundPolicy, audioEventPolicy, approvedOwnedOnly: false, allowProviderCandidates: false,
  beats: [
    { id: "reveal", kind: "reveal", treatmentId: "stat-callout", startSec: 10, durationSec: 10, revealAtSec: 8, sectionRole: "reveal", arousal: 7, cues: [] },
    { id: "chapter-one", kind: "chapter-turn", chapterStart: true, startSec: 40, durationSec: 10, sectionRole: "conflict-action", arousal: 9, cues: [] },
    { id: "chapter-over-cap", kind: "chapter-turn", chapterStart: true, startSec: 100, durationSec: 10, sectionRole: "conflict-action", arousal: 9, cues: [] },
    { id: "sot", kind: "sot", sotId: "interview-1", startSec: 360, durationSec: 10, sectionRole: "conflict-action", arousal: 9, cues: [], mixDirective: { sotId: "interview-1", duckMusicDb: -18, ambienceDb: -30, narrationGap: { leadInMs: 200, leadOutMs: 300 } } },
    { id: "quiet-reveal", kind: "reveal", treatmentId: "stat-callout", revealAtSec: 8, startSec: 390, durationSec: 10, sectionRole: "sad-reflective-loss", arousal: 2, cues: [] },
    { id: "transitions", kind: "visual", startSec: 400, durationSec: 10, sectionRole: "conflict-action", arousal: 9, cues: [], transitions: [{ id: "chapter-threshold", type: "hard-cut", major: true, atSec: 1, reason: "the visual crosses into the next chapter" }, { id: "unexplained-cut", type: "hard-cut", major: true, atSec: 2 }] },
  ],
});
const risers = editorial.cues.filter(cue => cue.kind === "riser");
const revealRiser = risers.find(cue => cue.beatId === "reveal");
const chapterRiser = risers.find(cue => cue.beatId === "chapter-one");
const sotRiser = risers.find(cue => cue.beatId === "sot");
assert(revealRiser && chapterRiser && sotRiser, "reveal, chapter turn and SOT lead-in should each receive a riser");
assert.equal(revealRiser.peakAtSec, 18);
assert.equal(revealRiser.startSec + revealRiser.durationSeconds, revealRiser.peakAtSec, "riser must land on its reveal hit");
assert.equal(editorial.cues.find(cue => cue.beatId === "reveal" && cue.kind === "impact")?.startSec, 18, "stat landing impact must align to reveal");
assert.equal(sotRiser.peakAtSec, 359.8);
assert.equal(sotRiser.startSec + sotRiser.durationSeconds, sotRiser.peakAtSec, "SOT riser must land at the narration-gap edge");
assert(!risers.some(cue => cue.beatId === "chapter-over-cap"), "the five-minute riser cap should suppress a third build");
assert(!editorial.cues.some(cue => cue.beatId === "quiet-reveal"), "quiet sections receive no added stingers or risers");
assert.deepEqual(editorial.cues.filter(cue => cue.beatId === "transitions").map(cue => cue.kind), ["whoosh"], "only a declared major visual cut receives a whoosh");
const seamCue = editorial.cues.find(cue => cue.beatId === "transitions");
assert.equal(seamCue.editorialEvent, "transition-seam");
assert.deepEqual(seamCue.authoredSeam, { seamId: "chapter-threshold", type: "hard-cut", reason: "the visual crosses into the next chapter" });
assert(editorial.cues.every(cue => cue.duckDb <= audioEventPolicy.ducking.underNarrationGainDbDefault), "SFX gain stays under the VO margin");
const sotBoundary = editorial.sotMixBoundaries[0];
assert(sotBoundary && sotBoundary.duckMusicDb === -18 && sotBoundary.leadInMs === 200 && sotBoundary.leadOutMs === 300);
for (const cue of editorial.cues) {
  assert(cue.startSec >= sotBoundary.endSec || cue.startSec + cue.durationSeconds <= sotBoundary.startSec, `${cue.name} overlaps the protected SOT window`);
}

const sotGapEdge = autoPlaceSfx({
  episode, durationSec: 24, transcript: alignment,
  sectionSoundPolicy, audioEventPolicy, approvedOwnedOnly: false, allowProviderCandidates: false,
  beats: [
    { id: "lead-up-reveal", kind: "reveal", treatmentId: "stat-callout", startSec: 0, durationSec: 10, revealAtSec: 9.8, cues: [] },
    { id: "sot-gap-edge", kind: "sot", sotId: "interview-edge", startSec: 10, durationSec: 10, cues: [], mixDirective: { sotId: "interview-edge", narrationGap: { leadInMs: 200, leadOutMs: 250 } } },
  ],
});
const edge = sotGapEdge.sotMixBoundaries[0];
assert.equal(edge.startSec, 9.8);
assert(sotGapEdge.cues.some(cue => cue.kind === "riser" && Math.abs(cue.startSec + cue.durationSeconds - edge.startSec) < 0.001), "the lead-up riser should finish at the SOT gap edge");
assert(!sotGapEdge.cues.some(cue => cue.kind === "impact" && cue.startSec < edge.endSec && cue.startSec + cue.durationSeconds > edge.startSec), "an impact tail must not cross into the protected SOT gap");

removeTempDirSafe(root);
console.log(`test_sfx_autoplace: PASS cues=${editorial.cues.length} risers=${risers.length}`);
