import fs from "node:fs";
import path from "node:path";

import {compileS15RestoredResidualSupervisorHandoff} from "./s15_restored_residual_supervisor_handoff.mjs";
import {S15_RECOVERY_CONTINUATION_PATH} from "./s15_recovery_continuation.mjs";
import {assertInside} from "./files.mjs";

export const S15_RESTORED_RESIDUAL_PARENT_PLAN_PATH = "build/runtime/maintenance/s15_restored_residual_dispatch_summary.json";
export const S15_RESTORED_RESIDUAL_CONTINUATION_PLAN_PATH = "build/runtime/maintenance/s15_restored_residual_continuation_plan.json";
export const S15_RESTORED_RESIDUAL_COMPILE_LOCK_PATH = "build/runtime/maintenance/s15_restored_residual_compile.lock";

const text = value => String(value ?? "").trim();

function inside(root, relativePath) {
  try {
    const target=assertInside(root,path.resolve(root,text(relativePath).replaceAll("\\", "/")));
    return target===path.resolve(root)?null:target;
  } catch { return null; }
}

function requiredPath(root, relativePath, label) {
  const file = inside(root, relativePath);
  if (!file) throw new Error(`${label} escapes repository`);
  return file;
}

function canonicalManifestFile(root) {
  return requiredPath(root, S15_RECOVERY_CONTINUATION_PATH, "restored residual canonical manifest path");
}

function continuationPlanFile(root) {
  return requiredPath(root, S15_RESTORED_RESIDUAL_CONTINUATION_PLAN_PATH, "restored residual continuation plan path");
}

function removeUnboundContinuationPlan(root) {
  if (fs.existsSync(canonicalManifestFile(root))) return false;
  fs.rmSync(continuationPlanFile(root), {force: true});
  return true;
}

function withCompileLock(root, fn) {
  const lock = requiredPath(root, S15_RESTORED_RESIDUAL_COMPILE_LOCK_PATH, "restored residual compile lock path");
  fs.mkdirSync(path.dirname(lock), {recursive: true});
  try {
    fs.mkdirSync(lock);
  } catch (error) {
    if (error?.code === "EEXIST") throw new Error("restored residual continuation compilation is already in progress");
    throw error;
  }
  try {
    return fn();
  } finally {
    try { fs.rmSync(lock, {recursive: true, force: true}); } catch {}
  }
}

/**
 * Stable outer boundary for every operational restored-residual compile.
 *
 * The lower-level planner historically shared its diagnostic path with the immutable paid parent
 * plan and treated that diagnostic as anti-loop state. A parked retry could therefore become
 * strategy-dead on the next watch tick, while a successful direct retry could mint a second token
 * over the canonical manifest. This boundary keeps continuation diagnostics separate, removes an
 * unbound parked diagnostic before the next attempt, serializes token creation, and refuses to
 * overwrite any canonical continuation. Existing continuations must resume through the supervisor.
 */
export function compileS15RestoredResidualStable({
  root = process.cwd(),
  manifestPath = S15_RECOVERY_CONTINUATION_PATH,
  planSummaryPath = S15_RESTORED_RESIDUAL_CONTINUATION_PLAN_PATH,
  compileContinuation = compileS15RestoredResidualSupervisorHandoff,
  ...options
} = {}) {
  const normalizedManifestPath = text(manifestPath).replaceAll("\\", "/");
  if (normalizedManifestPath !== S15_RECOVERY_CONTINUATION_PATH) {
    throw new Error(`restored residual stable compile requires canonical manifest path: ${S15_RECOVERY_CONTINUATION_PATH}`);
  }
  const normalizedPlanPath = text(planSummaryPath).replaceAll("\\", "/");
  if (normalizedPlanPath !== S15_RESTORED_RESIDUAL_CONTINUATION_PLAN_PATH) {
    throw new Error(`restored residual stable compile requires continuation-only plan path: ${S15_RESTORED_RESIDUAL_CONTINUATION_PLAN_PATH}`);
  }
  if (typeof compileContinuation !== "function") throw new Error("restored residual stable compile requires a continuation compiler");

  return withCompileLock(root, () => {
    if (fs.existsSync(canonicalManifestFile(root))) {
      throw new Error("canonical exact S15 continuation already exists; resume it through the supervisor instead of minting a new recovery token");
    }
    removeUnboundContinuationPlan(root);
    try {
      const result = compileContinuation({
        ...options,
        root,
        manifestPath: S15_RECOVERY_CONTINUATION_PATH,
        planSummaryPath: S15_RESTORED_RESIDUAL_CONTINUATION_PLAN_PATH,
      });
      if (!result?.eligible) removeUnboundContinuationPlan(root);
      return result;
    } catch (error) {
      removeUnboundContinuationPlan(root);
      throw error;
    }
  });
}
