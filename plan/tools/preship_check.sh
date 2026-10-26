#!/usr/bin/env bash
# Preship selects and executes through the same canonical test inventory and resource scheduler as
# affected, critical, and all-suite validation. Successful records can be reused by engine:release
# only when the test runner proves their current input identity.
set -uo pipefail
phase_started=$SECONDS; phase_name=bootstrap
trap 'rc=$?; if [ "$rc" -ne 0 ]; then echo "PRESHIP_PHASE ${phase_name} seconds=$((SECONDS-phase_started)) status=failed"; fi' EXIT
root="${PRESHIP_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"; root="$(cd "$root" && pwd)"; cd "$root"
ledger_suite() {
  local unit="$1" outcome="$2" rc="$3"
  node --input-type=module - "$root" "$unit" "$outcome" "$rc" <<'NODE'
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {appendReuseLedgerRow, reuseComponentDigests, reuseIdentitySha256} from "./build/tools/lib/reuse_ledger.mjs";
import {reuseLedgerPath} from "./build/tools/affected_tests.mjs";
const [root, unitId, outcome, rc] = process.argv.slice(2);
const files = ["package-lock.json", "build/tools/affected_tests.mjs", "build/tools/verify_project_hardening.mjs", "plan/tools/preship_check.sh"];
const digests = Object.fromEntries(files.map(file => [file, crypto.createHash("sha256").update(fs.readFileSync(path.join(root, file))).digest("hex")]));
const components = reuseComponentDigests(digests);
const actual = outcome === "miss" ? "miss" : "ran";
appendReuseLedgerRow({ledgerPath: reuseLedgerPath(root), row: {step: "preship-suite", unitId, identitySha256: reuseIdentitySha256(components), outcome: actual,
  missReason: actual === "miss" ? `suite-failed-${rc}` : null, componentDigests: components}});
NODE
}
# Preship runs `npm ci`, which deletes node_modules. In the main checkout that node_modules is shared by running
# renders and by every lane worktree (junction), and a 2026-10-03 run there wiped it mid-render. Linked worktrees only.
if [ "$(git rev-parse --git-dir)" = "$(git rev-parse --git-common-dir)" ]; then
  echo "preship: refusing to run in the main checkout; ship_release.sh runs it in its release worktree" >&2; exit 64
fi
node build/tools/storage_preflight.mjs --root "$root" --sweep --before-ms "$(date +%s%3N)" || exit $?
base="${1:-$(git log --format=%s --grep='^release: engine ' -1 | sed -n 's/.* from \([0-9a-f]\{7,40\}\)$/\1/p')}"
[ -n "$base" ] || { echo "preship: no prior release found; using HEAD as the comparison base"; base=HEAD; }
node build/tools/lib/preship_untracked_guard.mjs "$root" || exit $?
# A clean preship checkout must be provisioned from the repository lockfile. The E2E pipeline
# fixture resolves HyperFrames from this worktree, so verify the exact pinned package before tests.
npm_version="$(npm --version 2>/dev/null || true)"
bootstrap_reused=0
if [ -n "$npm_version" ]; then
  if bootstrap_result="$(node "$root/build/tools/lib/ship_phase_reuse.mjs" bootstrap-check "$root" "$root" "$base" "$npm_version")"; then
    bootstrap_reused=1
  else
    bootstrap_check_rc=$?
    [ "$bootstrap_check_rc" -eq 3 ] || exit "$bootstrap_check_rc"
  fi
  printf '%s\n' "$bootstrap_result"
  bootstrap_source_identity="${bootstrap_result##*source=}"
fi
if [ "$bootstrap_reused" -eq 0 ]; then
if [ -n "$npm_version" ] && node plan/tools/preship_install_identity.mjs check --root "$root" --npm-version "$npm_version"; then
  echo "preship: npm ci reused (install identity unchanged)"
