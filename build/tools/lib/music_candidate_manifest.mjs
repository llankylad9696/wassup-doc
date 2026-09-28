import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const text = value => String(value ?? "").trim();
const canonical = value => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
};
const digest = value => crypto.createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");

export function musicProducerRunIds(manifest = {}) {
  return [...new Set([manifest?.producerRunId, ...(Array.isArray(manifest?.resumedByRunIds) ? manifest.resumedByRunIds : [])]
    .map(text).filter(Boolean))].sort();
}

export function musicGenerationContractSha256({episode, planSha256, requestedCandidatesPerCue, cues = []} = {}) {
  const requested = Number(requestedCandidatesPerCue);
  if (!text(episode) || !/^[a-f0-9]{64}$/i.test(text(planSha256)) || !Number.isInteger(requested) || requested < 1 || !Array.isArray(cues)) {
    throw new Error("music generation contract is incomplete");
  }
  const rows = cues.map(row => ({id: text(row?.id), prompt: text(row?.prompt)}));
  if (rows.some(row => !row.id || !row.prompt)) throw new Error("music generation contract cue identity is incomplete");
  return digest({schemaVersion: 1, episode: text(episode).toUpperCase(), planSha256: text(planSha256).toLowerCase(), requestedCandidatesPerCue: requested, cues: rows});
}

function candidateFileErrors(root, cueId, row) {
  const errors = [];
  const relative = text(row?.file).replaceAll("\\", "/");
  const expected = text(row?.fileSha256).toLowerCase();
  if (!text(row?.candidateId)) errors.push(`${cueId}: candidate id is missing`);
  if (!Number.isInteger(Number(row?.requestIndex)) || Number(row.requestIndex) < 1) errors.push(`${cueId}/${row?.candidateId || "unknown"}: requestIndex is invalid`);
  if (!Number.isInteger(Number(row?.outputIndex)) || Number(row.outputIndex) < 1) errors.push(`${cueId}/${row?.candidateId || "unknown"}: outputIndex is invalid`);
  if (!relative || !/^[a-f0-9]{64}$/.test(expected)) return [...errors, `${cueId}/${row?.candidateId || "unknown"}: file/fileSha256 is incomplete`];
  const base = path.resolve(root), file = path.resolve(root, relative);
  if (file !== base && !file.startsWith(`${base}${path.sep}`)) return [...errors, `${cueId}/${row.candidateId}: candidate file escapes the project`];
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return [...errors, `${cueId}/${row.candidateId}: candidate file is missing`];
  const actual = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  if (actual !== expected) errors.push(`${cueId}/${row.candidateId}: candidate file hash changed`);
  if (row.stems !== undefined && !Array.isArray(row.stems)) errors.push(`${cueId}/${row.candidateId}: provider stems must be an array`);
  const stemNames = new Set();
  for (const stem of Array.isArray(row.stems) ? row.stems : []) {
    const name = text(stem?.name), stemFile = text(stem?.file).replaceAll("\\", "/"), stemHash = text(stem?.fileSha256).toLowerCase();
    if (!name || stemNames.has(name) || stem.providerSupplied !== true || !stemFile || !/^[a-f0-9]{64}$/.test(stemHash)) { errors.push(`${cueId}/${row.candidateId}: provider stem name, provenance, or hash is invalid`); continue; }
    stemNames.add(name);
    const stemPath = path.resolve(root, stemFile);
    if (stemPath !== base && !stemPath.startsWith(`${base}${path.sep}`)) { errors.push(`${cueId}/${row.candidateId}/${name}: stem path escapes the project`); continue; }
    if (!fs.existsSync(stemPath) || !fs.statSync(stemPath).isFile()) { errors.push(`${cueId}/${row.candidateId}/${name}: provider stem file is missing`); continue; }
    const stemActual = crypto.createHash("sha256").update(fs.readFileSync(stemPath)).digest("hex");
    if (stemActual !== stemHash) errors.push(`${cueId}/${row.candidateId}/${name}: provider stem hash changed`);
  }
  return errors;
}

export function validateMusicCandidateManifest({
  root = process.cwd(),
  manifest,
  episode,
  planSha256,
  generationContractSha256,
  requestedCandidatesPerCue,
  generatedCueIds = [],
  requireComplete = true,
} = {}) {
  const errors = [];
  const requested = Number(requestedCandidatesPerCue);
  if (!manifest || Number(manifest.schemaVersion) !== 2) errors.push("candidate manifest schemaVersion must be 2");
  if (text(manifest?.episode).toUpperCase() !== text(episode).toUpperCase()) errors.push("candidate manifest episode is stale");
  if (text(manifest?.planSha256).toLowerCase() !== text(planSha256).toLowerCase()) errors.push("candidate manifest plan hash is stale");
  if (!/^[a-f0-9]{64}$/i.test(text(generationContractSha256)) || text(manifest?.generationContractSha256).toLowerCase() !== text(generationContractSha256).toLowerCase()) errors.push("candidate manifest generation contract is stale");
  if (!Number.isInteger(requested) || requested < 1 || Number(manifest?.requestedCandidatesPerCue) !== requested) errors.push("candidate manifest request count is stale");
  const producerRunIds = musicProducerRunIds(manifest);
  if (!producerRunIds.length || !text(manifest?.producerRunId)) errors.push("candidate manifest producer run identity is missing");
  if (requireComplete && manifest?.status !== "complete") errors.push("candidate manifest generation is incomplete");
  const groups = Array.isArray(manifest?.candidates) ? manifest.candidates : [];
  const expectedCueIds = [...new Set((generatedCueIds || []).map(text).filter(Boolean))].sort();
  const observedCueIds = groups.map(row => text(row?.cueId)).filter(Boolean).sort();
  if (JSON.stringify(expectedCueIds) !== JSON.stringify(observedCueIds)) errors.push("candidate manifest cue set is incomplete or duplicated");
  const candidateIds = new Set();
  for (const group of groups) {
    const cueId = text(group?.cueId) || "unknown-cue";
    const rows = Array.isArray(group?.candidates) ? group.candidates : [];
    const completed = new Set((Array.isArray(group?.completedRequestIndexes) ? group.completedRequestIndexes : []).map(Number).filter(Number.isInteger));
    for (let index = 1; index <= requested; index += 1) {
      const indexRows = rows.filter(row => Number(row?.requestIndex) === index);
      if (!completed.has(index) || !indexRows.length) errors.push(`${cueId}: generation request ${index} is incomplete`);
    }
    for (const row of rows) {
      const candidateId = text(row?.candidateId);
      if (candidateIds.has(candidateId)) errors.push(`${cueId}: duplicate candidate id ${candidateId}`);
      candidateIds.add(candidateId);
      errors.push(...candidateFileErrors(root, cueId, row));
    }
  }
  return {ok: errors.length === 0, errors: [...new Set(errors)], producerRunIds};
}

