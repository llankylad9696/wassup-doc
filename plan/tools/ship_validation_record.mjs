import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {fileURLToPath, pathToFileURL} from "node:url";
import {computeEngineTreeHash} from "../../build/tools/lib/engine_tree.mjs";
import {VALIDATE_ONCE_CEILING_MS, qualificationDomainDigest} from "../../build/tools/lib/provider_qualification_release.mjs";
import {canonicalSuiteIdentity, canonicalTestEnvironment} from "../../build/tools/affected_tests.mjs";
import {planHardeningSuite} from "../../build/tools/lib/hardening_test_catalog.mjs";
import {testInputDigest} from "../../build/tools/lib/canonical_test_cache_inputs.mjs";
import {checkPreshipCommitRange} from "../../build/tools/lib/preship_test_requirement.mjs";
import {checkPreshipUntracked} from "../../build/tools/lib/preship_untracked_guard.mjs";

export const RECORD_RELATIVE = "build/runtime/ship/preship_pass.json";
export const VALIDATION_DOMAIN = "wassup-doc:ship-validation-identity:v1";
const sha256 = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const required = reason => ({status: "required", reason});

export function preshipIdentity({engineRoot, releaseRoot}) {
  const engine = path.resolve(engineRoot), release = path.resolve(releaseRoot);
  const candidateTreeHash = computeEngineTreeHash(release).hash;
  const log = spawnSync("git", ["log", "--format=%s", "--grep=^release: engine ", "-1"], {cwd: release, encoding: "utf8", shell: false, windowsHide: true});
  if (log.error || log.status !== 0) throw Error("preship comparison base unavailable");
  const base = String(log.stdout).match(/ from ([0-9a-f]{7,40})\s*$/)?.[1] || "HEAD";
  // Content only (2026-10-22): the "all" suite identity binds every test's closure and the candidate engine tree, so an unchanged
  // value proves every preship result is reusable. The affected subset and the commit-range path list depended on the comparison
  // base, which every release commit moves, so a ship with no engine change still re-ran preship (ship h: 27 min).
  const suites = {
    all: canonicalSuiteIdentity(release, planHardeningSuite(release, "all").map(name => name.includes("/") ? name : `build/tools/${name}`), {candidateTreeHash}),
  };
  // The shell's non-test steps have a deliberately conservative declared
  // closure. The undefined-identifier scan reads all build/tools and engine
  // sources, so a lib edit must still run that step. Neither git HEAD nor the
  // release directory name is an input identity for a completed test suite.
  const inputs = ["@tree/build/tools", "@tree/engine", "build/config/affected_tests.json", "build/config/engine_tree_policy.json",
    "package.json", "package-lock.json", "node_modules/.package-lock.json", "node_modules/.tqp_install_identity.json", "node_modules/hyperframes/package.json",
    "plan/tools/preship_check.sh", "plan/tools/preship_install_identity.mjs", "plan/tools/ship_validation_record.mjs"];
  const fileHashes = inputs.map(input => ({path: input, sha256: testInputDigest(release, input)}));
  const scriptHashes = ["plan/tools/preship_check.sh", "plan/tools/ship_validation_record.mjs"].map(input => ({path: input, sha256: testInputDigest(engine, input)}));
  const requirement = checkPreshipCommitRange({root: release, base, head: "HEAD"}), untracked = checkPreshipUntracked(release);
  if (!requirement.ok || !untracked.ok) throw Error("current preship preconditions failed");
  // The commit-range rule (engine changes carry a test) is a precondition checked above, not identity.
  return {kind: "PreshipIdentityV3", fileHashes, scriptHashes,
    suites: Object.fromEntries(Object.entries(suites).map(([name, suite]) => [name, suite?.identitySha256 || null])),
    // A missing/opaque test closure cannot authorize an aggregate cache hit.
    reusable: Boolean(suites.all),
    environmentSha256: sha256(JSON.stringify(canonicalTestEnvironment())), nodeVersion: process.version, platform: `${process.platform}-${process.arch}`};
}

