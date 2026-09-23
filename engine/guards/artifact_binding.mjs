/**
 * Read-only exact-head and SHA-256 artifact binding checks.
 *
 * These checks intentionally do not update manifests, checkpoints, git state,
 * or any other project file.  A caller receives a typed decision and decides
 * how to persist it through its own authorized checkpoint mechanism.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const SHA256 = /^[a-f0-9]{64}$/i;
const HEAD = /^[a-f0-9]{40}$/i;

export const BINDING_DECISION = Object.freeze({ ALLOW: "allow", REJECT: "reject" });
export const BINDING_CODE = Object.freeze({
  VALID: "ARTIFACT_BINDING_VALID",
  INVALID_INPUT: "ARTIFACT_BINDING_INVALID_INPUT",
  HEAD_MISMATCH: "ARTIFACT_EXACT_HEAD_MISMATCH",
  HASH_MISMATCH: "ARTIFACT_SHA256_MISMATCH",
  PATH_ESCAPE: "ARTIFACT_PATH_OUTSIDE_ROOT",
  MISSING: "ARTIFACT_MISSING",
  READ_ERROR: "ARTIFACT_READ_ERROR"
});

function reject(code, errors, extra = {}) {
  return {
    decision: BINDING_DECISION.REJECT,
    code,
    type: "artifact-binding",
    valid: false,
    errors,
    ...extra
  };
}

function projectPath(rootDir, artifactPath) {
  const root = path.resolve(rootDir ?? process.cwd());
  const absolute = path.resolve(root, artifactPath);
  const relative = path.relative(root, absolute);
  if (relative === "" || relative.startsWith(`..${path.sep}`) || relative === ".." || path.isAbsolute(relative)) {
    return { root, absolute, escaped: true };
  }
  return { root, absolute, escaped: false };
}

export function sha256Bytes(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

export function sha256File(filePath) {
  const stat = fs.statSync(filePath);
  if (!stat.isFile()) throw new TypeError("artifact path is not a regular file");
  return sha256Bytes(fs.readFileSync(filePath));
}

export function validateExactHeadBinding({ expectedHead, actualHead } = {}) {
  if (typeof expectedHead !== "string" || !HEAD.test(expectedHead)) {
    return reject(BINDING_CODE.INVALID_INPUT, ["expectedHead must be a 40-character commit SHA"]);
  }
  if (typeof actualHead !== "string" || !HEAD.test(actualHead)) {
    return reject(BINDING_CODE.INVALID_INPUT, ["actualHead must be a 40-character commit SHA"], {
      expectedHead
    });
  }
  const match = expectedHead.toLowerCase() === actualHead.toLowerCase();
  return {
    decision: match ? BINDING_DECISION.ALLOW : BINDING_DECISION.REJECT,
    code: match ? BINDING_CODE.VALID : BINDING_CODE.HEAD_MISMATCH,
    type: "exact-head-binding",
    valid: match,
    expectedHead: expectedHead.toLowerCase(),
    actualHead: actualHead.toLowerCase(),
    errors: match ? [] : ["artifact exact-head binding does not match live head"]
  };
}

/** Validate one on-disk artifact's exact head and SHA-256 without mutating it. */
export function validateArtifactBinding({
  artifactPath,
  expectedSha256,
  expectedHead,
  actualHead,
  rootDir = process.cwd()
} = {}) {
  if (typeof artifactPath !== "string" || artifactPath.trim() === "") {
    return reject(BINDING_CODE.INVALID_INPUT, ["artifactPath must be a non-empty string"]);
  }
  if (typeof expectedSha256 !== "string" || !SHA256.test(expectedSha256)) {
    return reject(BINDING_CODE.INVALID_INPUT, ["expectedSha256 must be a 64-character SHA-256 hex string"]);
  }
  const resolved = projectPath(rootDir, artifactPath);
  if (resolved.escaped) {
    return reject(BINDING_CODE.PATH_ESCAPE, ["artifact path escapes rootDir"], {
      artifactPath,
      rootDir: resolved.root
    });
  }
  const headDecision = validateExactHeadBinding({ expectedHead, actualHead });
  if (!headDecision.valid) return { ...headDecision, artifactPath, expectedSha256: expectedSha256.toLowerCase() };
  if (!fs.existsSync(resolved.absolute)) {
    return reject(BINDING_CODE.MISSING, ["artifact file does not exist"], {
      artifactPath,
      absolutePath: resolved.absolute,
      expectedHead: headDecision.expectedHead,
      actualHead: headDecision.actualHead,
      expectedSha256: expectedSha256.toLowerCase()
    });
  }
  let actualSha256;
  try {
    actualSha256 = sha256File(resolved.absolute);
  } catch (error) {
    return reject(BINDING_CODE.READ_ERROR, [error.message], {
      artifactPath,
      absolutePath: resolved.absolute,
      expectedHead: headDecision.expectedHead,
      actualHead: headDecision.actualHead
    });
  }
  const hashMatch = actualSha256.toLowerCase() === expectedSha256.toLowerCase();
  return {
    decision: hashMatch ? BINDING_DECISION.ALLOW : BINDING_DECISION.REJECT,
    code: hashMatch ? BINDING_CODE.VALID : BINDING_CODE.HASH_MISMATCH,
    type: "artifact-binding",
    valid: hashMatch,
    artifactPath,
    absolutePath: resolved.absolute,
    expectedHead: headDecision.expectedHead,
    actualHead: headDecision.actualHead,
    expectedSha256: expectedSha256.toLowerCase(),
    actualSha256,
    headMatch: true,
    hashMatch,
    errors: hashMatch ? [] : ["artifact SHA-256 does not match expected binding"]
  };
}

/** Evaluate a set of bindings; every member must pass for the set to pass. */
export function validateArtifactBindings(bindings, context = {}) {
  if (!Array.isArray(bindings) || bindings.length === 0) {
    return reject(BINDING_CODE.INVALID_INPUT, ["bindings must be a non-empty array"], { results: [] });
  }
  const results = bindings.map((binding) => validateArtifactBinding({ ...binding, ...context }));
  const valid = results.every((result) => result.valid);
  return {
    decision: valid ? BINDING_DECISION.ALLOW : BINDING_DECISION.REJECT,
    code: valid ? BINDING_CODE.VALID : "ARTIFACT_BINDING_SET_REJECTED",
    type: "artifact-binding-set",
    valid,
    results,
    errors: results.flatMap((result) => result.errors ?? [])
  };
}

export function assertArtifactBinding(input) {
  const decision = validateArtifactBinding(input);
  if (!decision.valid) {
    const error = new Error(decision.errors.join("; "));
    error.name = "ArtifactBindingError";
    error.decision = decision;
    throw error;
  }
  return decision;
}

