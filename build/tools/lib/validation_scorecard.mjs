import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {fileURLToPath} from "node:url";
import {episodeFrom} from "./stage_journal.mjs";
import {validate, assertValid} from "./schema_check.mjs";
import {redactPersistedSecrets, redactSecretText} from "./secret_redaction.mjs";

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SCORECARD_SCHEMA = JSON.parse(fs.readFileSync(path.join(HERE, "schemas/ValidationScorecardV1.schema.json"), "utf8"));
const DEFECT_SCHEMA = JSON.parse(fs.readFileSync(path.join(HERE, "schemas/ValidationDefectV1.schema.json"), "utf8"));
const PIPELINE_RECEIPT_SCHEMA = JSON.parse(fs.readFileSync(path.join(HERE, "schemas/PipelineStageReceiptV1.schema.json"), "utf8"));
const WALLCLOCK_SCHEMA = JSON.parse(fs.readFileSync(path.join(HERE, "schemas/StageWallclockReviewV1.schema.json"), "utf8"));
const PASS_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/u;
const SHA256 = /^[a-f0-9]{64}$/iu;
const DEFECT_KINDS = new Set(["crash", "wrong-output", "slow", "gate-false-block", "gate-false-pass", "intervention"]);

const shaFile = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const safeRel = value => typeof value === "string" && value.length > 0 && !path.isAbsolute(value) && !path.win32.isAbsolute(value) && !value.replaceAll("\\", "/").split("/").some(part => !part || part === "." || part === "..");

