import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {jobWorkOrderFile} from "./job_store.mjs";
import {writeJson} from "./files.mjs";

export const WORKFLOW_RESUME_CHECKPOINT_KIND = "workflow-resume-checkpoint-v1";
export const WORKFLOW_RESUME_MIN_STAGE = 16;
export const WORKFLOW_RESUME_MAX_STAGE = 30;

const OUTPUT_FLAGS = new Set(["--out", "--output", "--output-dir", "--output_dir", "--emit-editorial-scaffold"]);
const OUTPUT_HINTS = Object.freeze({
  "refresh-media-provider-preflight": ["build/media_preflight_pass.json"],
  "source-candidates-resumable": ["assets/history/_review/candidates.json"],
  "refresh-final-candidate-preflight": ["build/media_preflight_pass.json"],
  "materialize-review-artifacts": ["assets/history/_review/strips"],
  "draft-independent-media-review": ["assets/history/_review/selections.json"],
  "resolve-small-review-gaps": ["assets/history/_review/selections.json"],
  "verify-independent-media-review": ["assets/history/_review/review_attestation.json"],
  "apply-attested-selections": ["assets/history/history_manifest.json"],
  "execute-terminal-residuals": ["assets/generated/generated_image_manifest.json"],
  "bind-generated-residuals-to-plan": ["assets/generated/generated_image_manifest.json"],
  "draft-independent-generated-review": ["assets/generated/_review/generated_review.json"],
  "verify-independent-generated-review": ["assets/generated/_review/generated_review_attestation.json"],
  "validate-media-census": ["build/storyboard/media_census.json"],
  "generate-music-candidates": ["assets/audio/music/_review/candidates.json"],
  "draft-independent-music-review": ["assets/audio/music/_review/selections.json"],
  "verify-independent-music-review": ["assets/audio/music/_review/review_attestation.json"],
  "apply-attested-music-selection": ["assets/audio/music/music_manifest.json"],
  "generate-sfx-if-needed": ["assets/audio/sfx/generated_sfx_manifest.json"],
  "draft-independent-sfx-review": ["assets/audio/sfx/generated_sfx_llm_review.json"],
  "verify-independent-sfx-review": ["assets/audio/sfx/generated_sfx_review_attestation.json"],
  "draft-independent-storyboard-review": ["build/storyboard/outer_supervisor_review.json"],
  "cycle-finalization-lock": ["build/storyboard_cycle_lock.json"],
  "generate-composition": ["build/render_plan.json"],
  "slice-episode-before-audit": ["videos/EP###/chapters"],
  "run-structural-audit": ["build/audit_pass.json"],
  "guarded-assembly": ["build/RUN_SUMMARY.md", "build/run_summary_identity.json"],
  "independent-semantic-review": ["build/semantic_qa_pass.json"],
  "return-through-guarded-assembly": ["build/RUN_SUMMARY.md", "build/run_summary_identity.json"],
});

const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const text = value => String(value ?? "").trim();
const stageNumber = value => {
  const match = /^S(\d{2})$/i.exec(text(value));
  return match ? Number(match[1]) : null;
};
const workflowStageEligible = value => {
  const number = stageNumber(value);
  return Number.isInteger(number) && number >= WORKFLOW_RESUME_MIN_STAGE && number <= WORKFLOW_RESUME_MAX_STAGE;
};
const canonical = value => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  }
  return value;
};
const stable = value => JSON.stringify(canonical(value));
const digest = value => crypto.createHash("sha256").update(typeof value === "string" ? value : stable(value)).digest("hex");
const redact = (value, key = "") => {
  if (/(?:api[_-]?key|access[_-]?token|auth(?:orization)?|bearer|cookie|password|secret)/i.test(key)) return "[REDACTED]";
  if (Array.isArray(value)) return value.map(item => redact(item));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, redact(item, name)]));
  }
  if (typeof value !== "string") return value;
  return value
    .replace(/((?:api[_-]?key|access[_-]?token|authorization|bearer|cookie|password|secret)\s*[=:]\s*)([^\s,;]+)/gi, "$1[REDACTED]")
    .replace(/\b(?:sk|key|token|secret)[_-][A-Za-z0-9._~-]{12,}\b/gi, "[REDACTED]");
};

