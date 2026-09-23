import { EvidenceError } from "../evidence_context.mjs";

const FINAL = "build/storyboard/final.json";
const LOCK = "build/storyboard_lock.json";
const COMPILED = "build/storyboard_compiled.json";
const GEOMETRY = "build/media_geometry.json";
const RENDER_INPUT = "build/render_input.json";
const DATA = "build/data.mjs";
const SNAP = "build/snap_report.json";
const TRANSCRIPT = "videos/EP###/build/transcript/audio.json";

function prior(ctx, stageId) {
  const value = ctx.prior?.[stageId];
  if (!value || typeof value !== "object") throw new EvidenceError("prior_stage_missing", [`ctx.prior.${stageId} is required for S22`]);
  if (value.status !== "succeeded") throw new EvidenceError("prior_stage_blocked", [`ctx.prior.${stageId} has status ${value.status ?? "missing"}`]);
  return value;
}

function episodeFile(file, doc, ctx) {
  if (!doc || typeof doc.episode !== "string" || !doc.episode.trim()) throw new EvidenceError("evidence_malformed", [`${file} episode is required`]);
  ctx.requireEpisode(doc.episode, file);
  return doc;
}

export function mapInput(ctx) {
  const storyboard = prior(ctx, "S21");
  const census = prior(ctx, "S18");
  const music = prior(ctx, "S19");
  const sfx = prior(ctx, "S20");
  const transcript = prior(ctx, "S05");
  const final = episodeFile(FINAL, ctx.readJson(FINAL), ctx);
  const lock = episodeFile(LOCK, ctx.readJson(LOCK), ctx);
  const compiled = episodeFile(COMPILED, ctx.readJson(COMPILED), ctx);
  const geometry = episodeFile(GEOMETRY, ctx.readJson(GEOMETRY), ctx);
  const renderInput = episodeFile(RENDER_INPUT, ctx.readJson(RENDER_INPUT), ctx);
  const snap = episodeFile(SNAP, ctx.readJson(SNAP), ctx);
  const transcriptEvidence = ctx.readJson(TRANSCRIPT);
  if (!Array.isArray(final.beats) || !final.beats.length) throw new EvidenceError("evidence_malformed", [`${FINAL} beats must be a non-empty array`]);
  if (!Array.isArray(compiled.mediaRows)) throw new EvidenceError("evidence_malformed", [`${COMPILED} mediaRows must be an array`]);
  if (!geometry || typeof geometry !== "object" || Array.isArray(geometry)) throw new EvidenceError("evidence_malformed", [`${GEOMETRY} must be an object`]);
  if (!renderInput || typeof renderInput !== "object" || Array.isArray(renderInput)) throw new EvidenceError("evidence_malformed", [`${RENDER_INPUT} must be an object`]);
  if (!snap || typeof snap !== "object" || Array.isArray(snap)) throw new EvidenceError("evidence_malformed", [`${SNAP} must be an object`]);
  if (!lock || typeof lock !== "object" || lock.schemaVersion !== 2) throw new EvidenceError("evidence_malformed", [`${LOCK} must be a schema-v2 storyboard lock`]);
  if (!transcriptEvidence || typeof transcriptEvidence !== "object" || (!Array.isArray(transcriptEvidence.segments) && typeof transcriptEvidence.text !== "string")) throw new EvidenceError("evidence_malformed", [`${TRANSCRIPT} must contain transcript text or segments`]);
  const source = ctx.readText(DATA);
  const episodeMatches = [...source.matchAll(/\bEP\d{3,}\b/gi)].map((match) => match[0].toUpperCase());
  if (episodeMatches.length && episodeMatches.some((episode) => episode !== ctx.episode)) throw new EvidenceError("evidence_episode_mismatch", [`${DATA} contains an episode identity other than ${ctx.episode}`]);
  const fps = Number.isFinite(Number(renderInput.fps)) ? Number(renderInput.fps) : undefined;
  return { storyboard, census, music, sfx, transcript, ...(fps === undefined ? {} : { fps }) };
}