else
  echo "preship: install locked npm dependencies"
  npm ci --no-audit --no-fund || exit $?
  [ -n "$npm_version" ] && { node plan/tools/preship_install_identity.mjs record --root "$root" --npm-version "$npm_version" || echo "preship: note: install identity record failed (next preship reinstalls)"; }
fi
node --input-type=module <<'NODE'
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(process.cwd());
const manifestPath = path.join(root, "package.json");
const dependency = path.join(root, "node_modules", "hyperframes", "package.json");
if (!fs.existsSync(dependency)) throw new Error("preship bootstrap did not expose the locked HyperFrames package");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const pinnedVersion = manifest.devDependencies?.hyperframes || manifest.dependencies?.hyperframes;
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(String(pinnedVersion || ""))) throw new Error("preship package.json does not declare an exact HyperFrames version");
const hyperframes = JSON.parse(fs.readFileSync(dependency, "utf8"));
if (hyperframes.version !== pinnedVersion) throw new Error(`preship requires HyperFrames ${pinnedVersion}; resolved ${hyperframes.version || "unknown"}`);
const implementationFiles = [
  "build/tools/lib/model_worker_pool.mjs",
  "build/tools/lib/media_pool_adapter.mjs",
  "build/tools/fetch_history_media.mjs",
];
const present = implementationFiles.filter(relative => {
  const file = path.resolve(root, relative);
  return file.startsWith(`${root}${path.sep}`) && fs.existsSync(file) && fs.statSync(file).isFile();
});
if (!present.length) throw new Error("preship worker tests require a current engine implementation file under the worktree root");
console.log(`preship: HyperFrames ${hyperframes.version}; engine sources resolved under ${root}`);
NODE
status=$?; [ "$status" -eq 0 ] || exit "$status"
node build/tools/lib/preship_test_requirement.mjs "$base" HEAD || exit $?
node build/tools/check_undefined_identifiers.mjs || exit $?
[ -z "$npm_version" ] || node "$root/build/tools/lib/ship_phase_reuse.mjs" bootstrap-record "$root" "$root" "$base" "$npm_version" "$bootstrap_source_identity" || exit $?
fi
echo "PRESHIP_PHASE bootstrap seconds=$((SECONDS-phase_started))"
phase_started=$SECONDS
phase_name=test_pool
# Affected and all-suite tests share one scheduled pool. Every successful child
# is cached even when another child fails, so a retry executes only misses.
# Critical is covered by all. Stress remains a multi-round engine:release gate.
fast_mode=0; fast_flag=()
if [ "${PRESHIP_MODE:-}" = fast ]; then fast_mode=1; fast_flag=(--fast); fi
node build/tools/verify_project_hardening.mjs --preship-pool --base "$base" "${fast_flag[@]}"; rc=$?
ledger_suite affected-tests "$([ "$rc" -eq 0 ] && echo ran || echo miss)" "$rc" || exit $?
if [ "$fast_mode" -eq 1 ]; then
  ledger_suite critical-tests "$([ "$rc" -eq 0 ] && echo ran || echo miss)" "$rc" || exit $?
else
  ledger_suite full-hardening "$([ "$rc" -eq 0 ] && echo ran || echo miss)" "$rc" || exit $?
