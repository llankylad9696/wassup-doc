import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {loadExecutionMap} from "../execution_map.mjs";
import {assertNarrationTimingSource} from "./narration_alignment.mjs";
import {validateNarrationAlignment} from "./narration_alignment.mjs";

const HASH = /^[a-f0-9]{64}$/i;
const EPISODE = /^EP\d{3}$/;
const TIMING_STAGES = new Set(Array.from({length:10},(_,index)=>`P${String(index+3).padStart(2,"0")}`));
const typedError = (code, message, details) => Object.assign(new Error(message), {code, ...(details ? {details} : {})});
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

function wordFrontier(alignment) {
  const words = alignment.words;
  return {firstWordId: words[0].wordId, lastWordId: words.at(-1).wordId, wordCount: words.length};
}

/** Load and validate the retained S05 word alignment and bind its canonical content hash. */
export function requireWordAlignment({root = process.cwd(), episode} = {}) {
  if (typeof episode !== "string" || !EPISODE.test(episode.toUpperCase())) throw typedError("MISSING_FIELD", "episode must match EP###");
  let artifact,receipt;
  try {
    const base=path.join(root,"build/runtime/pipeline",episode.toUpperCase()),pointer=JSON.parse(fs.readFileSync(path.join(base,"current.json"),"utf8"));
    if(pointer.episodeId!==episode.toUpperCase()||!pointer.runId)throw typedError("STALE_CHECKPOINT","current P pipeline pointer is stale");
    receipt=JSON.parse(fs.readFileSync(path.join(base,"receipts","P02.json"),"utf8"));
    if(receipt.episodeId!==pointer.episodeId||receipt.jobId!==pointer.jobId||receipt.runId!==pointer.runId||receipt.stageId!=="P02"||receipt.gate?.status!=="PASS")throw typedError("STALE_CHECKPOINT","P02 receipt is stale");
    const row=receipt.outputs?.find(output=>output.role==="narration-alignment");if(!row)throw typedError("MISSING_FIELD","P02 receipt lacks narration alignment");
    const file=path.resolve(root,row.path);if(!file.startsWith(`${path.resolve(root)}${path.sep}`))throw typedError("SCHEMA_MISMATCH","P02 alignment path escapes project root");
    const bytes=fs.readFileSync(file),hash=`sha256:${crypto.createHash("sha256").update(bytes).digest("hex")}`;if(hash!==row.sha256)throw typedError("STALE_CHECKPOINT","P02 alignment bytes differ from the current receipt");
    artifact=JSON.parse(bytes.toString("utf8"));const validation=validateNarrationAlignment(artifact,{episodeId:episode.toUpperCase()});if(!validation.valid)throw typedError("SCHEMA_MISMATCH",`P02 alignment is invalid: ${validation.errors.join("; ")}`);
  } catch (error) {
    if(["MISSING_FIELD","STALE_CHECKPOINT","SCHEMA_MISMATCH"].includes(error?.code))throw error;
    throw typedError(error?.code==="ENOENT"?"MISSING_FIELD":"SCHEMA_MISMATCH",error.message,error.details);
  }
  const alignmentHash = crypto.createHash("sha256").update(stable(artifact)).digest("hex");
  return {artifact, alignmentHash, inputFingerprint: artifact.provenance.inputFingerprint, wordFrontier: wordFrontier(artifact)};
}

/** Guard a timing-dependent execution-map stage with current word-level timing. */
export function timingStageGate({root = process.cwd(), episode, stageId} = {}) {
  const id = String(stageId || "").trim();
  if (!id) throw typedError("MISSING_FIELD", "stageId is required");
  if (!TIMING_STAGES.has(id)) throw typedError("SCHEMA_MISMATCH", `${id} is not a declared timing-dependent stage`);
  const alignment = requireWordAlignment({root, episode});
  const map = loadExecutionMap(root);
  const stage = map.stages.find(row => row.id === id);
  if (!stage) throw typedError("SCHEMA_MISMATCH", `stage ${id} is absent from the execution map`);
  return {stageId: id, ...alignment};
}

/** Validate the hash-bound P03 receipt that carries alignment identity and word coverage. */
export function validateRequirementDerivationReceipt(value) {
  const errors = [];
  const missing = field => errors.push({code: "MISSING_FIELD", field, message: `${field} is required`});
  const invalid = (field, message) => errors.push({code: "SCHEMA_MISMATCH", field, message});
  if (!value || typeof value !== "object" || Array.isArray(value)) return {valid: false, errors: [{code: "SCHEMA_MISMATCH", field: "$", message: "receipt must be an object"}]};
  const fields = ["schemaVersion", "episodeId", "alignmentHash", "inputFingerprint", "wordFrontier"];
  for (const field of fields) if (!Object.hasOwn(value, field)) missing(field);
  for (const field of Object.keys(value)) if (!fields.includes(field)) invalid(field, "unknown receipt field");
  if (value.schemaVersion !== 1) invalid("schemaVersion", "must be one");
  if (typeof value.episodeId !== "string" || !EPISODE.test(value.episodeId)) invalid("episodeId", "must match EP###");
  if (!HASH.test(String(value.alignmentHash || ""))) invalid("alignmentHash", "must be a SHA-256 hash");
  if (!HASH.test(String(value.inputFingerprint || ""))) invalid("inputFingerprint", "must be a SHA-256 hash");
  const frontier = value.wordFrontier;
  if (!frontier || typeof frontier !== "object" || Array.isArray(frontier)) missing("wordFrontier");
  else {
    for (const field of ["firstWordId", "lastWordId", "wordCount"]) if (!Object.hasOwn(frontier, field)) missing(`wordFrontier.${field}`);
    for (const field of Object.keys(frontier)) if (!["firstWordId", "lastWordId", "wordCount"].includes(field)) invalid(`wordFrontier.${field}`, "unknown frontier field");
    if (typeof frontier.firstWordId !== "string" || !/^w-\d{6}$/.test(frontier.firstWordId)) invalid("wordFrontier.firstWordId", "must be a word ID");
    if (typeof frontier.lastWordId !== "string" || !/^w-\d{6}$/.test(frontier.lastWordId)) invalid("wordFrontier.lastWordId", "must be a word ID");
    if (!Number.isSafeInteger(frontier.wordCount) || frontier.wordCount < 1) invalid("wordFrontier.wordCount", "must be a positive integer");
    if (typeof frontier.firstWordId === "string" && typeof frontier.lastWordId === "string" && frontier.firstWordId > frontier.lastWordId) invalid("wordFrontier", "must be ordered");
    if (Number.isSafeInteger(frontier.wordCount) && frontier.wordCount > 0
        && (frontier.firstWordId !== "w-000001" || frontier.lastWordId !== `w-${String(frontier.wordCount).padStart(6, "0")}`))
      invalid("wordFrontier", "must cover the complete sequential word range");
  }
  return {valid: errors.length === 0, errors};
}
