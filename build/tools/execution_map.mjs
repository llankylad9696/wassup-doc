import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {validateNarrationAlignment} from "./lib/narration_alignment.mjs";

const TIMING_STAGE_IDS = new Set(["S06", "S07", "S08", "S09", "S19", "S20"]);
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

export function loadExecutionMap(root = process.cwd()) {
  const filename = path.join(path.resolve(root), "production", "EXECUTION_MAP.json");
  let value;
  try { value = JSON.parse(fs.readFileSync(filename, "utf8")); }
  catch (error) { throw Object.assign(new Error(`execution map is missing or invalid: ${error.message}`), {code: "SCHEMA_MISMATCH"}); }
  if (!value || !Array.isArray(value.stages) || !value.stages.length)
    throw Object.assign(new Error("execution map must contain a non-empty stages array"), {code: "SCHEMA_MISMATCH"});
  const workerConfigFile = path.join(path.resolve(root), "build", "config", "worker_orchestration.json");
  try {
    const workerConfig = JSON.parse(fs.readFileSync(workerConfigFile, "utf8"));
    const declared = Object.values(workerConfig.stagePrerequisites || {})
      .filter(group => group?.requiresNarrationAlignment === true)
      .flatMap(group => Array.isArray(group.stages) ? group.stages : []);
    for (const stage of value.stages) if (TIMING_STAGE_IDS.has(stage?.id) || declared.includes(stage?.id)) stage.requiresNarrationAlignment = true;
  } catch (error) {
    if (fs.existsSync(workerConfigFile)) throw Object.assign(new Error(`worker orchestration config is invalid: ${error.message}`), {code: "SCHEMA_MISMATCH"});
    for (const stage of value.stages) if (TIMING_STAGE_IDS.has(stage?.id)) stage.requiresNarrationAlignment = true;
  }
  return value;
}

/** Fail closed when the declared stage order or its word-timing evidence is incomplete. */
export function assertStagePrerequisites({map, stageId, evidence} = {}) {
  if (!map || !Array.isArray(map.stages)) throw Object.assign(new Error("map.stages is required"), {code: "MISSING_FIELD"});
  const id = String(stageId || "").trim();
  const stage = map.stages.find(row => row?.id === id);
  if (!stage) throw Object.assign(new Error(`unknown execution-map stage: ${id || "(missing)"}`), {code: id ? "SCHEMA_MISMATCH" : "MISSING_FIELD"});
  const supplied = evidence && typeof evidence === "object" ? evidence : {};
  for (const prerequisite of stage.requires || []) {
    const declared = String(prerequisite || "");
    const requiredId = declared.match(/^S\d{2}/)?.[0] || declared;
    if (!requiredId) throw Object.assign(new Error(`${id} has an invalid prerequisite declaration`), {code: "SCHEMA_MISMATCH"});
    const hasEvidence = (Object.hasOwn(supplied, requiredId) && supplied[requiredId] != null && supplied[requiredId] !== false)
      || (requiredId !== declared && Object.hasOwn(supplied, declared) && supplied[declared] != null && supplied[declared] !== false);
    if (!hasEvidence) throw Object.assign(new Error(`${id} requires completed prerequisite ${requiredId}`), {code: "MISSING_FIELD", prerequisite: requiredId});
  }
  if (TIMING_STAGE_IDS.has(id) || stage.requiresNarrationAlignment === true) {
    const alignment = supplied.narrationAlignment ?? supplied.alignment;
    if (!alignment || typeof alignment !== "object") throw Object.assign(new Error(`${id} requires current NarrationAlignmentV1 before dispatch`), {code: "MISSING_FIELD"});
    const artifact = alignment.artifact ?? alignment;
    const validation = validateNarrationAlignment(artifact);
    if (!validation.valid) throw Object.assign(new Error(`NarrationAlignmentV1 is invalid: ${validation.errors.join("; ")}`), {code: "SCHEMA_MISMATCH", details: validation.errors});
    const hash = alignment.alignmentHash;
    const frontier = alignment.wordFrontier;
    const expectedHash = crypto.createHash("sha256").update(stable(artifact)).digest("hex");
    const expectedFrontier = {firstWordId: artifact.words[0]?.wordId, lastWordId: artifact.words.at(-1)?.wordId, wordCount: artifact.words.length};
    if (!/^[a-f0-9]{64}$/i.test(String(hash || "")) || !frontier
        || typeof frontier.firstWordId !== "string" || typeof frontier.lastWordId !== "string"
        || !Number.isSafeInteger(frontier.wordCount))
      throw Object.assign(new Error("NarrationAlignmentV1 hash and complete word frontier are required"), {code: "MISSING_FIELD"});
    if (hash.toLowerCase() !== expectedHash || alignment.inputFingerprint !== artifact.provenance.inputFingerprint
        || frontier.firstWordId !== expectedFrontier.firstWordId || frontier.lastWordId !== expectedFrontier.lastWordId
        || frontier.wordCount !== expectedFrontier.wordCount)
      throw Object.assign(new Error("NarrationAlignmentV1 hash, input fingerprint, or word frontier is stale"), {code: "STALE_CHECKPOINT"});
  }
  return stage;
}