export function validationIdentityDigest(identity) { return qualificationDomainDigest(VALIDATION_DOMAIN, identity); }

export function checkValidation({engineRoot, releaseRoot, now = Date.now(), identity = null} = {}) {
  const file = path.join(path.resolve(engineRoot), RECORD_RELATIVE);
  if (!fs.existsSync(file)) return required("absent");
  let record;
  try {
    record = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!record || typeof record !== "object" || Array.isArray(record) || Object.keys(record).sort().join("\0") !== ["schemaVersion", "kind", "check", "identity", "identityDigest", "recordedAt"].sort().join("\0") || record.schemaVersion !== 1 || record.kind !== "ShipValidationPassV1" || record.check !== "preship" || record.identityDigest !== validationIdentityDigest(record.identity)) return required("unreadable");
  } catch { return required("unreadable"); }
  const current = identity ?? preshipIdentity({engineRoot, releaseRoot});
  if (current.reusable === false) return required("test-inputs-unavailable");
  const currentDigest = validationIdentityDigest(current);
  if (record.identityDigest !== currentDigest) return required("identity-changed");
  const dependencyLock = fs.lstatSync(path.join(path.resolve(releaseRoot), "node_modules/.package-lock.json"), {throwIfNoEntry: false});
  if (!dependencyLock?.isFile() || dependencyLock.isSymbolicLink()) return required("dependencies-missing");
  const recordedAt = Date.parse(record.recordedAt);
  if (!Number.isFinite(recordedAt) || recordedAt > now) return required("future-dated");
  if (now - recordedAt >= VALIDATE_ONCE_CEILING_MS) return required("ceiling-expired");
  return {status: "reused", identityDigest: record.identityDigest, recordedAt: record.recordedAt};
}

export function recordValidation({engineRoot, releaseRoot, now = Date.now(), identity = null} = {}) {
  const resolvedEngineRoot = path.resolve(engineRoot), resolvedReleaseRoot = path.resolve(releaseRoot), resolvedIdentity = identity ?? preshipIdentity({engineRoot: resolvedEngineRoot, releaseRoot: resolvedReleaseRoot});
  const record = {schemaVersion: 1, kind: "ShipValidationPassV1", check: "preship", identity: resolvedIdentity, identityDigest: validationIdentityDigest(resolvedIdentity), recordedAt: new Date(now).toISOString()};
  const file = path.join(resolvedEngineRoot, RECORD_RELATIVE), directory = path.dirname(file), temporary = `${file}.${process.pid}.tmp`;
  fs.mkdirSync(directory, {recursive: true});
  fs.writeFileSync(temporary, `${JSON.stringify(record, null, 2)}\n`, {flag: "wx"});
  fs.renameSync(temporary, file);
  return record;
}

export function main(argv = process.argv.slice(2), {stdout = process.stdout, stderr = process.stderr} = {}) {
  const usage = "usage: ship_validation_record <check|record> --kind preship --engine-root <dir> --release-root <dir>";
  if (argv.length !== 7 || !["check", "record"].includes(argv[0]) || argv[1] !== "--kind" || argv[2] !== "preship" || argv[3] !== "--engine-root" || !argv[4] || argv[4].startsWith("--") || argv[5] !== "--release-root" || !argv[6] || argv[6].startsWith("--")) { stderr.write(`${usage}\n`); return 2; }
  try {
    const [action, , , , engineRoot, , releaseRoot] = argv;
    if (action === "check") {
      const result = checkValidation({engineRoot, releaseRoot});
      if (result.status === "reused") { stdout.write(`VALIDATION_REUSED preship identity=${result.identityDigest} recordedAt=${result.recordedAt}\n`); return 0; }
      stdout.write(`VALIDATION_REQUIRED preship reason=${result.reason}\n`); return 3;
    }
    const record = recordValidation({engineRoot, releaseRoot});
    stdout.write(`VALIDATION_RECORDED preship identity=${record.identityDigest}\n`); return 0;
  } catch (error) { stderr.write(`VALIDATION_ERROR ${error.message}\n`); return 1; }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) process.exitCode = main();
