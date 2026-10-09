import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {fileURLToPath, pathToFileURL} from "node:url";
import {computeEngineTreeHash} from "../../build/tools/lib/engine_tree.mjs";
import {VALIDATE_ONCE_CEILING_MS, qualificationDomainDigest} from "../../build/tools/lib/provider_qualification_release.mjs";

export const RECORD_RELATIVE = "build/runtime/ship/preship_pass.json";
export const VALIDATION_DOMAIN = "wassup-doc:ship-validation-identity:v1";
const sha256 = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const required = reason => ({status: "required", reason});

export function preshipIdentity({engineRoot, releaseRoot}) {
  const engine = path.resolve(engineRoot), release = path.resolve(releaseRoot);
  return {kind: "PreshipIdentityV1", engineTreeHash: computeEngineTreeHash(release).hash, packageLockSha256: sha256(fs.readFileSync(path.join(release, "package-lock.json"))), preshipScriptSha256: sha256(fs.readFileSync(path.join(engine, "plan/tools/preship_check.sh"))), nodeVersion: process.version, platform: `${process.platform}-${process.arch}`};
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
  const currentDigest = validationIdentityDigest(identity ?? preshipIdentity({engineRoot, releaseRoot}));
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
