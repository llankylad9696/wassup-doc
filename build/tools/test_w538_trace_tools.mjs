#!/usr/bin/env node
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {testInputDigest} from "./lib/canonical_test_cache_inputs.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "w538-tool-trace-"));
const traceDir = path.join(root, ".trace");
fs.mkdirSync(traceDir);
fs.writeFileSync(path.join(root, "ffprobe.exe"), "fixture executable");
fs.writeFileSync(path.join(root, "ffmpeg.exe"), "fixture executable");
fs.writeFileSync(path.join(root, "python.exe"), "fixture executable");
fs.writeFileSync(path.join(root, "chrome-headless-shell.exe"), "fixture executable");
fs.writeFileSync(path.join(root, "input.txt"), "first");
fs.writeFileSync(path.join(root, "list.txt"), "file 'input.txt'\n");
fs.writeFileSync(path.join(root, "overlay.txt"), "overlay");
fs.writeFileSync(path.join(root, "grade.cube"), "LUT_3D_SIZE 2\n");
fs.mkdirSync(path.join(root, "real-dir"));
fs.writeFileSync(path.join(root, "real-dir", "file.txt"), "real checkout file");
fs.mkdirSync(path.join(root, "sub"));
const gitInit = childProcess.spawnSync("git", ["-c", "core.autocrlf=false", "init", "sub"], {cwd: root, shell: false, encoding: "utf8"});
assert.equal(gitInit.status, 0, gitInit.stderr);
fs.mkdirSync(path.join(root, "package"));
fs.writeFileSync(path.join(root, "package", "main.py"), "import helper\n");
fs.writeFileSync(path.join(root, "package", "helper.py"), "value = 1\n");
const pathsOnly = process.argv.includes("--paths-only");
// The traced work runs in its own child: under preship this process is already traced by the outer tracer, which
// installs once per process, so an in-process import would leave .trace empty (ship 98, 2026-10-13).
fs.writeFileSync(path.join(root, "child.mjs"), `import childProcess from "node:child_process";
import path from "node:path";
const root = process.cwd();
import fs from "node:fs";
fs.existsSync("build/channel_project.json is invalid: oops");
// Execution may be denied by a sandbox. prepare() still has to bind inputs before child_process returns the denial.
childProcess.spawnSync(path.join(root, "ffprobe.exe"), ["-v", "error", "-show_format", "input.txt"], {cwd: root, shell: false});
childProcess.spawnSync(path.join(root, "ffmpeg.exe"), ["-y", "-f", "concat", "-i", "list.txt", "-filter_complex", "movie=overlay.txt,scale=320:240", "output.mp4"], {cwd: root, shell: false});
childProcess.spawnSync(path.join(root, "ffmpeg.exe"), ["-i", "input.txt", "-vf", "mystery=foo", "output.mp4"], {cwd: root, shell: false});
childProcess.spawnSync(path.join(root, "ffmpeg.exe"), ["-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-y", "tone.wav"], {cwd: root, shell: false});
childProcess.spawnSync(path.join(root, "ffmpeg.exe"), ["-y", "-framerate", "12", "-i", "input.txt", "-ac", "2", "-sample_fmt", "s16", "tone.wav"], {cwd: root, env: {...process.env}, shell: false});
const lut = path.join(root, "grade.cube").split(String.fromCharCode(92)).join("/").replace(/^([A-Za-z]):/, "$1" + String.fromCharCode(92) + ":");
childProcess.spawnSync(path.join(root, "ffmpeg.exe"), ["-i", "input.txt", "-vf", "lut3d=file=" + lut + ":interp=tetrahedral", "-y", "graded.mp4"], {cwd: root, shell: false});
childProcess.spawnSync(path.join(root, "python.exe"), ["package/main.py"], {cwd: root, shell: false});
childProcess.spawnSync(path.join(root, "chrome-headless-shell.exe"), ["file:///outside.html"], {cwd: root, shell: false});
childProcess.execFileSync("git", ["-C", "sub", "ls-files", "--others", "-z", "--", "real-dir"]);
`);
const tracer = new URL("./lib/test_input_trace.mjs", import.meta.url).href;
const childEnv = {...process.env, TQP_TEST_TRACE_ROOT: root, TQP_TEST_TRACE_DIR: traceDir, NODE_OPTIONS: `--import=${tracer}`};
delete childEnv.TQP_TEST_TRACE_PARENT_DIRS; delete childEnv.TQP_TEST_TRACE_GENERATED_DIRS;
if (pathsOnly) childEnv.TQP_TEST_TRACE_PATHS_ONLY = "1"; else delete childEnv.TQP_TEST_TRACE_PATHS_ONLY;
const child = childProcess.spawnSync(process.execPath, ["child.mjs"], {cwd: root, env: childEnv, shell: false, encoding: "utf8"});
assert.equal(child.status, 0, child.stderr);
process.on("exit", () => {
  try {
    const records = fs.readdirSync(traceDir).filter(name => name.endsWith(".json"));
    assert.equal(records.length, 1);
    const trace = JSON.parse(fs.readFileSync(path.join(traceDir, records[0]), "utf8"));
    assert.ok(trace.reads.includes("input.txt"), "media argument is a bound input");
    assert.ok(trace.reads.includes("list.txt"), "concat list is a bound input");
    assert.ok(trace.reads.includes("overlay.txt"), "filter movie is a bound input");
    assert.ok(trace.reads.includes("grade.cube"), "an ffmpeg-escaped absolute lut3d path (C\\:/...) is unescaped and bound");
    assert.ok(![...trace.reads, ...(trace.probes || [])].some(entry => /^[A-Za-z]\/:/.test(entry)), "no drive-colon artefact paths such as C/:/... (2026-10-18 preship)");
    assert.ok(!trace.reads.some(entry => /sine=/.test(entry)) && !(trace.probes || []).some(entry => /sine=/.test(entry)), "a lavfi generator input is a filtergraph, not a file probe");
    assert.ok(!trace.reasons.includes("tool-unresolved-filter:sine"), "lavfi sine is a known generator");
    assert.ok(!trace.reasons.includes("tool-unrecognized-option:ffmpeg"), "known ffmpeg input and audio options remain traceable");
    assert.ok(![...trace.reads, ...(trace.probes || [])].some(entry => entry.includes("is invalid:")), "an in-root non-repo-path name (a stat on a message string) binds as an external input, never a malformed @probe (2026-10-18 ship)");
    assert.ok(trace.trees.includes("package"), "Python package imports are a tree input");
    assert.ok(!trace.trees.includes("real-dir"), "git -C pathspec resolves inside the selected repository");
    assert.equal(trace.reasons.includes("tool-cwd-in-root:ffprobe"), pathsOnly, "P-stage path-only identity stays conservative");
    assert.equal(trace.reasons.includes("tool-cwd-in-root:ffmpeg"), pathsOnly, "P-stage path-only identity stays conservative");
    assert.ok(trace.reasons.includes("tool-unresolved-filter:mystery"), "unknown filter fails closed");
    assert.ok(trace.reasons.includes("tool-python-untraced-reads"), "Python dynamic reads fail closed");
    assert.ok(trace.reasons.includes("tool-unresolved-chrome-content"), "page dependencies fail closed");
    const first = testInputDigest(root, "input.txt");
    const filterBefore = testInputDigest(root, "overlay.txt");
    fs.writeFileSync(path.join(root, "input.txt"), "second");
    fs.writeFileSync(path.join(root, "overlay.txt"), "new overlay");
    assert.notEqual(testInputDigest(root, "input.txt"), first, "changing a bound media input invalidates reuse");
    assert.notEqual(testInputDigest(root, "overlay.txt"), filterBefore, "changing a filter reference invalidates reuse");
    console.log("test_w538_trace_tools: PASS");
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
});
