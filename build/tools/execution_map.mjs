import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {validate as validateSchema} from "./lib/schema_check.mjs";
import {validateNarrationAlignment} from "./lib/narration_alignment.mjs";

const TIMING_STAGE_IDS = new Set(Array.from({length: 10}, (_, index) => `P${String(index + 3).padStart(2, "0")}`));
const stable = value => Array.isArray(value) ? `[${value.map(stable).join(",")}]` : value && typeof value === "object" ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}` : JSON.stringify(value);
const fail = (message, code = "SCHEMA_MISMATCH") => Object.assign(new Error(message), {code});

export function validateExecutionMap(map) {
  const errors = validateSchema(map, JSON.parse(fs.readFileSync(new URL("../schemas/ExecutionMapV4.schema.json", import.meta.url), "utf8")));
  const ids = Array.from({length: 14}, (_, index) => `P${String(index).padStart(2, "0")}`);
  if (JSON.stringify(map?.stages?.map(stage => stage.id)) !== JSON.stringify(ids)) errors.push("production map must list P00 through P13 exactly once in order");
  if (JSON.stringify(map?.phases?.map(phase => [phase.id, phase.steps])) !== JSON.stringify(ids.map(id => [id, [id]]))) errors.push("phases must be singleton P00-P13 projections");
  for (let index = 0; index < 14; index += 1) {
    const id = ids[index], stage = map?.stages?.[index];
    if (!stage) continue;
    const expectedRequires = index ? [ids[index - 1]] : [];
    if (JSON.stringify(stage.requires) !== JSON.stringify(expectedRequires) || stage.next !== (ids[index + 1] ?? null)) errors.push(`${id} dependency chain is invalid`);
    if (stage.stageRunnerName !== id || stage.script !== id.toLowerCase() || stage.gate?.validator !== `validate${id}` || stage.gate?.mode !== "enforce") errors.push(`${id} route or gate binding is invalid`);
    if (stage.executable !== `build/tools/${path.basename(stage.executable || "")}` || !fs.existsSync(path.resolve(process.cwd(), stage.executable || ""))) errors.push(`${id} executable is missing or unsafe`);
    if (JSON.stringify(stage.evidence) !== JSON.stringify([`build/runtime/pipeline/EP###/receipts/${id}.json`])) errors.push(`${id} evidence path is invalid`);
  }
  if (map?.concurrency?.sideStages?.length) errors.push("P production does not permit side stages");
  return {valid: errors.length === 0, errors};
}

export function loadExecutionMap(root = process.cwd()) {
  const filename = path.join(path.resolve(root), "production", "EXECUTION_MAP.json");
  let value;
  try { value = JSON.parse(fs.readFileSync(filename, "utf8")); }
  catch (error) { throw fail(`execution map is missing or invalid: ${error.message}`); }
  const checked = validateExecutionMapAtRoot(value, root);
  if (!checked.valid) throw fail(`execution map is malformed: ${checked.errors.join("; ")}`);
  return value;
}

function validateExecutionMapAtRoot(map, root) {
  const schemaErrors = validateSchema(map, JSON.parse(fs.readFileSync(new URL("../schemas/ExecutionMapV4.schema.json", import.meta.url), "utf8")));
  const ids = Array.from({length: 14}, (_, index) => `P${String(index).padStart(2, "0")}`);
  if (JSON.stringify(map?.stages?.map(stage => stage.id)) !== JSON.stringify(ids)) schemaErrors.push("production map must list P00 through P13 exactly once in order");
  if (JSON.stringify(map?.phases?.map(phase => [phase.id, phase.steps])) !== JSON.stringify(ids.map(id => [id, [id]]))) schemaErrors.push("phases must be singleton P00-P13 projections");
  for (let index = 0; index < 14; index += 1) {
    const id = ids[index], stage = map?.stages?.[index]; if (!stage) continue;
    if (JSON.stringify(stage.requires) !== JSON.stringify(index ? [ids[index - 1]] : []) || stage.next !== (ids[index + 1] ?? null)) schemaErrors.push(`${id} dependency chain is invalid`);
    if (stage.stageRunnerName !== id || stage.script !== id.toLowerCase() || stage.gate?.validator !== `validate${id}` || stage.gate?.mode !== "enforce") schemaErrors.push(`${id} route or gate binding is invalid`);
    const executable = path.resolve(root, stage.executable || ""); if (!executable.startsWith(`${path.resolve(root)}${path.sep}`) || !fs.existsSync(executable)) schemaErrors.push(`${id} executable is missing or unsafe`);
    if (JSON.stringify(stage.evidence) !== JSON.stringify([`build/runtime/pipeline/EP###/receipts/${id}.json`])) schemaErrors.push(`${id} evidence path is invalid`);
  }
  if (map?.concurrency?.sideStages?.length) schemaErrors.push("P production does not permit side stages");
  return {valid: schemaErrors.length === 0, errors: schemaErrors};
}

export function assertStagePrerequisites({map, stageId, evidence} = {}) {
  if (!map || !Array.isArray(map.stages)) throw fail("map.stages is required", "MISSING_FIELD");
  const id = String(stageId || "").trim(), stage = map.stages.find(row => row?.id === id);
  if (!stage) throw fail(`unknown execution-map stage: ${id || "(missing)"}`, id ? "SCHEMA_MISMATCH" : "MISSING_FIELD");
  const supplied = evidence && typeof evidence === "object" ? evidence : {};
  for (const prerequisite of stage.requires) if (supplied[prerequisite] == null || supplied[prerequisite] === false) throw Object.assign(fail(`${id} requires completed prerequisite ${prerequisite}`, "MISSING_FIELD"), {prerequisite});
  if (TIMING_STAGE_IDS.has(id)) {
    const alignment = supplied.narrationAlignment ?? supplied.alignment;
    if (!alignment || typeof alignment !== "object") throw fail(`${id} requires current NarrationAlignmentV1 before dispatch`, "MISSING_FIELD");
    const artifact = alignment.artifact ?? alignment, validation = validateNarrationAlignment(artifact);
    if (!validation.valid) throw Object.assign(fail(`NarrationAlignmentV1 is invalid: ${validation.errors.join("; ")}`), {details: validation.errors});
    const expectedHash = crypto.createHash("sha256").update(stable(artifact)).digest("hex"), frontier = alignment.wordFrontier;
    if (alignment.alignmentHash !== expectedHash || alignment.inputFingerprint !== artifact.provenance.inputFingerprint || frontier?.wordCount !== artifact.words.length || frontier?.firstWordId !== artifact.words[0]?.wordId || frontier?.lastWordId !== artifact.words.at(-1)?.wordId) throw fail("NarrationAlignmentV1 hash, input fingerprint, or complete word frontier is stale", "STALE_CHECKPOINT");
  }
  return stage;
}
