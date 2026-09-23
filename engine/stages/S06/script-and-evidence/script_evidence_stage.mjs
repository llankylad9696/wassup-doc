import { createHash } from "node:crypto";

import { STAGE_STATUS } from "../../../contracts/stage_contract.mjs";
import { validateExactHeadBinding } from "../../../guards/artifact_binding.mjs";
import { SCRIPT_EVIDENCE_SCHEMA_VERSION, validateScriptEvidenceInput, validateScriptEvidenceOutput } from "./script_evidence_contract.mjs";

function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}
function digest(value) { return createHash("sha256").update(stable(value)).digest("hex"); }
function blocked(input, reason, errors) { return { schemaVersion: SCRIPT_EVIDENCE_SCHEMA_VERSION, stageId: "S06", status: STAGE_STATUS.BLOCKED, reason, exactHead: input.actualHead, errors, outputHash: digest({ stageId: "S06", status: STAGE_STATUS.BLOCKED, reason, errors }) }; }
function normalizeSource(source, index) {
  return { sourceId: String(source.sourceId ?? source.id ?? `source-${index + 1}`), title: String(source.title ?? ""), locator: String(source.locator ?? source.url ?? source.uri ?? ""), retrievedAt: source.retrievedAt ?? null, rights: source.rights ?? null };
}

/** Bind authored script claims to explicit source records and transcript timing. */
export function buildScriptEvidence(input = {}) {
  const shape = validateScriptEvidenceInput(input);
  if (!shape.valid) return blocked(input, "invalid_input", shape.errors);
  const head = validateExactHeadBinding({ expectedHead: input.expectedHead, actualHead: input.actualHead });
  if (!head.valid) return blocked(input, "exact_head_mismatch", head.errors);
  const sources = shape.sources.map(normalizeSource);
  const sourceIds = new Set();
  const sourceErrors = [];
  for (const [index, source] of sources.entries()) {
    if (sourceIds.has(source.sourceId)) sourceErrors.push(`sources[${index}] duplicates sourceId ${source.sourceId}`);
    sourceIds.add(source.sourceId);
    if (!source.title.trim()) sourceErrors.push(`sources[${index}].title is required`);
    if (!/^https?:\/\//i.test(source.locator)) sourceErrors.push(`sources[${index}].locator must be an explicit http(s) locator`);
  }
  if (sourceErrors.length) return blocked(input, "invalid_sources", sourceErrors);
  const claims = shape.claims.map((claim, index) => ({
    claimId: String(claim.claimId ?? claim.id ?? `claim-${index + 1}`),
    text: String(claim.text ?? claim.claim ?? "").trim(),
    sourceIds: Array.isArray(claim.sourceIds ?? claim.sources) ? [...(claim.sourceIds ?? claim.sources)].map(String).sort() : [],
    beatId: claim.beatId ?? null
  }));
  const claimErrors = [];
  const claimIds = new Set();
  for (const [index, claim] of claims.entries()) {
    if (claimIds.has(claim.claimId)) claimErrors.push(`claims[${index}] duplicates claimId ${claim.claimId}`);
    claimIds.add(claim.claimId);
    if (!claim.text) claimErrors.push(`claims[${index}].text is required`);
    if (claim.sourceIds.length === 0) claimErrors.push(`claims[${index}] must cite at least one source`);
    for (const sourceId of claim.sourceIds) if (!sourceIds.has(sourceId)) claimErrors.push(`claims[${index}] cites unknown source ${sourceId}`);
  }
  if (claimErrors.length) return blocked(input, "unbound_claims", claimErrors);
  const transcript = shape.transcript.transcript;
  const beats = Array.isArray(input.beats) && input.beats.length ? input.beats.map((beat, index) => ({
    beatId: String(beat.beatId ?? beat.id ?? `beat-${index + 1}`), startMs: beat.startMs, endMs: beat.endMs, text: String(beat.text ?? "").trim(), claimIds: Array.isArray(beat.claimIds) ? [...beat.claimIds].map(String).sort() : []
  })) : transcript.segments.map((segment, index) => ({ beatId: `beat-${index + 1}`, startMs: segment.startMs, endMs: segment.endMs, text: segment.text.trim(), claimIds: [] }));
  const beatErrors = [];
  for (const [index, beat] of beats.entries()) {
    if (!Number.isFinite(beat.startMs) || !Number.isFinite(beat.endMs) || beat.endMs <= beat.startMs) beatErrors.push(`beats[${index}] has invalid timing`);
    if (!beat.text) beatErrors.push(`beats[${index}].text is required`);
    for (const claimId of beat.claimIds) if (!claimIds.has(claimId)) beatErrors.push(`beats[${index}] cites unknown claim ${claimId}`);
  }
  if (beatErrors.length) return blocked(input, "invalid_beats", beatErrors);
  const scriptText = shape.script.text;
  const pronunciationList = Array.isArray(input.pronunciations) ? input.pronunciations.map((item) => ({ term: String(item.term ?? ""), pronunciation: String(item.pronunciation ?? ""), source: item.source ?? null })).sort((a, b) => a.term.localeCompare(b.term)) : [];
  if (pronunciationList.some((item) => !item.term || !item.pronunciation)) return blocked(input, "invalid_pronunciations", ["each pronunciation requires term and pronunciation"]);
  const artifacts = {
    script: { path: `scripts/${input.episodeIdentity}/script.md`, content: scriptText, sha256: digest(scriptText) },
    narration: { path: `scripts/${input.episodeIdentity}/narration.txt`, content: scriptText, sha256: digest(scriptText) },
    beats: { path: `scripts/${input.episodeIdentity}/beats.json`, content: beats, sha256: digest(beats) },
    sources: { path: `scripts/${input.episodeIdentity}/sources.json`, content: sources, sha256: digest(sources) },
    pronunciations: { path: `scripts/${input.episodeIdentity}/pronunciations.json`, content: pronunciationList, sha256: digest(pronunciationList) }
  };
  const output = {
    schemaVersion: SCRIPT_EVIDENCE_SCHEMA_VERSION,
    stageId: "S06",
    status: STAGE_STATUS.SUCCEEDED,
    runIdentity: input.runIdentity,
    projectIdentity: input.projectIdentity,
    episodeIdentity: input.episodeIdentity,
    exactHead: input.actualHead.toLowerCase(),
    transcriptHash: shape.transcript.transcriptHash ?? digest(transcript),
    claims,
    artifacts,
    scriptHash: artifacts.script.sha256,
    narrationHash: artifacts.narration.sha256,
    beatsHash: artifacts.beats.sha256,
    sourcesHash: artifacts.sources.sha256,
    pronunciationsHash: artifacts.pronunciations.sha256,
    outputTargets: Object.values(artifacts).map((artifact) => artifact.path),
    errors: []
  };
  const validity = validateScriptEvidenceOutput(output);
  if (!validity.valid) return blocked(input, "invalid_output", validity.errors);
  return { ...output, outputHash: digest(output) };
}

export const runScriptAndEvidence = buildScriptEvidence;
export const executeScriptEvidence = buildScriptEvidence;
