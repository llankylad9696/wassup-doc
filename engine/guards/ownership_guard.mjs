/**
 * Fail-closed path ownership decisions for the reusable S01-S30 engine.
 *
 * The guard is deliberately side-effect free: it validates a registry and
 * evaluates a proposed write set, but never creates, removes, or modifies a
 * path.  Callers must treat a rejected decision as a typed hold.
 */

import { STAGE_REGISTRY, validateStageRegistry } from "../registry/stage_registry.mjs";

const STAGE_ID = /^S(?:0[1-9]|[12][0-9]|30)$/;

export const OWNERSHIP_DECISION = Object.freeze({
  ALLOW: "allow",
  REJECT: "reject"
});

export const OWNERSHIP_CODE = Object.freeze({
  INDEX_VALID: "OWNERSHIP_INDEX_VALID",
  REGISTRY_INVALID: "OWNERSHIP_REGISTRY_INVALID",
  OVERLAP_DETECTED: "OWNERSHIP_OVERLAP_DETECTED",
  STAGE_UNKNOWN: "OWNERSHIP_STAGE_UNKNOWN",
  WRITE_SCOPE_VALID: "WRITE_SCOPE_VALID",
  WRITE_OUTSIDE_OWNER_SCOPE: "WRITE_OUTSIDE_OWNER_SCOPE",
  PATH_INVALID: "WRITE_PATH_INVALID"
});

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Convert a project-relative path to a canonical slash-separated form.
 * Absolute paths and traversal are refused rather than resolved.
 */
export function normalizeOwnedPath(value) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new TypeError("path must be a non-empty string");
  }
  const raw = value.trim().replaceAll("\\", "/");
  if (raw.startsWith("/") || /^[A-Za-z]:\//.test(raw) || raw.startsWith("//")) {
    throw new TypeError("path must be project-relative");
  }
  const segments = raw.split("/").filter(Boolean);
  if (segments.length === 0 || segments.some((segment) => segment === "." || segment === "..")) {
    throw new TypeError("path must not contain traversal segments");
  }
  return segments.join("/");
}

function pathWithin(owner, candidate) {
  return candidate === owner || candidate.startsWith(`${owner}/`);
}

function stageRows(registry) {
  const rows = [];
  for (const stage of registry) {
    if (!isObject(stage)) continue;
    const stageId = stage.id;
    const ownedPaths = Array.isArray(stage.pathOwnership?.ownedPaths)
      ? stage.pathOwnership.ownedPaths
      : [];
    for (const path of ownedPaths) {
      try {
        rows.push({ stageId, owner: stage.owner, path: normalizeOwnedPath(path) });
      } catch {
        rows.push({ stageId, owner: stage.owner, path: null, invalidPath: path });
      }
    }
  }
  return rows;
}

/**
 * Detect both exact and ancestor/descendant ownership collisions.
 */
export function detectOwnershipOverlaps(registry = STAGE_REGISTRY) {
  if (!Array.isArray(registry)) {
    return {
      decision: OWNERSHIP_DECISION.REJECT,
      code: OWNERSHIP_CODE.REGISTRY_INVALID,
      type: "ownership-index",
      valid: false,
      overlaps: [],
      errors: ["registry must be an array"]
    };
  }
  const registryResult = validateStageRegistry(registry);
  const rows = stageRows(registry);
  const errors = [...registryResult.errors];
  for (const row of rows) {
    if (!row.path) errors.push(`${row.stageId}: invalid owned path`);
  }
  const overlaps = [];
  for (let leftIndex = 0; leftIndex < rows.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < rows.length; rightIndex += 1) {
      const left = rows[leftIndex];
      const right = rows[rightIndex];
      if (!left.path || !right.path || left.stageId === right.stageId) continue;
      if (pathWithin(left.path, right.path) || pathWithin(right.path, left.path)) {
        overlaps.push({
          left: { stageId: left.stageId, path: left.path },
          right: { stageId: right.stageId, path: right.path }
        });
      }
    }
  }
  if (overlaps.length > 0) errors.push(`${overlaps.length} ownership path overlap(s)`);
  const valid = errors.length === 0;
  return {
    decision: valid ? OWNERSHIP_DECISION.ALLOW : OWNERSHIP_DECISION.REJECT,
    code: valid ? OWNERSHIP_CODE.INDEX_VALID : OWNERSHIP_CODE.OVERLAP_DETECTED,
    type: "ownership-index",
    valid,
    overlaps,
    errors
  };
}

