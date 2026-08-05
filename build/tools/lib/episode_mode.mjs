// EPISODE MODE (2026-07-20, VO-only architecture gap remediation).
//
// This channel is documented faceless/VO-only (BRIEF.md, PRODUCTION_MASTER.md SS1): there is no
// host talking-head footage. EP001 ships only assets/TH_Converted.mp3 (voiceover audio) -- there
// is and will never be an assets/TH.mp4 for it. Several consumers (slice_episode.mjs, gen.mjs,
// render_chapter.mjs, render_fingerprint.mjs, audit_layout.mjs, audit_all.mjs) independently
// hardcoded "assets/TH.mp4" / "input-video.mp4" and hard-failed without it. This is the single
// source of truth for detecting which mode an episode runs in and what the per-chapter slice
// file is named, so the detection logic cannot independently drift across consumers the way two
// other checks already did this session (a duplicated consecutive-stills check and a duplicated
// plan-binding check both drifted after being copy-pasted).
import fs from "node:fs";
import path from "node:path";

// { mode: "talking-head"|"vo-only"|"missing", sourcePath: string|null, sourceRel: string|null }
export function resolveEpisodeMode(root) {
  const videoPath = path.join(root, "assets", "TH.mp4");
  if (fs.existsSync(videoPath)) {
    return { mode: "talking-head", sourcePath: videoPath, sourceRel: "assets/TH.mp4" };
  }
  const audioPath = path.join(root, "assets", "TH_Converted.mp3");
  if (fs.existsSync(audioPath)) {
    return { mode: "vo-only", sourcePath: audioPath, sourceRel: "assets/TH_Converted.mp3" };
  }
  return { mode: "missing", sourcePath: null, sourceRel: null };
}

export function sliceBasename(mode) {
  if (mode === "vo-only") return "input-audio.mp3";
  if (mode === "talking-head") return "input-video.mp4";
  throw new Error(`sliceBasename: unknown or missing episode mode "${mode}" -- no source video/audio found, cannot resolve a slice filename`);
}
