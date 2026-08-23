import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";

const root = process.cwd();
const read = relative => JSON.parse(fs.readFileSync(path.join(root, relative), "utf8"));
const hash = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const parentPath = "build/runtime/maintenance/s15_exact_dispatch_summary.json";
const childPath = "build/runtime/maintenance/s15_verifier_repair_dispatch_summary.json";
const planPath = "assets/history/_review/s15_verifier_repair_work_order.json";
const selectionPath = "assets/history/_review/selections.json";
const canonical = (parent, child, plan, selections) => ({
  parent: {episode: parent.episode, stage: parent.stage, batchHash: parent.batchHash, recoveryId: parent.recoveryId, frontierDigest: parent.frontierDigest, counts: parent.counts, routing: parent.routing, units: parent.units},
  child: {episode: child.episode, stage: child.stage, batchHash: child.batchHash, recoveryId: child.recoveryId, frontierDigest: child.frontierDigest, status: child.status, units: child.units, activeUnits: child.activeUnits || []},
  repairPlan: {status: plan.status, units: plan.units || [], rejectedUnits: plan.rejectedUnits || []},
  exclusions: selections.verifierExclusions || null,
});
const snapshot = () => {
  const projection = canonical(read(parentPath), read(childPath), read(planPath), read(selectionPath));
  return {hash: hash(projection), projection};
};
const before = snapshot();
const run = (script, args) => {
  const result = spawnSync(process.execPath, [script, ...args], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  if (result.status !== 0) throw new Error(`${script} failed with ${result.status}: ${result.stderr || result.stdout || "no output"}`);
  return result;
};
run(".engineering-repair/compute_s15_dispatch_summary.mjs", []);
run("build/tools/reconcile_s15_verifier_exclusions.mjs", ["--episode", String(before.projection.parent.episode), "--summary", childPath]);
const after = snapshot();
const proof = {
  schemaVersion: 1,
  kind: "s15-restart-reconcile-determinism-proof",
  status: before.hash === after.hash && after.projection.child.status === "closed" && after.projection.repairPlan.units.length === 0 ? "PASS" : "FAIL",
  generatedAt: new Date().toISOString(),
  commit: spawnSync("git", ["rev-parse", "HEAD"], {cwd: root, encoding: "utf8", windowsHide: true}).stdout.trim(),
  transmissionOpened: false,
  beforeHash: before.hash,
  afterHash: after.hash,
  summariesIdentical: before.hash === after.hash,
  childSummaryClosed: after.projection.child.status === "closed",
  selectedWinnerRepairActiveUnits: after.projection.repairPlan.units.length,
  parentMissingUnits: after.projection.parent.counts.unitsActuallyRequiringNewExternalInference,
  parentExcludedUnits: after.projection.parent.counts.unitsExcludedByCanonicalVerifier || 0,
};
const target = path.join(root, "build", "runtime", "maintenance", "s15_restart_reconcile_determinism_proof.json");
const temp = `${target}.${process.pid}.tmp`;
fs.writeFileSync(temp, `${JSON.stringify(proof, null, 2)}\n`);
fs.renameSync(temp, target);
console.log(JSON.stringify(proof, null, 2));