function resolveEpisodeTokens(value, episode) {
  if (Array.isArray(value)) return value.map(item => resolveEpisodeTokens(item, episode));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolveEpisodeTokens(item, episode)]));
  }
  return typeof value === "string" ? value.replaceAll("EP###", episode) : value;
}

function inside(root, relative) {
  const base = path.resolve(root);
  const target = path.resolve(base, relative);
  return target === base || target.startsWith(`${base}${path.sep}`) ? target : null;
}

function normalizeRepoPath(root, raw, episode) {
  const value = text(resolveEpisodeTokens(raw, episode)).replaceAll("\\", "/");
  if (!value || /^https?:\/\//i.test(value) || value.startsWith("-") || /[{}]/.test(value)) return null;
  const absolute = path.isAbsolute(value) ? path.resolve(value) : path.resolve(root, value);
  const base = path.resolve(root);
  if (absolute !== base && !absolute.startsWith(`${base}${path.sep}`)) return null;
  const relative = path.relative(base, absolute).replaceAll("\\", "/");
  if (!relative || relative.startsWith("../")) return null;
  if (!relative.includes("/") && !/\.[A-Za-z0-9]{1,12}$/.test(relative)) return null;
  return relative;
}

function fileSha256(file) {
  const hash = crypto.createHash("sha256");
  const descriptor = fs.openSync(file, "r");
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  try {
    for (;;) {
      const bytes = fs.readSync(descriptor, buffer, 0, buffer.length, null);
      if (!bytes) break;
      hash.update(buffer.subarray(0, bytes));
    }
  } finally {
    fs.closeSync(descriptor);
  }
  return hash.digest("hex");
}

function directoryProjection(root, directory) {
  const rows = [];
  const walk = current => {
    const entries = fs.readdirSync(current, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const absolute = path.join(current, entry.name);
      const relative = path.relative(root, absolute).replaceAll("\\", "/");
      if (entry.isSymbolicLink()) {
        rows.push({path: relative, kind: "symlink", target: fs.readlinkSync(absolute)});
      } else if (entry.isDirectory()) {
        rows.push({path: relative, kind: "directory"});
        walk(absolute);
      } else if (entry.isFile()) {
        const stat = fs.statSync(absolute);
        rows.push({path: relative, kind: "file", bytes: stat.size, sha256: fileSha256(absolute)});
      } else {
        rows.push({path: relative, kind: "unsupported"});
      }
    }
  };
  walk(directory);
  return {kind: "directory", entryCount: rows.length, sha256: digest(rows), unsafe: rows.some(row => row.kind === "symlink" || row.kind === "unsupported")};
}

function pathProjection(root, relative) {
  const absolute = inside(root, relative);
  if (!absolute) return {kind: "foreign"};
  if (!fs.existsSync(absolute)) return {kind: "missing"};
  const stat = fs.lstatSync(absolute);
  if (stat.isSymbolicLink()) return {kind: "symlink", target: fs.readlinkSync(absolute), unsafe: true};
  if (stat.isFile()) return {kind: "file", bytes: stat.size, sha256: fileSha256(absolute)};
  if (stat.isDirectory()) return directoryProjection(root, absolute);
  return {kind: "unsupported", unsafe: true};
}

function projectPaths(root, paths) {
  return Object.fromEntries([...new Set(paths)].sort().map(relative => [relative, pathProjection(root, relative)]));
}

function stageWorkflow(stage) {
  const workflow = stage?.outerSupervisor?.workflow || stage?.persistentSupervisor?.workflow || [];
  return Array.isArray(workflow) ? workflow : [];
}

function findStep(stage, stepId, episode) {
  const step = stageWorkflow(stage).find(row => text(row?.id) === text(stepId));
  return step ? resolveEpisodeTokens(step, episode) : null;
}

function argumentPaths(root, args, episode) {
  const inputs = [];
  const outputs = [];
  const rows = Array.isArray(args) ? resolveEpisodeTokens(args, episode) : [];
  for (let index = 0; index < rows.length; index += 1) {
    const current = text(rows[index]);
    if (!current.startsWith("--")) continue;
    const next = normalizeRepoPath(root, rows[index + 1], episode);
    if (!next) continue;
    (OUTPUT_FLAGS.has(current) ? outputs : inputs).push(next);
    index += 1;
  }
  return {inputs, outputs};
}

function declaredPaths(root, stage, step, order, episode) {
  const explicitInputs = Array.isArray(step?.inputs) ? step.inputs : [];
  const explicitOutputs = [step?.artifact, ...(Array.isArray(step?.artifacts) ? step.artifacts : [])].filter(Boolean);
  const args = argumentPaths(root, step?.args, episode);
  const inputPaths = [
    ...explicitInputs,
    ...args.inputs,
    ...Object.keys(order?.inputHashes || {}),
  ].map(value => normalizeRepoPath(root, value, episode)).filter(Boolean);
  const outputPaths = [
    ...explicitOutputs,
    ...args.outputs,
    ...(OUTPUT_HINTS[text(step?.id)] || []),
    ...(Array.isArray(order?.result?.evidence) ? order.result.evidence.map(row => row?.path) : []),
  ].map(value => normalizeRepoPath(root, value, episode)).filter(Boolean);
  const workflow = stageWorkflow(stage);
  const stepIndex = workflow.findIndex(row => text(row?.id) === text(step?.id));
  if (workflow.length === 1 || stepIndex === workflow.length - 1) {
    for (const value of Array.isArray(stage?.evidence) ? stage.evidence : []) {
      const relative = normalizeRepoPath(root, value, episode);
      if (relative && fs.existsSync(path.resolve(root, relative))) outputPaths.push(relative);
    }
  }
  return {
    inputs: [...new Set(inputPaths)].sort(),
    outputs: [...new Set(outputPaths)].sort(),
    requiredOutputs: [...new Set([...explicitOutputs, ...args.outputs, ...(OUTPUT_HINTS[text(step?.id)] || [])]
      .map(value => normalizeRepoPath(root, value, episode)).filter(Boolean))].sort(),
  };
}

function producerLike(step) {
  const kind = text(step?.kind).toLowerCase();
  if (/validator|verifier/.test(kind)) return false;
  return /author|producer|apply|draft|generation|generate|lock/.test(kind);
}

export function workflowStepContractSha256({stage, step, episode} = {}) {
  if (!text(stage?.id) || !text(step?.id) || !text(episode)) throw new Error("workflow step contract requires stage, step, and episode");
  return digest({
    kind: WORKFLOW_RESUME_CHECKPOINT_KIND,
    stageId: text(stage.id),
    episode: text(episode).toUpperCase(),
    step: canonical(redact(resolveEpisodeTokens(step, text(episode).toUpperCase()))),
  });
}

function currentCheckpointState({root, stage, step, order, episode}) {
  if (!step) return {ok: false, reason: "workflow step is absent from the current execution map"};
  const resolvedPackage = text(step.packageScript);
  const orderPackage = text(order?.inputs?.packageScript);
  const resolvedArgs = Array.isArray(step.args) ? step.args : [];
  const orderArgs = resolveEpisodeTokens(Array.isArray(order?.inputs?.args) ? order.inputs.args : [], episode);
  if (resolvedPackage !== orderPackage || stable(resolvedArgs) !== stable(orderArgs)) {
    return {ok: false, reason: "workflow package/arguments changed since the order was created"};
  }
  const paths = declaredPaths(root, stage, step, order, episode);
  const inputs = projectPaths(root, paths.inputs);
  const outputs = projectPaths(root, paths.outputs);
  const unsafeInput = Object.values(inputs).some(row => row.unsafe || row.kind === "foreign" || row.kind === "unsupported" || row.kind === "symlink");
  const unsafeOutput = Object.values(outputs).some(row => row.unsafe || row.kind === "foreign" || row.kind === "unsupported" || row.kind === "symlink");
  if (unsafeInput || unsafeOutput) return {ok: false, reason: "workflow checkpoint contains an unsafe or foreign path"};
  const missingRequired = paths.requiredOutputs.filter(relative => outputs[relative]?.kind === "missing");
  if (missingRequired.length) return {ok: false, reason: `workflow producer output is missing: ${missingRequired.join(", ")}`};
  if (producerLike(step) && !paths.outputs.length) return {ok: false, reason: "workflow producer has no durable output binding"};
  return {
    ok: true,
    checkpoint: {
      schemaVersion: 1,
      kind: WORKFLOW_RESUME_CHECKPOINT_KIND,
      episode,
      stage: text(stage.id),
      stepId: text(step.id),
      orderId: text(order.id),
      stepContractSha256: workflowStepContractSha256({stage, step, episode}),
      inputPaths: paths.inputs,
      inputProjection: inputs,
      inputProjectionSha256: digest(inputs),
      outputPaths: paths.outputs,
      outputProjection: outputs,
      outputProjectionSha256: digest(outputs),
    },
  };
}

function checkpointMismatch(stored, current) {
  if (!stored || stored.kind !== WORKFLOW_RESUME_CHECKPOINT_KIND || Number(stored.schemaVersion) !== 1) return "workflow completion has no durable checkpoint";
  for (const field of ["episode", "stage", "stepId", "orderId", "stepContractSha256", "inputProjectionSha256", "outputProjectionSha256"]) {
    if (text(stored[field]) !== text(current[field])) return `workflow checkpoint drift: ${field}`;
  }
  if (stable(stored.inputPaths || []) !== stable(current.inputPaths || [])) return "workflow checkpoint input path set changed";
  if (stable(stored.outputPaths || []) !== stable(current.outputPaths || [])) return "workflow checkpoint output path set changed";
  if (stable(stored.inputProjection || {}) !== stable(current.inputProjection || {})) return "workflow checkpoint input bytes changed";
  if (stable(stored.outputProjection || {}) !== stable(current.outputProjection || {})) return "workflow checkpoint output bytes changed";
  return null;
}

function resetOrder(order) {
  order.status = "pending";
  order.attempts = 0;
  order.claimedBy = null;
  order.claimedPid = null;
  order.claimedAt = null;
  order.nextEligibleAt = null;
  order.result = null;
  order.failure = null;
  order.updatedAt = new Date().toISOString();
}

function stageRequirementIds(stage = {}) {
  return [...new Set((Array.isArray(stage.requires) ? stage.requires : [])
    .map(value => /^S\d{2}/i.exec(text(value))?.[0]?.toUpperCase())
    .filter(Boolean))];
}

function transitiveDependentStages(map, roots) {
  const stages = Array.isArray(map?.stages) ? map.stages : [];
  const dependents = new Map(stages.map(stage => [text(stage?.id), new Set()]));
  for (const stage of stages) {
    for (const requirement of stageRequirementIds(stage)) {
      if (!dependents.has(requirement)) dependents.set(requirement, new Set());
      dependents.get(requirement).add(text(stage.id));
    }
  }
  const affected = new Set();
  const queue = [...new Set(roots.map(text).filter(Boolean))];
  while (queue.length) {
    const stageId = queue.shift();
    for (const dependent of dependents.get(stageId) || []) {
      if (affected.has(dependent)) continue;
      affected.add(dependent);
      queue.push(dependent);
    }
  }
  return affected;
}

function workflowStepIndex(stage, stepId) {
  const index = stageWorkflow(stage).findIndex(step => text(step?.id) === text(stepId));
  return index < 0 ? Number.MAX_SAFE_INTEGER : index;
}

/**
 * Return exactly the downstream workflow orders whose validity depends on one or more eligible
 * root orders. S15 and earlier retain their own exact recovery authorities and are intentionally
 * outside this generic restart cursor.
 */
export function workflowDependentOrderIds({store, map, rootOrderIds = []} = {}) {
  const roots = [...new Set(rootOrderIds.map(text).filter(id => {
    const order = store?.orders?.[id];
    return order?.type === "RUN_STAGE_WORKFLOW" && workflowStageEligible(order.stage);
  }))];
  const affected = new Set(roots);
  const stages = new Map((Array.isArray(map?.stages) ? map.stages : []).map(stage => [text(stage?.id), stage]));
  const rows = Object.values(store?.orders || {}).filter(order => order?.type === "RUN_STAGE_WORKFLOW" && workflowStageEligible(order.stage));

  for (const rootId of roots) {
    const root = store?.orders?.[rootId];
    if (!root) continue;
    const stage = stages.get(text(root.stage));
    const rootIndex = workflowStepIndex(stage, root?.inputs?.stepId);
    for (const order of rows) {
      if (text(order.stage) !== text(root.stage)) continue;
      if (workflowStepIndex(stage, order?.inputs?.stepId) >= rootIndex) affected.add(order.id);
    }
    const dependentStages = transitiveDependentStages(map, [root.stage]);
    for (const order of rows) if (dependentStages.has(text(order.stage))) affected.add(order.id);
  }

  // Preserve explicit work-order edges as an additional source of truth, including older stores
  // whose stage metadata predates the current execution-map dependency declarations.
  let changed = true;
  while (changed) {
    changed = false;
    for (const order of rows) {
      if (affected.has(order.id)) continue;
      if ((order.dependencies || []).some(id => affected.has(id))) {
        affected.add(order.id);
        changed = true;
      }
    }
  }
  return affected;
}

function processStore({root, store, map, episode, mutate}) {
  const stages = new Map((Array.isArray(map?.stages) ? map.stages : []).map(stage => [text(stage?.id), stage]));
  const report = {checked: 0, valid: 0, adopted: [], invalidated: [], cascaded: [], changed: false};
  const invalidRoots = new Map();
  for (const order of Object.values(store.orders || {}).sort((a, b) => text(a?.id).localeCompare(text(b?.id)))) {
    if (order?.type !== "RUN_STAGE_WORKFLOW" || order.status !== "completed" || !workflowStageEligible(order.stage)) continue;
    report.checked += 1;
    const stage = stages.get(text(order.stage));
    const step = findStep(stage, order?.inputs?.stepId, episode);
    const state = currentCheckpointState({root, stage, step, order, episode});
    if (!state.ok) {
      invalidRoots.set(order.id, state.reason);
      continue;
    }
    const stored = order?.result?.workflowCheckpoint || null;
    if (!stored) {
      report.adopted.push(order.id);
      if (mutate) {
        order.result = order.result && typeof order.result === "object" && !Array.isArray(order.result) ? order.result : {value: order.result};
        order.result.workflowCheckpoint = {...state.checkpoint, capturedAt: new Date().toISOString(), adoption: "bounded-existing-completion"};
        order.updatedAt = new Date().toISOString();
        store.history.push({at: order.updatedAt, event: "workflow-checkpoint-adopted", orderId: order.id, stage: order.stage, stepId: order.inputs?.stepId});
        report.changed = true;
      }
      continue;
    }
    const mismatch = checkpointMismatch(stored, state.checkpoint);
    if (mismatch) invalidRoots.set(order.id, mismatch);
    else report.valid += 1;
  }
  if (!invalidRoots.size) return report;
  const affected = workflowDependentOrderIds({store, map, rootOrderIds: [...invalidRoots.keys()]});
  for (const id of [...affected].sort()) {
    const order = store.orders[id];
    if (!order) continue;
    const rootReason = invalidRoots.get(id);
    (rootReason ? report.invalidated : report.cascaded).push(id);
    if (!mutate) continue;
    const priorStatus = order.status;
    resetOrder(order);
    store.history.push({
      at: order.updatedAt,
      event: rootReason ? "workflow-checkpoint-invalidated" : "workflow-dependent-invalidated",
      orderId: id,
      priorStatus,
      reason: rootReason || "upstream workflow checkpoint invalidated",
      upstreamOrderIds: rootReason ? [] : [...invalidRoots.keys()].sort(),
    });
    report.changed = true;
  }
  return report;
}

function loadMap(root, snapshot) {
  if (snapshot?.map?.stages) return snapshot.map;
  const file = path.join(root, "production", "EXECUTION_MAP.json");
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
}

function contextFor({root, supervisor, snapshot}) {
  let current = snapshot || null;
  if (!current && typeof supervisor?.inspectBoundary === "function") {
    // W541 DECISIONS: an unverifiable stage boundary is a typed failure, not an inapplicable cursor.
    try { current = supervisor.inspectBoundary(); } catch (cause) { const error = new Error(`workflow resume cursor boundary inspection failed: ${cause?.message || cause}`); error.code = "WORKFLOW_BOUNDARY_INSPECTION_FAILED"; throw error; }
  }
  const job = current?.job;
  const episode = text(job?.episode).toUpperCase();
  const jobId = text(job?.jobId);
  if (!/^EP\d{3}$/i.test(episode) || !/^[A-Za-z0-9._-]+$/.test(jobId)) return null;
  const map = loadMap(root, current);
  if (!map?.stages) { const error = new Error("workflow resume cursor execution map is missing or malformed"); error.code = "WORKFLOW_EXECUTION_MAP_INVALID"; throw error; }
  const storeFile = jobWorkOrderFile(root, jobId);
  return {job, episode, jobId, map, storeFile, lockFile: `${storeFile}.lock`};
}

function acquireLock(lockFile) {
  fs.mkdirSync(path.dirname(lockFile), {recursive: true});
  const deadline = Date.now() + 15_000;
  for (;;) {
    try {
      fs.mkdirSync(lockFile);
      try { fs.writeFileSync(path.join(lockFile, "owner.json"), `${JSON.stringify({pid: process.pid, acquiredAt: new Date().toISOString()})}\n`, {flag: "wx"}); }
      catch (error) { fs.rmSync(lockFile, {recursive: true, force: true}); throw error; }
      return;
    }
    catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() >= deadline) throw new Error("workflow resume cursor lock timed out");
      sleep(25);
    }
  }
}

