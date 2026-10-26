#!/usr/bin/env node
// 2026-10-27: gated auto-adopt failed at dependency-discovery ("exit 1 without tracked outdated rows") although hyperframes
// 0.8.200 -> 0.8.206 was outdated: npm outdated --json printed 19.5 KB (array rows for packages listed by several dependents) and
// the 12 KB output cap cut the JSON, so it never parsed. Real npm shapes below.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {collectDependencies} from "./lib/maintenance_dependencies.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("maintenance-dependencies-");
try {
  fs.mkdirSync(path.join(root, "build", "config"), {recursive: true});
  fs.writeFileSync(path.join(root, "build", "config", "maintenance_policy.json"), JSON.stringify({autoAdopt: {packages: ["hyperframes", "remotion", "@remotion/bundler", "sharp"]}}));
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({dependencies: {hyperframes: "0.8.200", remotion: "4.0.538", "@remotion/bundler": "4.0.538", sharp: "0.35.4"}}));
  const loc = (...parts) => path.win32.join("C:\\repo", "node_modules", ...parts);
  const top = (name, current, latest) => ({current, wanted: current, latest, dependent: "repo", location: loc(...name.split("/"))});
  const outdated = {
    hyperframes: top("hyperframes", "0.8.200", "0.8.206"),
    remotion: Array.from({length: 6}, () => top("remotion", "4.0.538", "4.0.539")),
    "@remotion/bundler": Array.from({length: 3}, () => top("@remotion/bundler", "4.0.538", "4.0.539")),
    sharp: [{current: "0.34.5", wanted: "0.34.5", latest: "0.35.5", dependent: "transformers", location: loc("@huggingface", "transformers", "node_modules", "sharp")}, top("sharp", "0.35.4", "0.35.5")],
    // Padding with a realistic untracked bulk so stdout exceeds the old 12 KB cap.
    ...Object.fromEntries(Array.from({length: 120}, (_, i) => [`pad-${i}`, top(`pad-${i}`, "1.0.0", "1.0.1")])),
  };
  const stdout = JSON.stringify(outdated, null, 2);
  assert.ok(stdout.length > 12000, "fixture output is larger than the old cap");
  const spawn = (command, args) => {
    const joined = args.join(" ");
    if (joined.includes("outdated")) return {status: 1, stdout, stderr: ""};
    if (joined.includes("audit")) return {status: 0, stdout: JSON.stringify({metadata: {vulnerabilities: {}}}), stderr: ""};
    return {status: 0, stdout: "3.12.0\nopencv=4.10.0\n", stderr: ""};
  };
  const result = collectDependencies({root, spawn});
  assert.ok(!result.failures?.some(row => row.check === "npm-outdated"), `npm outdated parses: ${JSON.stringify(result.failures)}`);
  const rows = Object.fromEntries((result.npmOutdated?.packages || []).map(row => [row.name, row]));
  assert.equal(rows.hyperframes?.latest, "0.8.206", "hyperframes update is proposed");
  assert.equal(rows.remotion?.current, "4.0.538", "an array row resolves to the top-level install");
  assert.equal(rows["@remotion/bundler"]?.latest, "4.0.539", "scoped array rows resolve");
  assert.equal(rows.sharp?.current, "0.35.4", "the top-level sharp row wins over a nested copy");

  const truncated = collectDependencies({root, spawn: (c, a) => a.join(" ").includes("outdated") ? {status: 1, stdout: stdout.slice(0, 5000), stderr: ""} : spawn(c, a)});
  assert.match(JSON.stringify(truncated.failures), /not parseable JSON/, "unparseable output is reported as such, never as missing rows");
} finally {
  removeTempDirSafe(root);
}
console.log("test_maintenance_dependencies: PASS (large output not truncated, array rows resolve to the top-level install, parse failures named)");
