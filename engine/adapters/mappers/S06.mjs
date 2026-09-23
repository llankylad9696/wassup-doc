import { EvidenceError, secToMs } from "../evidence_context.mjs";

const SCRIPT = "scripts/EP###/script.md";
const NARRATION = "scripts/EP###/narration.txt";
const BEATS = "scripts/EP###/beats.json";
const SOURCES = "scripts/EP###/sources.json";
const PRONUNCIATIONS = "scripts/EP###/pronunciations.json";

function prior(ctx, stageId) {
  const value = ctx.prior?.[stageId];
  if (!value || typeof value !== "object") throw new EvidenceError("prior_stage_missing", [`ctx.prior.${stageId} is required for S06`]);
  if (value.status !== "succeeded") throw new EvidenceError("prior_stage_blocked", [`ctx.prior.${stageId} has status ${value.status ?? "missing"}`]);
  return value;
}

export function mapInput(ctx) {
  const transcript = prior(ctx, "S05");
  const scriptText = ctx.readText(SCRIPT);
  const narrationText = ctx.readText(NARRATION);
  if (!scriptText.trim() || scriptText !== narrationText) throw new EvidenceError("evidence_inconsistent", [`${SCRIPT} and ${NARRATION} must contain identical non-empty narration`]);
  const beatsDoc = ctx.readJson(BEATS);
  const sourcesDoc = ctx.readJson(SOURCES);
  const pronunciationDoc = ctx.readJson(PRONUNCIATIONS);
  ctx.requireEpisode(beatsDoc.episode, BEATS);
  ctx.requireEpisode(sourcesDoc.episode, SOURCES);
  if (!Array.isArray(beatsDoc.beats) || beatsDoc.beats.length === 0) throw new EvidenceError("evidence_malformed", [`${BEATS} beats must be a non-empty array`]);
  if (!Array.isArray(sourcesDoc.sources) || sourcesDoc.sources.length === 0) throw new EvidenceError("evidence_malformed", [`${SOURCES} sources must be a non-empty array`]);
  if (!Array.isArray(pronunciationDoc.entries)) throw new EvidenceError("evidence_malformed", [`${PRONUNCIATIONS} entries must be an array`]);

  const sourceIds = new Set(sourcesDoc.sources.map((source) => String(source.id ?? "")));
  let cursorMs = 0;
  const claims = [];
  const beats = beatsDoc.beats.map((beat, index) => {
    const beatId = String(beat.id ?? "");
    const sourceIdList = Array.isArray(beat.sourceIds) ? beat.sourceIds.map(String) : [];
    if (!beatId || !beat.narration || !Number.isFinite(beat.approxDurationSec) || beat.approxDurationSec <= 0 || sourceIdList.length === 0) {
      throw new EvidenceError("evidence_malformed", [`${BEATS} beats[${index}] requires id, narration, positive approxDurationSec and sourceIds`]);
    }
    const unknown = sourceIdList.filter((id) => !sourceIds.has(id));
    if (unknown.length) throw new EvidenceError("evidence_inconsistent", [`${BEATS} beats[${index}] cites unknown sources: ${unknown.join(", ")}`]);
    const startMs = cursorMs;
    const endMs = startMs + secToMs(beat.approxDurationSec);
    cursorMs = endMs;
    claims.push({ claimId: beatId, text: String(beat.narration).trim(), sourceIds: sourceIdList, beatId });
    return { beatId, startMs, endMs, text: String(beat.narration).trim(), claimIds: [beatId] };
  });
  const sources = sourcesDoc.sources.map((source, index) => ({
    sourceId: String(source.id ?? ""),
    title: String(source.title ?? ""),
    locator: String(source.url ?? ""),
    retrievedAt: source.accessedAt ?? null,
    rights: source.rights ?? null,
    index
  }));
  const pronunciations = pronunciationDoc.entries.map((entry) => ({ term: String(entry.term ?? ""), pronunciation: String(entry.ipaOrPhonetic ?? ""), source: entry.note ?? null }));
  return { transcript, script: { text: scriptText }, claims, sources, beats, pronunciations };
}