/** Bind a complete per-candidate audition set and preserve explicit human selection. */
export function compareMusicCandidates({candidateRows = [], auditions = [], pick = null, automaticWinnerSelectionAllowed = false, scoreFields = []} = {}) {
  const errors = [], byId = new Map();
  for (const audition of auditions) {
    const id = text(audition?.candidateId);
    if (!id || byId.has(id)) errors.push(`candidate audition id is missing or duplicated: ${id || "unknown"}`);
    else byId.set(id, audition);
  }
  for (const candidate of candidateRows) {
    const audition = byId.get(text(candidate?.candidateId));
    if (!audition || audition.auditioned !== true || String(audition.observedMusic || "").trim().length < 40 || String(audition.reason || "").trim().length < 30) {
      errors.push(`${candidate?.candidateId || "unknown"}: complete audition, concrete observation, and substantive candidate-specific reason required`);
      continue;
    }
    if (audition.fileSha256 !== candidate.fileSha256) errors.push(`${candidate.candidateId}: audition is not bound to the candidate audio hash`);
    for (const field of scoreFields) {
      const score = Number(audition.scorecard?.[field]);
      if (!Number.isFinite(score) || score < 0 || score > 10) errors.push(`${candidate.candidateId}: audition scorecard.${field} must be 0-10`);
    }
  }
  if (byId.size !== candidateRows.length || candidateRows.some(row => !byId.has(text(row?.candidateId)))) errors.push("every current music candidate must be auditioned exactly once");
  let selected = text(pick) || null;
  if (selected && !candidateRows.some(row => text(row?.candidateId) === selected)) errors.push("explicit music pick is not in the current candidate batch");
  if (!selected && automaticWinnerSelectionAllowed && candidateRows.length && scoreFields.length) {
    selected = [...candidateRows].sort((left, right) => {
      const average = row => scoreFields.reduce((sum, field) => sum + Number(byId.get(text(row.candidateId))?.scorecard?.[field] || 0), 0) / scoreFields.length;
      return average(right) - average(left) || text(left.candidateId).localeCompare(text(right.candidateId));
    })[0].candidateId;
  }
  const rejected = candidateRows.filter(row => text(row.candidateId) !== selected).map(candidate => {
    const audition = byId.get(text(candidate.candidateId)) || {};
    const failedDimension = scoreFields.map(field => [field, Number(audition.scorecard?.[field])]).filter(([, score]) => Number.isFinite(score)).sort((a, b) => a[1] - b[1])[0]?.[0] || "comparative-fit";
    return {candidateId: candidate.candidateId, failedDimension, note: String(audition.reason || "Audition evidence unavailable.").slice(0, 300)};
  });
  return {ok: errors.length === 0, errors: [...new Set(errors)], pick: selected, auditions, rejected};
}

/** Record a cue's rights basis at the music-selection boundary, including non-generated modes. */
export function musicCueRightsRecord(cue = {}, pick = null) {
  const mode = text(cue.mode), cueId = text(cue.id);
  if (!cueId) throw new Error("music cue rights record requires a cue id");
  if (mode === "suno-generated") {
    if (!pick?.candidateId) throw new Error(`${cueId}: selected generated cue has no candidate rights record`);
    const rights = {basis:"generated",provider:pick.provider||null,model:pick.model||null,generatedAt:pick.generatedAt||null,requestId:pick.requestId||pick.taskId||null};
    if(!rights.provider||!rights.model||!rights.generatedAt||!rights.requestId)throw new Error(`${cueId}: generated music rights provenance is incomplete`);
    return {cueId,mode,candidateId:pick.candidateId,rights,provenance:{...rights,sourceCandidate:pick.candidateId,prompt:pick.prompt||null,reason:pick.generationProvenanceReason||pick.modelReason||(!pick.generatedAt?"candidate generation record did not expose generatedAt":null)}};
  }
  if (mode === "owned-library") {
    if(String(cue.rightsEvidence||"").trim().length<12)throw new Error(`${cueId}: owned music rights evidence is missing`);
    return {cueId,mode,rights:{basis:"owned-library",evidence:cue.rightsEvidence,file:cue.file||null,fileSha256:cue.fileSha256||null}};
  }
  if (mode === "silence") {
    if(String(cue.reason||"").trim().length<12)throw new Error(`${cueId}: intentional-silence reason is missing`);
    return {cueId,mode,rights:{basis:"intentional-silence",reason:cue.reason}};
  }
  throw new Error(`${cueId}: music cue mode ${mode || "(missing)"} has no registered rights basis`);
}
