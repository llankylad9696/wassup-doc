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
