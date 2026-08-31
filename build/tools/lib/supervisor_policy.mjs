import fs from "node:fs";
import path from "node:path";

export function loadSupervisorPolicy(root = process.cwd()) {
  const policyPath = path.join(root, "production", "SUPERVISOR_POLICY.json");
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
  const milliseconds = loadSupervisorPolicy(root).leaseTimeoutSeconds * 1000;
  if (!Number.isSafeInteger(milliseconds)) throw new Error("supervisor policy lease timeout exceeds the safe integer range");
  return milliseconds;
}
