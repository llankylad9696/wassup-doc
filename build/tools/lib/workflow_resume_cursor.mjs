import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {assertInside} from "./files.mjs";
import {redactSecrets} from "./secret_redaction.mjs";
import {workflowOwnedEvidence} from "./stage_journal.mjs";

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
  "generate-composition": ["build/render_plan.json", "videos/EP###/chapters/manifest.json"],
  "slice-episode-before-audit": ["build/chapter_slice_manifest_EP###.json"],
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
const redact = redactSecrets;

function resolveEpisodeTokens(value, episode) {
  if (Array.isArray(value)) return value.map(item => resolveEpisodeTokens(item, episode));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolveEpisodeTokens(item, episode)]));
  }
  return typeof value === "string" ? value.replaceAll("EP###", episode) : value;
}

function inside(root, relative) {
  try { return assertInside(root,path.resolve(root,relative)); }
  catch { return null; }
}

function normalizeRepoPath(root, raw, episode) {
  const value = text(resolveEpisodeTokens(raw, episode)).replaceAll("\\", "/");
  if (!value || /^https?:\/\//i.test(value) || value.startsWith("-") || /[{}]/.test(value)) return null;
  let absolute;
  try { absolute=assertInside(root,path.isAbsolute(value) ? path.resolve(value) : path.resolve(root,value)); }
  catch { return null; }
  const base = path.resolve(root);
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

function projectPaths(root, paths, semantic = {}) {
  return Object.fromEntries([...new Set(paths)].sort().map(relative => {
    const projected = pathProjection(root, relative), override = semantic?.[relative];
    return [relative, override && projected.kind === "file" && !projected.unsafe ? override : projected];
  }));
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
  const unsafe = [];
  const rows = Array.isArray(args) ? resolveEpisodeTokens(args, episode) : [];
  for (let index = 0; index < rows.length; index += 1) {
    const current = text(rows[index]);
    if (!current.startsWith("--")) continue;
    const rawNext=text(resolveEpisodeTokens(rows[index + 1],episode)).replaceAll("\\","/");
    const next = normalizeRepoPath(root, rawNext, episode);
    if (!next) {
      // Not every flag value is a path (`--mode strict`), but path-shaped values at a declared
      // workflow boundary must not disappear merely because their real path escapes the project.
      if (rawNext && !/^https?:\/\//i.test(rawNext) && !rawNext.startsWith("-") && !/[{}]/.test(rawNext)
        && (rawNext.includes("/") || path.isAbsolute(rawNext) || /\.[A-Za-z0-9]{1,12}$/.test(rawNext))) unsafe.push(rawNext);
      continue;
    }
    (OUTPUT_FLAGS.has(current) ? outputs : inputs).push(next);
    index += 1;
  }
  return {inputs, outputs, unsafe};
}

function declaredPaths(root, stage, step, order, episode) {
  const explicitInputs = Array.isArray(step?.inputs) ? step.inputs : [];
  const explicitOutputs = [step?.artifact, ...(Array.isArray(step?.artifacts) ? step.artifacts : [])].filter(Boolean);
  const args = argumentPaths(root, step?.args, episode);
  const owned=workflowOwnedEvidence(root,episode,text(step?.id)), scoped=owned!==null;
  const unsafe=[...args.unsafe,...(scoped&&!owned.ok?[`step-owned-evidence:${owned.reason}`]:[])];
  const normalizeDeclared=(values,label)=>values.map(value=>{
    const normalized=normalizeRepoPath(root,value,episode);
    if(!normalized && text(value)) unsafe.push(`${label}:${text(value)}`);
    return normalized;
  }).filter(Boolean);
  const inputPaths = [
    ...normalizeDeclared(explicitInputs,"input"),
    ...args.inputs,
    ...normalizeDeclared(Object.keys(order?.inputHashes || {}),"input-hash"),
  ];
  const evidencePaths=scoped?[]:(Array.isArray(order?.result?.evidence) ? order.result.evidence.map(row => row?.path).filter(Boolean) : []);
  const staticHints=scoped?[]:(OUTPUT_HINTS[text(step?.id)] || []);
  const outputPaths = [
    ...normalizeDeclared(explicitOutputs,"output"),
    ...args.outputs,
    ...normalizeDeclared(staticHints,"output-hint"),
    ...normalizeDeclared(evidencePaths,"evidence"),
    ...normalizeDeclared(owned?.ok?owned.paths:[],"step-owned-evidence"),
  ];
  const workflow = stageWorkflow(stage);
  const stepIndex = workflow.findIndex(row => text(row?.id) === text(step?.id));
  if (!scoped && (workflow.length === 1 || stepIndex === workflow.length - 1)) {
    for (const value of Array.isArray(stage?.evidence) ? stage.evidence : []) {
      const relative = normalizeRepoPath(root, value, episode);
      if (!relative && text(value)) unsafe.push(`stage-evidence:${text(value)}`);
      else if (relative && fs.existsSync(path.resolve(root, relative))) outputPaths.push(relative);
    }
  }
  return {
    inputs: [...new Set(inputPaths)].sort(),
    outputs: [...new Set(outputPaths)].sort(),
    unsafe: [...new Set(unsafe)].sort(),
    requiredOutputs: [...new Set([...explicitOutputs, ...args.outputs, ...(owned?.ok ? owned.paths : staticHints)]
      .map(value => normalizeRepoPath(root, value, episode)).filter(Boolean))].sort(),
    outputSemantic: owned?.ok ? owned.semantic : {},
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

function currentCheckpointState({root, stage, step, order, episode, requireOutputBinding = true}) {
  if (!step) return {ok: false, reason: "workflow step is absent from the current execution map"};
  const resolvedPackage = text(step.packageScript);
  const orderPackage = text(order?.inputs?.packageScript);
  const resolvedArgs = Array.isArray(step.args) ? step.args : [];
  const orderArgs = resolveEpisodeTokens(Array.isArray(order?.inputs?.args) ? order.inputs.args : [], episode);
  if (resolvedPackage !== orderPackage || stable(resolvedArgs) !== stable(orderArgs)) {
    return {ok: false, reason: "workflow package/arguments changed since the order was created"};
  }
  const paths = declaredPaths(root, stage, step, order, episode);
  if (paths.unsafe.length) return {ok: false, reason: `workflow checkpoint contains an unsafe or foreign declared path: ${paths.unsafe.join(", ")}`};
  const inputs = projectPaths(root, paths.inputs);
  const outputs = projectPaths(root, paths.outputs, paths.outputSemantic);
  const unsafeInput = Object.values(inputs).some(row => row.unsafe || row.kind === "foreign" || row.kind === "unsupported" || row.kind === "symlink");
  const unsafeOutput = Object.values(outputs).some(row => row.unsafe || row.kind === "foreign" || row.kind === "unsupported" || row.kind === "symlink");
  if (unsafeInput || unsafeOutput) return {ok: false, reason: "workflow checkpoint contains an unsafe or foreign path"};
  const missingRequired = paths.requiredOutputs.filter(relative => outputs[relative]?.kind === "missing");
  if (missingRequired.length) return {ok: false, reason: `workflow producer output is missing: ${missingRequired.join(", ")}`};
  if (requireOutputBinding && producerLike(step) && !paths.outputs.length) return {ok: false, reason: "workflow producer has no durable output binding"};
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

// Expose the same declared-input/output contract used by resume reconciliation to the
// supervisor's live workflow boundary. A package may exit successfully without publishing its
// declared artifact; callers must validate that postcondition before treating the order as
// durably complete or reusing an existing completion.
export function workflowStepCheckpointState({root, stage, step, order, episode, requireOutputBinding = true} = {}) {
  const normalizedEpisode = text(episode).toUpperCase();
  // Direct supervisor callers may pass the persistent workflow contract rather than the full
  // execution-map stage object. Preserve the same stable stage identity used by work-order
  // synchronization so the checkpoint contract remains verifiable without weakening the map
  // path. A truly absent stage still fails closed in currentCheckpointState.
  const normalizedStage = stage && !text(stage.id)
    ? {...stage, id: text(stage.stageRunnerName) || "workflow"}
    : stage;
  return currentCheckpointState({root, stage: normalizedStage, step: resolveEpisodeTokens(step, normalizedEpisode), order, episode: normalizedEpisode, requireOutputBinding});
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

function completionAtForCheckpointAdoption(store, order) {
  const completions = (Array.isArray(store?.history) ? store.history : [])
    .filter(row => row?.event === "completed" && text(row?.orderId) === text(order?.id)
      && text(row?.status) === "completed");
  if (!completions.length) return null;
  const at = text(completions.at(-1)?.at);
  if (!Number.isFinite(Date.parse(at))) return null;
  return completions.filter(row => text(row?.at) === at).length === 1 ? at : null;
}

function capturedAtForCheckpointAdoption(completionAt) {
  let capturedAt = new Date().toISOString();
  const completionMs = Date.parse(text(completionAt));
  if (!Number.isFinite(completionMs)) return capturedAt;
  // ISO timestamps have millisecond precision, so a legitimate immediate adoption can initially
  // equal its durable completion row. Wait only for real wall time to become strictly later.
  // Never manufacture chronology: a frozen/rolled-back clock or future-dated completion remains
  // fail-closed after the bounded wait and no checkpoint is persisted by the caller.
  for (let attempt = 0; attempt < 16 && Date.parse(capturedAt) <= completionMs; attempt += 1) {
    sleep(1);
    capturedAt = new Date().toISOString();
  }
  const capturedMs = Date.parse(capturedAt);
  if (!Number.isFinite(capturedMs) || capturedMs <= completionMs)
    throw new Error("workflow checkpoint adoption clock did not advance beyond durable completion");
  return capturedAt;
}

function boundWorkflowCompletion(store, orderId, checkpoint) {
  const completionAt = text(checkpoint?.completionAt), adoptionAt = text(checkpoint?.capturedAt);
  const completionMs = Date.parse(completionAt), adoptionMs = Date.parse(adoptionAt);
  if (!Number.isFinite(completionMs) || !Number.isFinite(adoptionMs) || completionMs >= adoptionMs) return null;
  const rows = Array.isArray(store?.history) ? store.history : [];
  const completion = rows.map((row, index) => ({row, index})).filter(({row}) =>
    row?.event === "completed" && text(row?.orderId) === text(orderId) && text(row?.status) === "completed" && text(row?.at) === completionAt);
  const adoption = rows.map((row, index) => ({row, index})).filter(({row}) =>
    row?.event === "workflow-checkpoint-adopted" && text(row?.orderId) === text(orderId) && text(row?.at) === adoptionAt);
  if (completion.length !== 1 || adoption.length !== 1 || completion[0].index >= adoption[0].index) return null;
  if (rows.slice(completion[0].index + 1, adoption[0].index).some(row =>
    row?.event === "completed" && text(row?.orderId) === text(orderId) && text(row?.status) === "completed")) return null;
  return {index: completion[0].index, at: completionMs};
}

function durableWorkflowCompletionPrecedes(store, targetOrderId, successorOrderId, targetCheckpoint, successorCheckpoint) {
  const target = boundWorkflowCompletion(store, targetOrderId, targetCheckpoint);
  const successor = boundWorkflowCompletion(store, successorOrderId, successorCheckpoint);
  if (!target || !successor) return false;
  return target.index < successor.index && target.at < successor.at;
}
function checkpointSupersededByCurrentFeedbackReissue({root, store, map, episode, order, stage, step, stored, current, mismatch}) {
  // Only output-byte drift may be superseded. Contract/input/path drift remains ordinary fail-closed
  // checkpoint invalidation even when a later workflow step declares a feedback reissue.
  if (mismatch !== "workflow checkpoint drift: outputProjectionSha256") return false;
  const targetPaths = Array.isArray(current?.outputPaths) ? current.outputPaths : [];
  if (!targetPaths.length) return false;
  if (stable(stored?.inputPaths || []) !== stable(current?.inputPaths || [])) return false;
  if (stable(stored?.outputPaths || []) !== stable(current?.outputPaths || [])) return false;
  if (stable(stored?.inputProjection || {}) !== stable(current?.inputProjection || {})) return false;
  const storedProjectionPaths = Object.keys(stored?.outputProjection || {}).sort();
  if (stable(storedProjectionPaths) !== stable([...(stored?.outputPaths || [])].sort())) return false;
  if (text(stored?.outputProjectionSha256) !== digest(stored?.outputProjection || {})) return false;
  const targetCapturedAt = Date.parse(text(stored?.capturedAt));
  if (!Number.isFinite(targetCapturedAt)) return false;

  const stages = new Map((Array.isArray(map?.stages) ? map.stages : []).map(row => [text(row?.id), row]));
  const dependentStages = transitiveDependentStages(map, [stage?.id]);
  for (const candidate of Object.values(store?.orders || {})) {
    if (candidate?.id === order?.id || candidate?.type !== "RUN_STAGE_WORKFLOW" || candidate?.status !== "completed" || !workflowStageEligible(candidate?.stage)) continue;
    if (text(candidate?.episode) !== text(order?.episode) || text(candidate?.episode) !== text(episode)) continue;
    if (text(candidate?.inputs?.jobId) !== text(order?.inputs?.jobId)) continue;
    if (["recoveryToken", "batchHash", "recoveryId", "purpose", "frontierDigest"].some(field =>
      text(candidate?.inputs?.[field]) !== text(order?.inputs?.[field]))) continue;
    const successorStage = stages.get(text(candidate.stage));
    const successorStep = findStep(successorStage, candidate?.inputs?.stepId, episode);
    if (!dependentStages.has(text(successorStage?.id))) continue;
    if (text(successorStage?.next) !== text(stage?.id)) continue;
    const successorWorkflow = stageWorkflow(successorStage);
    if (!successorWorkflow.length || text(successorWorkflow.at(-1)?.id) !== text(successorStep?.id)) continue;
    if (text(step?.kind) !== "producer" || text(successorStep?.kind) !== "producer") continue;

    // This policy is intentionally narrower than arbitrary producer supersession: the successor
    // must be another invocation of the exact same package/argument contract as the target step.
    if (text(successorStep?.packageScript) !== text(step?.packageScript)
      || stable(successorStep?.args || []) !== stable(step?.args || [])) continue;

    const successorState = currentCheckpointState({root, stage: successorStage, step: successorStep, order: candidate, episode});
    if (!successorState.ok) continue;
    const successorStored = candidate?.result?.workflowCheckpoint || null;
    if (!successorStored || checkpointMismatch(successorStored, successorState.checkpoint)) continue;
    const successorCapturedAt = Date.parse(text(successorStored?.capturedAt));
    if (!Number.isFinite(successorCapturedAt) || successorCapturedAt === targetCapturedAt) continue;
    if (successorCapturedAt < targetCapturedAt) {
      if (text(stored?.adoption) !== "bounded-existing-completion" || text(successorStored?.adoption) !== "bounded-existing-completion") continue;
      if (!durableWorkflowCompletionPrecedes(store, order.id, candidate.id, stored, successorStored)) continue;
    }

    // The successor may own additional stage evidence, but every explicitly reissued target output
    // must be bound to the same current projection in both checkpoints.
    if (targetPaths.some(relative => !successorState.checkpoint.outputPaths.includes(relative)
      || stable(successorState.checkpoint.outputProjection?.[relative]) !== stable(current.outputProjection?.[relative]))) continue;
    return true;
  }
  return false;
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
  const orders = Object.values(store.orders || {}).sort((a, b) => text(a?.id).localeCompare(text(b?.id)));
  const adoptedThisPass = new Set();

  // A stage workflow completion is sealed only after supervisor.run returns.  Adopt every exact
  // current unsealed completion first so later historical-checkpoint validation is independent of
  // work-order id ordering.  This is one reconciliation transaction: an unsealed successor never
  // authorizes drift, but its newly persisted checkpoint may do so in the validation phase below.
  if (mutate) {
    for (const order of orders) {
      if (order?.type !== "RUN_STAGE_WORKFLOW" || order.status !== "completed" || !workflowStageEligible(order.stage) || order?.result?.workflowCheckpoint) continue;
      const stage = stages.get(text(order.stage));
      const step = findStep(stage, order?.inputs?.stepId, episode);
      const state = currentCheckpointState({root, stage, step, order, episode});
      if (!state.ok) continue;
      order.result = order.result && typeof order.result === "object" && !Array.isArray(order.result) ? order.result : {value: order.result};
      const completionAt = completionAtForCheckpointAdoption(store, order);
      const capturedAt = capturedAtForCheckpointAdoption(completionAt);
      order.result.workflowCheckpoint = {...state.checkpoint, capturedAt, adoption: "bounded-existing-completion", ...(completionAt ? {completionAt} : {})};
      order.updatedAt = capturedAt;
      store.history.push({at: capturedAt, event: "workflow-checkpoint-adopted", orderId: order.id, stage: order.stage, stepId: order.inputs?.stepId});
      report.adopted.push(order.id);
      report.changed = true;
      adoptedThisPass.add(order.id);
    }
  }

  for (const order of orders) {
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
      continue;
    }
    if (adoptedThisPass.has(order.id)) continue;
    const mismatch = checkpointMismatch(stored, state.checkpoint);
    if (mismatch && !checkpointSupersededByCurrentFeedbackReissue({root, store, map, episode, order, stage, step, stored, current: state.checkpoint, mismatch})) invalidRoots.set(order.id, mismatch);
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
  const file = path.join(root, "production", "EXECUTION_MAP.json");
  // The on-disk execution map is the canonical workflow contract.  A boundary
  // snapshot is allowed as a fixture/fallback, but must not shadow the current
  // map: supervisors may expose a stage-limited snapshot during resume, and
  // using it here can silently skip a completed downstream producer (notably
  // S17's generated-residual output guard).
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8"));
  return snapshot?.map?.stages ? snapshot.map : null;
}

function contextFor({root, supervisor, snapshot}) {
  let current = snapshot || null;
  if (!current && typeof supervisor?.inspectBoundary === "function") {
    try { current = supervisor.inspectBoundary(); } catch { current = null; }
  }
  const job = current?.job;
  const episode = text(job?.episode).toUpperCase();
  const jobId = text(job?.jobId);
  if (!/^EP\d{3}$/i.test(episode) || !/^[A-Za-z0-9._-]+$/.test(jobId)) return null;
  const map = loadMap(root, current);
  if (!map?.stages) return null;
  const storeFile = path.join(root, "production", "jobs", jobId, "work_orders.json");
  return {job, episode, jobId, map, storeFile, lockFile: `${storeFile}.lock`};
}

function acquireLock(lockFile) {
  fs.mkdirSync(path.dirname(lockFile), {recursive: true});
  const deadline = Date.now() + 15_000;
  for (;;) {
    try { fs.mkdirSync(lockFile); return; }
    catch (error) {
      if (error?.code !== "EEXIST") throw error;
      try {
        if (Date.now() - fs.statSync(lockFile).mtimeMs > 120_000) fs.rmSync(lockFile, {recursive: true, force: true});
      } catch {}
      if (Date.now() >= deadline) throw new Error("workflow resume cursor lock timed out");
      sleep(25);
    }
  }
}

function atomicWrite(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(temp, file);
}

export function reconcileWorkflowResumeCursor({root = process.cwd(), supervisor = null, snapshot = null, mutate = true} = {}) {
  const context = contextFor({root, supervisor, snapshot});
  if (!context || !fs.existsSync(context.storeFile)) {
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
