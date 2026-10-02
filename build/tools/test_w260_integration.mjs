import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import config from "../config/w260_baseline.json" with {type: "json"};
import {validateRetainedEvidenceManifest} from "./lib/w260_baseline.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const expectedHead = process.env.W260_EXPECTED_ENGINE_COMMIT;
assert.match(expectedHead || "", /^[0-9a-f]{40}$/);
function run(args) {
  const result = spawnSync(process.execPath, args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, `${args.join(" ")} failed\n${result.stdout}\n${result.stderr}`);
  return result;
}
run(["build/tools/freeze_w260_baseline.mjs", "--check"]);
run(["build/tools/test_stage_input_fingerprint.mjs"]);
run(["build/tools/test_hoover_retained_hashes.mjs"]);

const reportText = await fs.readFile(path.join(root, config.reportPath), "utf8");
const lines = reportText.trimEnd().split(/\r?\n/).filter(line => /^W272-READY-TO-SHIP: (yes|no)$/.test(line));
assert.equal(lines.length, 1);
assert.equal(lines[0], "W272-READY-TO-SHIP: yes", "readiness yes requires all validation commands to pass");
const manifestPath = path.join(root, config.manifestPath);
const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
assert.equal(manifest.engineCommit, expectedHead);
assert.equal(manifest.artifactAvailability, "incomplete");
const valid = await validateRetainedEvidenceManifest({repoRoot: root, config, manifest, reportText, expectedEngineCommit: expectedHead});
assert.equal(valid.ok, true, valid.errors.join("; "));
const inconsistent = {...manifest, artifactAvailability: "complete"};
const invalid = await validateRetainedEvidenceManifest({repoRoot: root, config, manifest: inconsistent, reportText, expectedEngineCommit: expectedHead});
assert.equal(invalid.ok, false, "inconsistent availability must be rejected");
process.stdout.write("W260 director integration tests passed\n");