function atomicWrite(file, value) {
  writeJson(file, value);
}

export function reconcileWorkflowResumeCursor({root = process.cwd(), supervisor = null, snapshot = null, mutate = true} = {}) {
  const context = contextFor({root, supervisor, snapshot});
  if (context && !fs.existsSync(context.storeFile)) { const error = new Error(`workflow resume cursor work-order store is missing: ${context.storeFile}`); error.code = "WORKFLOW_WORK_ORDER_STORE_MISSING"; throw error; }
  if (!context) {
    return {status: "workflow-resume-cursor-not-applicable", checked: 0, valid: 0, adopted: [], invalidated: [], cascaded: [], changed: false};
  }
  const run = () => {
    const store = JSON.parse(fs.readFileSync(context.storeFile, "utf8"));
    if (!store?.orders || typeof store.orders !== "object" || !Array.isArray(store.history)) throw new Error("workflow resume cursor found a malformed work-order store");
    const report = processStore({root, store, map: context.map, episode: context.episode, mutate});
    if (mutate && report.changed) {
      store.updatedAt = new Date().toISOString();
      store.history = store.history.slice(-999);
      atomicWrite(context.storeFile, store);
    }
    return {status: report.changed ? "workflow-resume-cursor-reconciled" : "workflow-resume-cursor-current", jobId: context.jobId, episode: context.episode, ...report};
  };
  if (!mutate) return run();
  acquireLock(context.lockFile);
  try { return run(); }
  finally { fs.rmSync(context.lockFile, {recursive: true, force: true}); }
}