fi
[ "$rc" -eq 0 ] || exit "$rc"
echo "PRESHIP_PHASE test_pool seconds=$((SECONDS-phase_started))"
phase_started=$SECONDS
phase_name=validation_recorded
node --input-type=module - "$root" <<'NODE'
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {execFileSync} from "node:child_process";
import {computeEngineTreeHash} from "./build/tools/lib/engine_tree.mjs";
import {canonicalTestEvidence} from "./build/tools/affected_tests.mjs";
import {planHardeningSuite} from "./build/tools/lib/hardening_test_catalog.mjs";
import {stableStringify} from "./build/tools/protected_validation_evidence.mjs";
const root = process.argv[2], sourceCommit = String(execFileSync("git", ["rev-parse", "HEAD"], {cwd: root, encoding: "utf8"})).trim();
const engineTreeHash = computeEngineTreeHash(root, sourceCommit).hash, suites = {};
process.env.TEST_PLAN_CANDIDATE_TREE_HASH = engineTreeHash;
const fastPathMode = process.env.PRESHIP_MODE === "fast";
const inventoryMode = fastPathMode ? "critical" : "all";
const inventoryTests = planHardeningSuite(root, inventoryMode).map(name => name.includes("/") ? name.replaceAll("\\", "/") : `build/tools/${name}`);
const allEvidence = canonicalTestEvidence(root, inventoryTests, {candidateTreeHash: engineTreeHash});
const byTest = new Map(allEvidence.results.map(row => [row.test, row]));
for (const mode of fastPathMode ? ["critical"] : ["critical", "all"]) {
  const tests = planHardeningSuite(root, mode).map(name => name.includes("/") ? name.replaceAll("\\", "/") : `build/tools/${name}`);
  const rows = tests.map(test => { const row = byTest.get(test); if (!row) throw new Error(`preship evidence omits ${test}`); return row; });
  suites[mode] = {tests, identitySha256: crypto.createHash("sha256").update(stableStringify(rows.map(row => ({test: row.test, identitySha256: row.inputIdentity.identitySha256, outputSha256: row.outputSha256})))).digest("hex")};
}
const tableBody = {schemaVersion: 1, engineTreeHash, inputs: allEvidence.inputs, externalInputs: allEvidence.externalInputs, results: allEvidence.results};
const identityTable = {...tableBody, sha256: crypto.createHash("sha256").update(stableStringify(tableBody)).digest("hex")};
let fastPath = null;
if (fastPathMode) {
  const serialized = process.env.PRESHIP_FAST_PATH_JSON;
  let parsed;
  try { parsed = JSON.parse(serialized || ""); } catch { throw new Error("fast preship requires PRESHIP_FAST_PATH_JSON"); }
  if (!Array.isArray(parsed.changedPaths) || !/^[0-9a-f]{64}$/i.test(String(parsed.classifierSha256 || ""))) throw new Error("fast preship classifier evidence is malformed");
  fastPath = {changedPaths: parsed.changedPaths, classifierSha256: parsed.classifierSha256};
}
const receipt = {schemaVersion: 1, kind: "VALIDATION_RECORDED", step: "preship", sourceCommit, engineTreeHash, recordedAt: new Date().toISOString(), suites,
  ...(fastPathMode ? {deferredSuites: ["all"], fastPath} : {}), identityTable};
const file = path.join(root, "build/runtime/validation_recorded.json"), temp = `${file}.${process.pid}.tmp`;
fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(temp, `${JSON.stringify(receipt, null, 2)}\n`, {flag: "wx"}); fs.renameSync(temp, file);
console.log(`VALIDATION_RECORDED preship engineTreeHash=${engineTreeHash}`);
NODE
record_rc=$?; [ "$record_rc" -eq 0 ] || exit "$record_rc"
echo "PRESHIP_PHASE validation_recorded seconds=$((SECONDS-phase_started))"
node --input-type=module - "$root" <<'NODE'
import {readReuseLedger, summarizeReuseLedger} from "./build/tools/lib/reuse_ledger.mjs";
import {reuseLedgerPath} from "./build/tools/affected_tests.mjs";
const root = process.argv[2], rows = readReuseLedger({ledgerPath: reuseLedgerPath(root)});
if (rows.some(row => Object.keys(row.componentDigests).some(key => /(?:temp|tmp|trace|cwd|pid|ordering)/i.test(key)))) throw new Error("REUSE_REGRESSION: volatile-only component entered preship identity");
console.log(`PRESHIP_REUSE_SUMMARY ${JSON.stringify(summarizeReuseLedger(rows))}`);
NODE
