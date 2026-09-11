import fs from "node:fs";
import path from "node:path";

const DEFAULT_POLICY = { schemaVersion: 1, leaseTimeoutSeconds: 900 };

export function loadSupervisorPolicy(root = process.cwd()) {
  const targetRoot = root ?? process.cwd();
  const policyPath = path.join(targetRoot, "production", "SUPERVISOR_POLICY.json");
  if (!fs.existsSync(policyPath)) {
    if (arguments.length === 0) return { ...DEFAULT_POLICY };
    throw new Error(`cannot load canonical supervisor policy ${policyPath}: ENOENT: no such file or directory, open '${policyPath}'`);
  }
  let policy;
  try {
    policy = JSON.parse(fs.readFileSync(policyPath, "utf8"));
  } catch (error) {
    throw new Error(`cannot load canonical supervisor policy ${policyPath}: ${error.message}`);
  }
  if (policy?.schemaVersion !== 1) throw new Error("unsupported supervisor policy schemaVersion");
  if (!Number.isInteger(policy.leaseTimeoutSeconds) || policy.leaseTimeoutSeconds < 30) {
    throw new Error("supervisor policy leaseTimeoutSeconds must be an integer of at least 30");
  }
  return policy;
}

export function stageLeaseTimeoutMs(root = process.cwd()) {
  const policy = arguments.length === 0 ? { ...DEFAULT_POLICY } : loadSupervisorPolicy(root);
  const milliseconds = policy.leaseTimeoutSeconds * 1000;
  if (!Number.isSafeInteger(milliseconds)) throw new Error("supervisor policy lease timeout exceeds the safe integer range");
  return milliseconds;
}
