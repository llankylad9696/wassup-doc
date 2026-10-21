import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {pStageTraceLaunch} from "./lib/p_engine_rebind.mjs";
import {TRACE_PATHS_ONLY_ENV} from "./lib/test_input_trace.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

// 2026-10-13 live profile: production P04 ran under the P-stage tracer, which hashed every read/stat (~29% of CPU over tens of
// thousands of checkpoint/page files). P-stage code identity needs only path sets, so P-stage tracing is paths-only.
const root = makeTestTempDir("p-stage-trace-");
try {
  fs.mkdirSync(path.join(root, "build/tools"), {recursive: true});
  fs.writeFileSync(path.join(root, "build/tools/data.json"), "{\"x\":1}\n");
  // The spawn covers spawn-side digests (tool binary, @git query): production P00 spent ~34% of its CPU on them (2026-10-15).
  const script = path.join(root, "trace-child.mjs");
  fs.writeFileSync(script, "import fs from \"node:fs\"; import {spawnSync} from \"node:child_process\"; fs.readFileSync(\"build/tools/data.json\", \"utf8\"); fs.statSync(\"build/tools/data.json\"); spawnSync(\"git\", [\"--version\"], {shell: false, windowsHide: true});\n");
  const run = env => {
    const result = spawnSync(process.execPath, [script], {cwd: root, env: {...process.env, ...env}, encoding: "utf8", shell: false, windowsHide: true});
    assert.equal(result.status, 0, result.stderr);
    const files = fs.readdirSync(env.TQP_TEST_TRACE_DIR).filter(name => name.endsWith(".json"));
    return files.map(name => JSON.parse(fs.readFileSync(path.join(env.TQP_TEST_TRACE_DIR, name), "utf8"))).find(body => body.reads.includes("build/tools/data.json"));
  };
  const launch = pStageTraceLaunch({root});
  assert.equal(launch.env[TRACE_PATHS_ONLY_ENV], "1", "P-stage tracing is paths-only");
  const pathsOnly = run(launch.env);
  assert.ok(pathsOnly, "paths are still recorded for stage code identity");
  assert.deepEqual(pathsOnly.observed, {}, "no per-read digests in paths-only mode");
  const full = run({...launch.env, [TRACE_PATHS_ONLY_ENV]: "0", TQP_TEST_TRACE_DIR: fs.mkdtempSync(path.join(root, "trace-full-"))});
  assert.ok(Object.keys(full.observed).includes("build/tools/data.json"), "test tracing still digests inputs");

  fs.writeFileSync(path.join(root, "build/tools/pinned.json"), "{\"pinned\":true}\n");
  fs.writeFileSync(path.join(root, "build/tools/used.json"), "{\"used\":true}\n");
  const integrityTraceScript = path.join(root, "integrity-trace-child.mjs");
  fs.writeFileSync(integrityTraceScript, `import fs from "node:fs"; import {withIntegrityReads} from ${JSON.stringify(pathToFileURL(path.resolve("build/tools/lib/test_input_trace.mjs")).href)}; withIntegrityReads(() => { fs.existsSync("build/tools/pinned.json"); fs.readFileSync("build/tools/pinned.json"); }); fs.readFileSync("build/tools/used.json");\n`);
  const integrityRun = env => {
    const result = spawnSync(process.execPath, [integrityTraceScript], {cwd: root, env: {...process.env, ...env}, encoding: "utf8", shell: false, windowsHide: true});
    assert.equal(result.status, 0, result.stderr);
    const files = fs.readdirSync(env.TQP_TEST_TRACE_DIR).filter(name => name.endsWith(".json"));
    return files.map(name => JSON.parse(fs.readFileSync(path.join(env.TQP_TEST_TRACE_DIR, name), "utf8"))).find(body => body.reads.includes("build/tools/used.json"));
  };
  const integrityPathsOnly = integrityRun({...launch.env, TQP_TEST_TRACE_DIR: fs.mkdtempSync(path.join(root, "trace-integrity-paths-"))});
  assert.ok(integrityPathsOnly, "ordinary reads remain in paths-only mode");
  assert.ok(integrityPathsOnly.reads.includes("build/tools/used.json"), "paths-only mode records consumed inputs");
  assert.ok(!integrityPathsOnly.reads.includes("build/tools/pinned.json") && !integrityPathsOnly.probes.includes("build/tools/pinned.json"), "integrity reads and probes are excluded from paths-only identity");
  const integrityFull = integrityRun({...launch.env, [TRACE_PATHS_ONLY_ENV]: "0", TQP_TEST_TRACE_DIR: fs.mkdtempSync(path.join(root, "trace-integrity-full-"))});
  assert.ok(integrityFull?.reads.includes("build/tools/pinned.json"), "full tracing conservatively records integrity reads");
  const parentTraceDir = process.env.TQP_TEST_TRACE_DIR;
  if (parentTraceDir && path.resolve(parentTraceDir) !== path.resolve(launch.traceDir)) {
    fs.mkdirSync(parentTraceDir, {recursive: true});
    for (const name of fs.readdirSync(launch.traceDir).filter(name => name.endsWith(".json")))
      fs.copyFileSync(path.join(launch.traceDir, name), path.join(parentTraceDir, name));
  }
  fs.rmSync(launch.traceDir, {recursive: true, force: true});
  console.log("test_p_stage_trace_paths_only: PASS");
} finally { removeTempDirSafe(root); }
