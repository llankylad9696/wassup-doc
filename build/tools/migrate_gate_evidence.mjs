import fs from "node:fs";
import path from "node:path";
import {storeGateEvidence,resolveGateEvidence,writeGateManifestAtomic} from "./lib/gate_evidence.mjs";

const args = process.argv.slice(2);
const flag = name => args.includes(name);
const options = new Map();
for (let index = 0; index < args.length; index++) {
  const arg = args[index];
  if (arg === "--apply" || arg === "--dry-run" || arg === "--delegation") continue;
  if (!["--root", "--manifest"].includes(arg) || !args[index + 1] || args[index + 1].startsWith("--")) {
    console.error("Usage: node build/tools/migrate_gate_evidence.mjs [--root <project-root>] [--manifest <path-relative-to-root>] [--delegation] [--dry-run|--apply]");
    process.exit(2);
  }
  options.set(arg, args[++index]);
}
const root = path.resolve(options.get("--root") || process.cwd());
// --delegation migrates the build delegation record (approvals[]) the same way as the gate manifest
// (delegatedApprovals[]); both embedded validationEvidence before W221.
const delegation = flag("--delegation");
const approvalsKey = delegation ? "approvals" : "delegatedApprovals";
const manifestPath = path.resolve(root, options.get("--manifest") || (delegation ? "build/runtime/build_delegation.json" : "build/gate_manifest.json"));
const apply = flag("--apply");
if (flag("--dry-run") && apply) {
  console.error("Choose either --dry-run or --apply");
  process.exit(2);
}

let manifest;
try { manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")); }
catch (error) { console.error(`Cannot read gate manifest: ${error.message}`); process.exit(1); }
if (!manifest || typeof manifest !== "object" || Array.isArray(manifest) || !Array.isArray(manifest[approvalsKey])) {
  console.error(`${delegation ? "Build delegation approvals" : "Gate manifest delegatedApprovals"} must be an array; refusing migration`);
  process.exit(1);
}

const planned = [];
try {
  for (const [index, approval] of manifest[approvalsKey].entries()) {
    if (!approval || typeof approval !== "object" || Array.isArray(approval)) throw new Error(`approval ${index} is malformed`);
    const hasInline = Object.hasOwn(approval, "validationEvidence");
    const hasReference = Object.hasOwn(approval, "validationEvidenceHash");
    if (hasInline && hasReference) throw new Error(`approval ${index} has both embedded evidence and a reference`);
    if (hasInline) {
      if (!approval.validationEvidence || typeof approval.validationEvidence !== "object" || Array.isArray(approval.validationEvidence))
        throw new Error(`approval ${index} has malformed embedded validation evidence`);
      planned.push({index, approval, evidence: approval.validationEvidence});
    } else if (hasReference) {
      resolveGateEvidence(root, approval.validationEvidenceHash);
    } else throw new Error(`approval ${index} has no validation evidence`);
  }
} catch (error) { console.error(`Migration validation failed: ${error.message}`); process.exit(1); }

console.log(JSON.stringify({mode: apply ? "apply" : "dry-run", manifest: path.relative(root, manifestPath).replaceAll("\\", "/"), approvalCount: manifest[approvalsKey].length, migrateCount: planned.length, estimatedInlineBytes: planned.reduce((sum, item) => sum + Buffer.byteLength(JSON.stringify(item.evidence)), 0)}));
if (!apply || planned.length === 0) process.exit(0);

try {
  for (const {approval, evidence} of planned) {
    approval.validationEvidenceHash = storeGateEvidence(root, evidence);
    delete approval.validationEvidence;
  }
  writeGateManifestAtomic(manifestPath, manifest);
  // Re-read the persisted result and verify every reference before reporting success.
  const written = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (written[approvalsKey].length !== manifest[approvalsKey].length) throw new Error("approval count changed during migration");
  for (const approval of written[approvalsKey]) resolveGateEvidence(root, approval.validationEvidenceHash);
} catch (error) { console.error(`Migration failed: ${error.message}`); process.exit(1); }
console.log("Migration complete; rerunning is safe and will not duplicate evidence.");
