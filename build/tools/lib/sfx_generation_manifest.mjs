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

export function sfxProducerRunIds(manifest = {}) {
  return [...new Set([manifest?.producerRunId, ...(Array.isArray(manifest?.resumedByRunIds) ? manifest.resumedByRunIds : [])]
    .map(text).filter(Boolean))].sort();
}

export function normalizedSfxCue(cue = {}) {
  const durationRaw = Number(cue.durationSeconds ?? 5);
  const promptInfluenceRaw = Number(cue.promptInfluence ?? 0.3);
  if (!text(cue.name) || text(cue.text).length < 15 || !Number.isFinite(durationRaw) || !Number.isFinite(promptInfluenceRaw)) throw new Error("SFX cue generation contract is incomplete");
  return {
    name: text(cue.name),
    text: text(cue.text),
    durationSeconds: Math.max(1, Math.min(22, durationRaw)),
    promptInfluence: promptInfluenceRaw,
    startSec: Number(cue.startSec),
    volume: Number(cue.volume),
    beatId: text(cue.beatId),
    priorMissEvidence: Array.isArray(cue.priorMissEvidence) ? cue.priorMissEvidence : [],
    loop: false,
    modelId: "eleven_text_to_sound_v2",
  };
}

export function sfxGenerationContractSha256({episode, planSha256, cues = []} = {}) {
  if (!/^EP\d{3}$/i.test(text(episode)) || !/^[a-f0-9]{64}$/i.test(text(planSha256)) || !Array.isArray(cues)) throw new Error("SFX generation contract is incomplete");
  return digest({schemaVersion: 1, episode: text(episode).toUpperCase(), planSha256: text(planSha256).toLowerCase(), cues: cues.map(normalizedSfxCue)});
}

export function sfxCueContractSha256(cue) {
  return digest({schemaVersion: 1, cue: normalizedSfxCue(cue)});
}

function fileErrors(root, row) {
  const name = text(row?.name) || "unknown-cue";
  const relative = text(row?.file).replaceAll("\\", "/");
  const expected = text(row?.fileSha256).toLowerCase();
  if (!relative || !/^[a-f0-9]{64}$/.test(expected)) return [`${name}: file/fileSha256 is incomplete`];
  const base = path.resolve(root), file = path.resolve(root, relative);
  if (file !== base && !file.startsWith(`${base}${path.sep}`)) return [`${name}: generated file escapes the project`];
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return [`${name}: generated file is missing`];
  const actual = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  return actual === expected ? [] : [`${name}: generated file hash changed`];
}

export function validateSfxGenerationManifest({root = process.cwd(), manifest, episode, planSha256, generationContractSha256, cues = [], requireComplete = true} = {}) {
  const errors = [];
  if (!manifest || Number(manifest.schemaVersion) !== 2) errors.push("SFX manifest schemaVersion must be 2");
  if (text(manifest?.episode).toUpperCase() !== text(episode).toUpperCase()) errors.push("SFX manifest episode is stale");
  if (text(manifest?.planSha256).toLowerCase() !== text(planSha256).toLowerCase()) errors.push("SFX manifest plan hash is stale");
  if (!/^[a-f0-9]{64}$/i.test(text(generationContractSha256)) || text(manifest?.generationContractSha256).toLowerCase() !== text(generationContractSha256).toLowerCase()) errors.push("SFX generation contract is stale");
  const producerRunIds = sfxProducerRunIds(manifest);
  if (!producerRunIds.length || !text(manifest?.producerRunId)) errors.push("SFX producer run identity is missing");
  if (requireComplete && manifest?.status !== "complete") errors.push("SFX generation is incomplete");
  const expected = new Map(cues.map(cue => [text(cue.name), sfxCueContractSha256(cue)]));
  const rows = Array.isArray(manifest?.cues) ? manifest.cues : [];
  const observed = rows.map(row => text(row?.name)).filter(Boolean);
  if (new Set(observed).size !== observed.length) errors.push("SFX manifest contains duplicate cue names");
  if (JSON.stringify([...expected.keys()].sort()) !== JSON.stringify([...observed].sort())) errors.push("SFX manifest cue set is incomplete or foreign");
  for (const row of rows) {
    const name = text(row?.name);
    if (text(row?.cueContractSha256).toLowerCase() !== text(expected.get(name)).toLowerCase()) errors.push(`${name || "unknown-cue"}: cue generation contract is stale`);
    errors.push(...fileErrors(root, row));
  }
  return {ok: errors.length === 0, errors: [...new Set(errors)], producerRunIds};
}