/** Build a normalized, immutable ownership index for use by a runner. */
export function buildOwnershipIndex(registry = STAGE_REGISTRY) {
  const overlapResult = detectOwnershipOverlaps(registry);
  if (!overlapResult.valid) return overlapResult;
  const entries = stageRows(registry).map((row) => Object.freeze({ ...row }));
  const byStage = new Map();
  for (const entry of entries) {
    const current = byStage.get(entry.stageId) ?? [];
    current.push(entry.path);
    byStage.set(entry.stageId, current);
  }
  return {
    decision: OWNERSHIP_DECISION.ALLOW,
    code: OWNERSHIP_CODE.INDEX_VALID,
    type: "ownership-index",
    valid: true,
    entries: Object.freeze(entries),
    byStage: new Map([...byStage].map(([id, paths]) => [id, Object.freeze([...paths])]))
  };
}

/**
 * Decide whether every requested path is owned by the named stage.
 * No path is written by this function.
 */
export function authorizeWrites({ stageId, requestedPaths, registry = STAGE_REGISTRY } = {}) {
  const index = buildOwnershipIndex(registry);
  if (!index.valid) {
    return {
      decision: OWNERSHIP_DECISION.REJECT,
      code: index.code,
      type: "write-scope",
      stageId,
      requestedPaths: Array.isArray(requestedPaths) ? requestedPaths : [],
      allowedPaths: [],
      errors: index.errors,
      overlaps: index.overlaps
    };
  }
  if (typeof stageId !== "string" || !STAGE_ID.test(stageId) || !index.byStage.has(stageId)) {
    return {
      decision: OWNERSHIP_DECISION.REJECT,
      code: OWNERSHIP_CODE.STAGE_UNKNOWN,
      type: "write-scope",
      stageId,
      requestedPaths: Array.isArray(requestedPaths) ? requestedPaths : [],
      allowedPaths: [],
      errors: [`unknown stage: ${stageId ?? ""}`]
    };
  }
  if (!Array.isArray(requestedPaths) || requestedPaths.length === 0) {
    return {
      decision: OWNERSHIP_DECISION.REJECT,
      code: OWNERSHIP_CODE.PATH_INVALID,
      type: "write-scope",
      stageId,
      requestedPaths: [],
      allowedPaths: index.byStage.get(stageId),
      errors: ["requestedPaths must be a non-empty array"]
    };
  }
  const allowedPaths = index.byStage.get(stageId);
  const normalized = [];
  const errors = [];
  for (const requested of requestedPaths) {
    let candidate;
    try {
      candidate = normalizeOwnedPath(requested);
    } catch (error) {
      errors.push(`${String(requested)}: ${error.message}`);
      continue;
    }
    normalized.push(candidate);
    if (!allowedPaths.some((ownerPath) => pathWithin(ownerPath, candidate))) {
      const conflictingOwner = index.entries.find((entry) => pathWithin(entry.path, candidate));
      errors.push(`${candidate} is outside ${stageId} owner scope`);
      if (conflictingOwner) {
        errors.push(`${candidate} is owned by ${conflictingOwner.stageId}`);
      }
    }
  }
  const valid = errors.length === 0;
  return {
    decision: valid ? OWNERSHIP_DECISION.ALLOW : OWNERSHIP_DECISION.REJECT,
    code: valid ? OWNERSHIP_CODE.WRITE_SCOPE_VALID : OWNERSHIP_CODE.WRITE_OUTSIDE_OWNER_SCOPE,
    type: "write-scope",
    stageId,
    requestedPaths: normalized,
    allowedPaths,
    errors
  };
}

export function assertWriteScope(input) {
  const decision = authorizeWrites(input);
  if (!decision.valid && decision.decision === OWNERSHIP_DECISION.REJECT) {
    const error = new Error(decision.errors.join("; "));
    error.name = "OwnershipGuardError";
    error.decision = decision;
    throw error;
  }
  return decision;
}

