#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {affectedTestArguments, selectAffectedTests} from "./affected_tests.mjs";

// The real-repository override map checks. They import-scan every test file, so they live here, not in
// test_engine_release_train (a 6-12 minute fixture test that reran whenever any unrelated test file changed).
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
// Adoption replays suites in a channel checkout, which carries no plan/ director tests; scope the real override
// map to tests present in this root so the build/ fixture mappings stay checked.
const repoMap = JSON.parse(fs.readFileSync(path.join(repoRoot, "build/config/affected_tests.json"), "utf8"));
repoMap.mappings = repoMap.mappings.map(row => ({...row, tests: row.tests.filter(test => fs.existsSync(path.join(repoRoot, test)))}));
const closureCache = new Map();
for (const [fixture, test] of [
  ["build/fixtures/orders/W37/W37-ADAPT.report.md", "build/tools/test_channel_standards.mjs"],
  ["build/fixtures/orders/W63/catalog_inventory.json", "build/tools/test_hyperframes_catalog.mjs"],
  ["build/tools/test_capability_lease_fingerprint.mjs", "build/tools/test_capability_lease_fingerprint.mjs"],
  ["build/tools/test_release_marker.mjs", "build/tools/test_release_marker.mjs"],
]) {
  const selection = selectAffectedTests(repoRoot, [fixture], {map: repoMap, closureCache});
  assert(selection.tests.includes(test), `${fixture} selects its owning regression ${test}`);
}
assert.deepEqual(affectedTestArguments("build/tools/test_execution_blueprint.mjs"), ["--temp-map-projection"], "targeted blueprint tests use an isolated map projection");
assert.deepEqual(affectedTestArguments("build/tools/test_provider_contracts.mjs"), [], "unconfigured test entrypoints retain their ordinary invocation");
console.log("test_affected_tests_repo_map: PASS");