function inside(root, relative) {
  if (!safeRel(relative)) throw new Error("evidence path is not a safe project-relative path");
  const base = path.resolve(root), target = path.resolve(base, relative);
  if (!target.startsWith(`${base}${path.sep}`)) throw new Error("evidence path escapes the project");
  for (let current = target; current !== base; current = path.dirname(current)) {
    try { if (fs.lstatSync(current).isSymbolicLink()) throw new Error("evidence path crosses a symbolic link"); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  return target;
}

function readJson(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("evidence must be a regular file");
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function loadMap(root, relative, family) {
  const value = readJson(inside(root, relative));
  if (!Array.isArray(value?.stages) || value.stages.length === 0) throw new Error(`${relative} has no stages`);
  const seen = new Set();
  for (const stage of value.stages) {
    if (typeof stage?.id !== "string" || !/^[A-Za-z][A-Za-z0-9_-]{0,31}$/u.test(stage.id) || seen.has(stage.id)) throw new Error(`${relative} has an invalid or duplicate stage id`);
    seen.add(stage.id);
  }
  return {file: relative, family, value};
}

export function validationStageDefinitions(root = process.cwd()) {
  const authoring = loadMap(root, "production/AUTHORING_MAP.json", "authoring");
  const execution = loadMap(root, "production/EXECUTION_MAP.json", "production");
  return [
    ...authoring.value.stages.map(stage => ({...stage, family: "authoring", mapPath: authoring.file})),
    ...execution.value.stages.map(stage => ({...stage, family: "production", mapPath: execution.file})),
  ];
}

export function validationEpisode(root = process.cwd()) {
  const episode = episodeFrom(path.resolve(root));
  if (!episode) throw new Error("no active episode identity is available");
  return episode;
}

export function validationPassId(value) {
  if (typeof value !== "string" || !PASS_ID.test(value)) throw new TypeError("pass id must be an explicit safe identifier");
  return value;
}

function expectedReceiptPath(stage, episode) {
  if (stage.family === "authoring") return `research/${episode}/authoring_run.json`;
  const listed = Array.isArray(stage.evidence) ? stage.evidence : [];
  if (listed.length !== 1 || typeof listed[0] !== "string") throw new Error(`execution map stage ${stage.id} must declare one receipt path`);
  return listed[0].replaceAll("EP###", episode).replaceAll("{episode}", episode);
}

function currentAuthoringHash(root, relative) {
  const target = inside(root, relative), stat = fs.lstatSync(target);
  if (stat.isFile()) return shaFile(target);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("authoring output is not a regular file or directory");
  const files = [];
  const walk = (directory, prefix) => {
    for (const entry of fs.readdirSync(directory, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(directory, entry.name), child = `${prefix}/${entry.name}`;
      if (entry.isSymbolicLink()) throw new Error("authoring output contains a symbolic link");
      if (entry.isDirectory()) walk(file, child);
      else if (entry.isFile()) files.push({path: child, sha256: shaFile(file)});
    }
  };
  walk(target, relative);
  return crypto.createHash("sha256").update(JSON.stringify(files)).digest("hex");
}

function checkAuthoringOutputs(root, stage, episode, stageRecord) {
  const outputs = Array.isArray(stageRecord?.outputs) ? stageRecord.outputs : [];
  const expected = (stage.outputs || []).map(item => String(item).replaceAll("{episode}", episode));
  for (const output of expected) {
    const recorded = outputs.find(row => row?.path === output);
    if (!recorded || !SHA256.test(String(recorded.sha256 || ""))) return "output-missing";
    try {
      if (currentAuthoringHash(root, output) !== recorded.sha256) return "output-hash-mismatch";
    } catch (error) {
      if (error.code === "ENOENT") return "output-missing";
      return "output-hash-mismatch";
    }
  }
  return null;
}

function checkPipelineOutputs(root, receipt) {
  for (const output of receipt.outputs) {
    for (const [field, hashField] of [["path", "sha256"], ["manifestPath", "manifestHash"]]) {
      const file = inside(root, output[field]);
      try {
        const stat = fs.lstatSync(file);
        if (!stat.isFile() || stat.isSymbolicLink()) return "output-missing";
      } catch (error) { if (error.code === "ENOENT") return "output-missing"; throw error; }
      if (`sha256:${shaFile(file)}` !== output[hashField]) return "output-hash-mismatch";
    }
  }
  return null;
}

function readCurrentPipelineResult(root, episode, receipt, receiptPath) {
  const pointerPath = `build/runtime/pipeline/${episode}/current.json`;
  const pointer = readJson(inside(root, pointerPath));
  if (pointer.episodeId !== episode || pointer.runId !== receipt.runId || pointer.jobId !== receipt.jobId) return {ok: false, reason: "identity-mismatch", path: pointerPath};
  const attemptRoot = `build/runtime/pipeline/${episode}/runs/${receipt.runId}/stages/${receipt.stageId}/attempts`;
  const attempts = inside(root, attemptRoot);
  if (!fs.existsSync(attempts)) return {ok: false, reason: "missing-evidence", path: `${attemptRoot}/<stageRunId>/result.json`};
  const receiptHash = `sha256:${shaFile(inside(root, receiptPath))}`;
  const matches = [];
  for (const entry of fs.readdirSync(attempts, {withFileTypes: true})) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const resultPath = `${attemptRoot}/${entry.name}/result.json`;
    try {
      const result = readJson(inside(root, resultPath));
      if (result.status === "COMPLETE" && result.episodeId === episode && result.jobId === receipt.jobId && result.runId === receipt.runId && result.stageId === receipt.stageId && result.stageRunId === receipt.stageRunId && result.receiptPath === receiptPath && result.receiptHash === receiptHash) matches.push({path: resultPath, attemptId: entry.name, mtimeMs: fs.statSync(inside(root, resultPath)).mtimeMs});
    } catch { /* malformed and stale attempts cannot attest the current completion */ }
  }
  matches.sort((a, b) => b.mtimeMs - a.mtimeMs || b.attemptId.localeCompare(a.attemptId));
  if (matches.length) return {...matches[0], ok: true, reused: matches[0].attemptId !== receipt.stageRunId};
  return {ok: false, reason: "missing-evidence", path: `${attemptRoot}/<stageRunId>/result.json`};
}

function defectRowsFor(defects, passId, stageId) {
  return defects.filter(row => row.passId === passId && row.stageId === stageId);
}

function makeStage({stage, family, reasons, wallClockMs, budgetMs, reuse, gateStatus, defects, evidence}) {
  const uniqueReasons = [...new Set(reasons)];
  return {id: stage.id, family, status: uniqueReasons.length ? "FAIL" : "PASS", reasons: uniqueReasons, wallClockMs, budgetMs, reuse, gateStatus, defectRowIds: defects.map(row => row.rowId), evidence};
}

function authoringStage(root, stage, episode, passId, budgetConfig, defects, mapPath) {
  const receiptPath = expectedReceiptPath(stage, episode);
  const evidence = {map: mapPath, receipt: receiptPath, completion: receiptPath, wallClock: receiptPath, reuse: receiptPath, budget: "build/config/duration_budgets.json", defects: defectLedgerPath(root)};
  const reasons = [], budgetMs = budgetConfig.stages?.[stage.id]?.budgetMs;
  let run = null, record = null, wallClockMs = null, reuse = "unknown", gateStatus = "unknown";
  try { run = readJson(inside(root, receiptPath)); }
  catch (error) { reasons.push(error.code === "ENOENT" ? "missing-evidence" : "invalid-evidence"); }
  if (run) {
    if (run.schemaVersion !== "AuthoringRunV1" || run.episodeId !== episode || !run.stages || typeof run.stages !== "object") reasons.push("identity-mismatch");
    else {
      record = run.stages[stage.id];
      if (!record) reasons.push("missing-evidence");
      else {
        if (!["success", "reused"].includes(record.status) || record.exitCode !== 0) reasons.push("gate-not-pass");
        else gateStatus = "PASS";
        const outputReason = checkAuthoringOutputs(root, stage, episode, record);
        if (outputReason) reasons.push(outputReason);
        if (Number.isFinite(record.wallClockMs) && record.wallClockMs >= 0) wallClockMs = record.wallClockMs;
        else reasons.push("wallclock-missing");
        if (record.reused === true) {
          reuse = "identity-reuse";
          if (!SHA256.test(String(record.inputSha256 || ""))) reasons.push("reuse-evidence-missing");
        } else if (record.reused === false) reuse = "fresh";
        else reasons.push("reuse-evidence-missing");
      }
    }
  }
  const usableBudget = Number.isSafeInteger(budgetMs) && budgetMs > 0 ? budgetMs : null;
  if (usableBudget === null) reasons.push("budget-missing");
  else if (wallClockMs !== null && wallClockMs > usableBudget) reasons.push("over-budget");
  return makeStage({stage, family: "authoring", reasons, wallClockMs, budgetMs: usableBudget, reuse, gateStatus, defects: defectRowsFor(defects, passId, stage.id), evidence});
}

function productionStage(root, stage, episode, passId, budgetConfig, defects, mapPath) {
  const receiptPath = expectedReceiptPath(stage, episode);
  const evidence = {
    map: mapPath,
    receipt: receiptPath,
    completion: `build/runtime/pipeline/${episode}/runs/<runId>/stages/${stage.id}/attempts/<stageRunId>/result.json`,
    wallClock: `build/runtime/stage_wallclock_reviews/${episode}/${stage.id}/<stageRunId>.json`,
    reuse: `build/runtime/stage_wallclock_reviews/${episode}/${stage.id}/<stageRunId>.json#reuseAudit`,
    budget: "build/config/duration_budgets.json",
    defects: defectLedgerPath(root),
  };
  const reasons = [], configuredBudget = budgetConfig.stages?.[stage.id]?.budgetMs;
  let receipt = null, wallClockMs = null, reviewBudget = null, reuse = "unknown", gateStatus = "unknown", review = null, currentResult = null;
  try { receipt = readJson(inside(root, receiptPath)); }
  catch (error) { reasons.push(error.code === "ENOENT" ? "missing-evidence" : "invalid-evidence"); }
  if (receipt) {
    if (receipt.episodeId !== episode || receipt.stageId !== stage.id) reasons.push("identity-mismatch");
    else if (receipt.gate?.status !== "PASS") reasons.push("gate-not-pass");
    else {
      const errors = validate(receipt, PIPELINE_RECEIPT_SCHEMA);
      if (errors.length) reasons.push("invalid-evidence");
      else {
        gateStatus = "PASS";
        try {
          currentResult = readCurrentPipelineResult(root, episode, receipt, receiptPath);
          evidence.completion = currentResult.path;
          if (!currentResult.ok) reasons.push(currentResult.reason);
          else reuse = currentResult.reused ? "identity-reuse" : "fresh";
          const outputReason = checkPipelineOutputs(root, receipt);
          if (outputReason) reasons.push(outputReason);
        } catch (error) { reasons.push(error.code === "ENOENT" ? "missing-evidence" : "invalid-evidence"); }
      }
    }
    const reviewRunId = currentResult?.ok ? currentResult.attemptId : receipt.stageRunId;
    if (typeof reviewRunId === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/u.test(reviewRunId)) {
      const reviewPath = `build/runtime/stage_wallclock_reviews/${episode}/${stage.id}/${reviewRunId}.json`;
      evidence.wallClock = reviewPath;
      evidence.reuse = `${reviewPath}#reuseAudit`;
      try { review = readJson(inside(root, reviewPath)); }
      catch (error) { reasons.push(error.code === "ENOENT" ? "wallclock-missing" : "invalid-evidence"); }
      if (review) {
        const errors = validate(review, WALLCLOCK_SCHEMA);
        if (errors.length) reasons.push("invalid-evidence");
        else if (review.episode !== episode || review.stage !== stage.id || review.runId !== reviewRunId || review.status !== "completed") reasons.push("wallclock-identity-mismatch");
        else {
          wallClockMs = review.wallMs;
          reviewBudget = review.budgetMs;
          if (!Array.isArray(review.reuseAudit)) reasons.push("reuse-evidence-missing");
          else if (review.reuseAudit.some(row => row.defect === true)) reasons.push("reuse-defect");
          else if (reuse === "unknown") reasons.push("reuse-evidence-missing");
        }
      }
    } else reasons.push("invalid-evidence");
  }
  const usableBudget = Number.isSafeInteger(configuredBudget) && configuredBudget > 0 ? configuredBudget : null;
  if (usableBudget === null) reasons.push("budget-missing");
  else if (reviewBudget !== null && reviewBudget !== usableBudget) reasons.push("invalid-evidence");
  if (usableBudget !== null && wallClockMs !== null && wallClockMs > usableBudget) reasons.push("over-budget");
  return makeStage({stage, family: "production", reasons, wallClockMs, budgetMs: usableBudget, reuse, gateStatus, defects: defectRowsFor(defects, passId, stage.id), evidence});
}

export function defectLedgerPath(_root = process.cwd()) { return "build/runtime/validation/defects.jsonl"; }

function defectFile(root) { return inside(root, defectLedgerPath(root)); }

function validateDefect(row, root) {
  const safe = redactPersistedSecrets(row, {root});
  assertValid(safe, DEFECT_SCHEMA, "ValidationDefectV1");
  if (safe.kind === "intervention" && !safe.intervention) throw new Error("intervention defects must set intervention=true");
  return safe;
}

export function readValidationDefects({root = process.cwd()} = {}) {
  const file = defectFile(root);
  try { if (!fs.lstatSync(file).isFile()) throw new Error("defect ledger must be a regular file"); }
  catch (error) { if (error.code === "ENOENT") return []; throw error; }
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/u).filter(Boolean), latest = new Map();
  for (let index = 0; index < lines.length; index++) {
    let row;
    try { row = JSON.parse(lines[index]); } catch { throw new Error(`defect ledger row ${index + 1} is malformed`); }
    row = validateDefect(row, root);
    const prior = latest.get(row.rowId);
    if (prior && (prior.stageId !== row.stageId || prior.passId !== row.passId || prior.kind !== row.kind || prior.summary !== row.summary || prior.rootCause !== row.rootCause || prior.intervention !== row.intervention || prior.createdAt !== row.createdAt || prior.fixCommit !== null || row.fixCommit === null)) throw new Error(`defect ledger row ${index + 1} conflicts with prior row identity`);
    latest.set(row.rowId, row);
  }
  return [...latest.values()];
}

function appendDefectRow({root, row}) {
  const file = defectFile(root), safe = validateDefect(row, root);
  readValidationDefects({root});
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.appendFileSync(file, `${JSON.stringify(safe)}\n`, {encoding: "utf8", flag: "a"});
  return safe;
}

export function appendValidationDefect({root = process.cwd(), passId, stageId, kind, summary, rootCause = null, fixCommit = null, intervention = false, now = new Date()} = {}) {
  const pass = validationPassId(passId), stage = validationStageDefinitions(root).find(row => row.id === stageId);
  if (!stage) throw new Error(`unknown validation stage ${stageId}`);
  if (!DEFECT_KINDS.has(kind)) throw new Error("unknown validation defect kind");
  if (typeof summary !== "string" || !summary.trim()) throw new Error("defect summary is required");
  if (fixCommit !== null && !/^[a-f0-9]{7,64}$/iu.test(fixCommit)) throw new Error("fix commit must be a hexadecimal commit id");
  const timestamp = new Date(now).toISOString();
  const row = {
    schemaVersion: "ValidationDefectV1", rowId: crypto.randomUUID().replaceAll("-", ""), stageId, passId: pass, kind,
    summary: redactSecretText(summary.trim(), {root}).slice(0, 500),
    rootCause: rootCause == null ? null : redactSecretText(String(rootCause).trim(), {root}).slice(0, 500),
    fixCommit: fixCommit?.toLowerCase() || null,
    intervention: intervention === true || kind === "intervention", createdAt: timestamp, updatedAt: timestamp,
  };
  return appendDefectRow({root, row});
}

export function fixValidationDefect({root = process.cwd(), rowId, fixCommit, now = new Date()} = {}) {
  if (typeof rowId !== "string" || !/^[A-Za-z0-9_-]{1,80}$/u.test(rowId)) throw new Error("invalid defect row id");
  if (typeof fixCommit !== "string" || !/^[a-f0-9]{7,64}$/iu.test(fixCommit)) throw new Error("fix commit must be a hexadecimal commit id");
  const latest = readValidationDefects({root}).find(row => row.rowId === rowId);
  if (!latest) throw new Error(`unknown defect row ${rowId}`);
  if (latest.fixCommit !== null) throw new Error(`defect row ${rowId} already has a fix commit`);
  return appendDefectRow({root, row: {...latest, fixCommit: fixCommit.toLowerCase(), updatedAt: new Date(now).toISOString()}});
}

export function computeValidationScorecard({root = process.cwd(), passId, episode = validationEpisode(root), now = new Date()} = {}) {
  const pass = validationPassId(passId);
  if (!/^EP\d{3}$/u.test(episode)) throw new Error("episode identity is malformed");
  const authoritativeEpisode = episodeFrom(path.resolve(root), episode);
  if (authoritativeEpisode !== episode) throw new Error("requested episode differs from active episode identity");
  const definitions = validationStageDefinitions(root), budgetPath = "build/config/duration_budgets.json";
  const budgetConfig = readJson(inside(root, budgetPath));
  if (!budgetConfig.stages || typeof budgetConfig.stages !== "object") throw new Error("duration budget configuration has no stages");
  const defects = readValidationDefects({root});
  const stages = definitions.map(stage => stage.family === "authoring"
    ? authoringStage(root, stage, episode, pass, budgetConfig, defects, stage.mapPath)
    : productionStage(root, stage, episode, pass, budgetConfig, defects, stage.mapPath));
  const blockers = [];
  for (const stage of stages) for (const reason of stage.reasons) {
    const receiptExists = stage.family === "production" && fs.existsSync(inside(root, stage.evidence.receipt));
    const evidencePath = reason.includes("budget") || reason === "over-budget" ? stage.evidence.budget : reason.startsWith("wallclock") ? stage.evidence.wallClock : reason.startsWith("reuse") ? stage.evidence.reuse : reason === "missing-evidence" && receiptExists ? stage.evidence.completion : stage.evidence.receipt;
    blockers.push({stageId: stage.id, reason, evidencePath});
  }
  for (const defect of defects.filter(row => row.passId === pass && row.intervention)) blockers.push({stageId: defect.stageId, reason: "intervention-recorded", evidencePath: defectLedgerPath(root)});
  const status = blockers.length === 0 && stages.every(stage => stage.status === "PASS") ? "CLEAN" : "BLOCKED";
  const scorecard = {
    schemaVersion: "ValidationScorecardV1", passId: pass, episodeId: episode, generatedAt: new Date(now).toISOString(), status, stages, blockers,
    evidence: {episodeAuthority: "build/episode_cursor.json; production/jobs/**/job.json; production/reservations/**/reservation.json", authoringMap: "production/AUTHORING_MAP.json", executionMap: "production/EXECUTION_MAP.json", budgetConfig: budgetPath, defectLedger: defectLedgerPath(root)},
  };
  const safe = redactPersistedSecrets(scorecard, {root});
  assertValid(safe, SCORECARD_SCHEMA, "ValidationScorecardV1");
  return safe;
}

export const validationSchemas = Object.freeze({scorecard: SCORECARD_SCHEMA, defect: DEFECT_SCHEMA});
