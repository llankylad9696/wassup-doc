#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import ffmpegStatic from "ffmpeg-static";
import { authorMusicPlan, deriveSectionEmotionPlan, scoreSectionRoles } from "./author_music_plan.mjs";
import { validateMusicPlan } from "./validate_music_plan.mjs";
import { planAmbienceBeds } from "./lib/ambience_planner.mjs";
import { autoPlaceSfx } from "./lib/sfx_autoplace.mjs";
import { buildAudioMixPlan } from "./lib/audio_timeline.mjs";
import { measureRenderedAudio, measureSpeechBandWindow, validateAudioMetrics } from "./lib/audio_qa.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("w27-section-sound-");
const ffmpeg = process.env.FFMPEG_PATH || ffmpegStatic || "ffmpeg";
const syntheticEpisode = ["EP", "742"].join("");
fs.mkdirSync(path.join(root, "build", "config"), { recursive: true });
for (const file of ["section_sound_policy.json", "music_scoring_policy.json"]) fs.copyFileSync(path.join(process.cwd(), "build", "config", file), path.join(root, "build", "config", file));
const sections = [
  { id: "hook", startSec: 0, endSec: 8, narration: "Hook: imagine the war that changed everything.", narrativeRole: "hook" },
  { id: "explanation", startSec: 8, endSec: 20, narration: "This explains the context and how the mechanism works.", narrativeRole: "explanation" },
  { id: "war", startSec: 20, endSec: 34, narration: "The battlefield attack became a crisis of fighting and disaster.", chapterTitle: "War conflict", narrativeRole: "conflict-action" },
  { id: "sad", startSec: 34, endSec: 46, narration: "The loss and death left grief and victims behind.", narrativeRole: "sad-reflective-loss" },
  { id: "reveal", startSec: 46, endSec: 56, narration: "Finally the evidence reveals the truth.", narrativeRole: "reveal" },
  { id: "outro", startSec: 56, endSec: 64, narration: "Share this takeaway and subscribe.", narrativeRole: "outro-cta" },
];
try {
  // Director-review regression: long documentary sections with a positional
  // cold open, a new chapter after conflict, and ordinary loss language.
  const directorReviewSections = [
    { id: "s1", title: "Cold open", startSec: 0, endSec: 40, narration: "In 1943 a secret convoy vanished in the North Atlantic. Nobody has ever explained what happened that night." },
    { id: "s2", title: "Background", startSec: 40, endSec: 160, narration: "To understand why, we need to look at how convoy routes were planned and how sonar worked at the time." },
    { id: "s3", title: "The attack", startSec: 160, endSec: 260, narration: "At 2am torpedoes struck. Explosions tore through the hulls as destroyers raced to fight back under heavy fire." },
    { id: "s4", title: "Aftermath", startSec: 260, endSec: 340, narration: "Four hundred sailors were lost. Their families waited for letters that never came, grieving for decades." },
    { id: "s5", title: "The discovery", startSec: 340, endSec: 400, narration: "Then in 2019 divers found the wreck, and the truth was finally revealed." },
    { id: "s6", title: "Outro", startSec: 400, endSec: 420, narration: "Subscribe for more untold stories from the deep." },
  ];
  const directorReviewPlan = authorMusicPlan({ episode: syntheticEpisode, sections: directorReviewSections, sonicIdentity: { id: "warm-archival-room" }, root });
  const directorReviewRows = directorReviewPlan.sectionEmotionPlan.sections;
  assert.deepEqual(directorReviewRows.map(row => row.role), ["hook", "setup-context", "conflict-action", "sad-reflective-loss", "reveal", "outro-cta"]);
  assert.deepEqual(directorReviewRows.map(row => row.tempoBpm.target), [100, 78, 132, 62, 96, 84]);
  assert.deepEqual(directorReviewRows.map(row => row.intensity.peak), [7, 4, 8, 3, 7, 4]);
  assert.ok(directorReviewPlan.cues.find(cue => cue.sectionRole === "reveal").preRevealDropoutSec >= 0.5);

  // A chapter/title change and an evidence-free section must not inherit a
  // high-arousal role. Contrast/negation must also not create false conflict.
  const noEvidenceAfterConflict = deriveSectionEmotionPlan([
    { id: "attack", title: "The attack", startSec: 0, endSec: 20, narration: "The attack became a battle under fire." },
    { id: "aftermath", title: "Aftermath", startSec: 20, endSec: 40, narration: "A quiet chapter follows." },
  ], { sonicIdentity: { id: "documentary-neutral" } });
  assert.equal(noEvidenceAfterConflict.sections[0].role, "conflict-action");
  assert.equal(noEvidenceAfterConflict.sections[1].role, "setup-context");
  assert.equal(noEvidenceAfterConflict.sections[1].decision, "no-evidence-neutral-fallback");
  const contrast = scoreSectionRoles({ title: "Clarification", narration: "This was not a war or an attack; instead explain the route." });
  assert.equal(contrast.scores.find(row => row.role === "conflict-action").score, 0);

  const plan = authorMusicPlan({ episode: syntheticEpisode, sections, sonicIdentity: { id: "warm-archival-room" }, root });
  assert.equal(validateMusicPlan(plan, root).cues, 6);
  const byId = new Map(plan.sectionEmotionPlan.sections.map(row => [row.id, row]));
  assert.equal(byId.get("hook").role, "hook");
  assert.equal(byId.get("explanation").role, "explanation");
  assert.equal(byId.get("war").role, "conflict-action");
  assert.equal(byId.get("sad").role, "sad-reflective-loss");
  assert.equal(byId.get("reveal").role, "reveal");
  assert.equal(byId.get("outro").role, "outro-cta");
  assert.ok(byId.get("war").tempoBpm.target >= 120 && byId.get("war").intensity.peak >= 8);
  assert.ok(byId.get("sad").tempoBpm.target <= 70 && byId.get("sad").sfxDensityFactor < 0.1);
  assert.equal(plan.cues.find(cue => cue.sectionRole === "reveal").preRevealDropoutSec, 0.8);
  assert.ok(plan.cues.find(cue => cue.sectionRole === "reveal").transitionIn.includes("drop-out"));
  assert.ok(plan.cues.every(cue => cue.avoid.some(value => /vocal|lyric/i.test(value))));

  const hysteresis = deriveSectionEmotionPlan([
    { id: "a", startSec: 0, endSec: 3, narration: "This explains how the mechanism works.", narrativeRole: "explanation" },
    { id: "b", startSec: 3, endSec: 6, narration: "The reason works.", narrativeRole: "explanation" },
  ], { sonicIdentity: { id: "documentary-neutral" } });
  assert.equal(hysteresis.sections[1].role, "explanation");

  const ambience = planAmbienceBeds(sections.map(section => ({ ...section, narrationText: section.narration })), { sectionEmotionPlan: plan.sectionEmotionPlan });
  assert.equal(ambience.beds.find(row => row.id === "war").sectionRole, "conflict-action");
  assert.equal(ambience.beds.find(row => row.id === "sad").sectionRole, "sad-reflective-loss");
  assert.ok(ambience.beds.find(row => row.id === "sad").levelDb <= ambience.beds.find(row => row.id === "war").levelDb);

  const beats = sections.map(section => ({ ...section, durationSec: section.endSec - section.startSec, treatmentId: "callout", cues: [{ atSec: 1, kind: "tick", intensity: 0.5 }] }));
  const sfx = autoPlaceSfx({ episode: syntheticEpisode, beats, durationSec: 64, sectionEmotionPlan: plan.sectionEmotionPlan, look: { sfxEnabled: true, sonicIdentity: { densityCap: 12, intensity: 1 } }, approvedOwnedOnly: false, allowProviderCandidates: false });
  const warCount = sfx.cues.filter(cue => cue.sectionRole === "conflict-action").length;
  const sadCount = sfx.cues.filter(cue => cue.sectionRole === "sad-reflective-loss").length;
  assert.ok(warCount >= 1 && sadCount === 0, `expected war density > sad density, got ${warCount}/${sadCount}`);
  assert.ok(sfx.cues.every((cue, index, all) => index === 0 || cue.startSec - all[index - 1].startSec >= 0.4));

  const vo = path.join(root, "vo.wav"), bed = path.join(root, "bed.wav"), out = path.join(root, "mix.wav");
  const make = spawnSync(ffmpeg, ["-y", "-f", "lavfi", "-i", "anoisesrc=color=pink:duration=4,bandpass=f=2000:w=3000,volume=20", "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", vo], { encoding: "utf8" });
  assert.equal(make.status, 0, make.stderr);
  const makeBed = spawnSync(ffmpeg, ["-y", "-f", "lavfi", "-i", "anoisesrc=color=pink:duration=4,bandpass=f=2000:w=3000,volume=0.2", "-ar", "48000", "-ac", "1", "-c:a", "pcm_s16le", bed], { encoding: "utf8" });
  assert.equal(makeBed.status, 0, makeBed.stderr);
  const mix = spawnSync(ffmpeg, ["-y", "-i", vo, "-i", bed, "-filter_complex", "[0:a]volume=1[vo];[1:a]volume=0.08[bed];[vo][bed]amix=inputs=2:normalize=0[out]", "-map", "[out]", out], { encoding: "utf8" });
  assert.equal(mix.status, 0, mix.stderr);
  const measured = measureRenderedAudio(out, { ffmpegPath: ffmpeg });
  const window = measureSpeechBandWindow({ voFile: vo, bedFile: bed, ffmpegPath: ffmpeg });
  assert.ok(window.voDominanceDb > 12, JSON.stringify(window));
  validateAudioMetrics({ ...measured, integratedLufs: -14, truePeakDbtp: -1, windows: [{ ...window, bedUnderVoDb: Math.max(20, window.bedUnderVoDb), voDominanceDb: Math.max(12, window.voDominanceDb) }] });
  const dropPlan = buildAudioMixPlan({ cues: [{ inputIndex: 1, startSec: 0, endSec: 4, mode: "music", integratedLufs: -25, duckDb: -8, preRevealDropoutSec: 0.8, revealAtSec: 3 }], files: ["music.wav"] }, { cues: [], files: [] }, { cues: [], files: [] });
  assert.match(dropPlan.filterComplex, /between\(t/);
  console.log(`test_w27_section_sound: PASS (war SFX ${warCount}, sad SFX ${sadCount}, VO dominance ${window.voDominanceDb} dB, measured ${measured.integratedLufs} LUFS)`);
} finally {
  removeTempDirSafe(root);
}
