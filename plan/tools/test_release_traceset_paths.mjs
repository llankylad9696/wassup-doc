#!/usr/bin/env node
// The release commit carries every trace set its evidence references (2026-10-21: a tag without them failed verification).
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {referencedTraceSets, verifiedTraceSetPaths} from "./release_traceset_paths.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "release-tracesets-"));
try {
  const write = (relative, text) => { const file = path.join(temp, relative); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, text); };
  const body = `${JSON.stringify({schemaVersion: 1, inputPaths: ["build/tools/a.mjs"]})}\n`;
  const digest = crypto.createHash("sha256").update(body).digest("hex");
  write(`build/releases/tracesets/${digest}.json`, body);
  const evidence = {testPlan: {results: [{inputIdentity: {traceSetSha256: digest}}, {inputIdentity: {traceSetSha256: digest}}, {inputIdentity: {inputPaths: ["x"]}}]}};
  write("build/releases/e.json", JSON.stringify(evidence));
  assert.deepEqual(referencedTraceSets(evidence), [`build/releases/tracesets/${digest}.json`], "each referenced trace set is listed once");
  assert.deepEqual(verifiedTraceSetPaths(temp, "build/releases/e.json"), [`build/releases/tracesets/${digest}.json`]);
  write("build/releases/missing.json", JSON.stringify({testPlan: {results: [{inputIdentity: {traceSetSha256: "a".repeat(64)}}]}}));
  assert.throws(() => verifiedTraceSetPaths(temp, "build/releases/missing.json"), /missing trace set/u, "a referenced but absent trace set fails");
  write(`build/releases/tracesets/${digest}.json`, `${body} `);
  assert.throws(() => verifiedTraceSetPaths(temp, "build/releases/e.json"), /do not match their digest/u, "a corrupt trace set fails");
  const ship = fs.readFileSync(path.join(here, "ship_release.sh"), "utf8");
  assert.match(ship, /release_traceset_paths\.mjs" "\$rel" "\$release_path"/u, "ship_release lists the evidence trace sets");
  assert.match(ship, /git -C "\$rel" add -f --pathspec-from-file="\$release_paths_file"/u, "ship_release stages them with the evidence");
  const verifier = ship.slice(ship.indexOf("verify_release_tag() {"), ship.indexOf("node --input-type=module", ship.indexOf("verify_release_tag() {")));
  assert.match(verifier, /git -C "\$root" archive --format=tar "refs\/tags\/\$1\^\{commit\}" -- build\/releases\/tracesets \| tar -x -C "\$root"/u, "the tag verifier first writes the tag's trace sets into the engine root");
  assert.doesNotMatch(ship, /process\.argv\[1\][^\n]*"\$ship_class_json"/u, "the change-set classification (hundreds of paths) never travels on argv");
  assert.doesNotMatch(ship, /commit -q -m "release: engine \$hash from \$\{head:0:7\}" -m "Co-Authored-By: Claude Opus 5\.5 <noreply@anthropic\.com>" -- "\$projection_path" "\$release_path"/u, "the release commit is not limited to two paths");
  // 2026-10-22 ship d: the root copy rewrote ~600 just-extracted trace sets (one was still open: Permission denied), and a
  // reused tag never committed the release into the root checkout.
  const rootCopy = ship.slice(ship.indexOf("commit_release_to_root() {"), ship.indexOf("\n}\n", ship.indexOf("commit_release_to_root() {")));
  assert.match(rootCopy, /cat-file -e "HEAD:\$release_path" 2>\/dev\/null && return 0/u, "the root commit is idempotent");
  assert.match(rootCopy, /build\/releases\/tracesets\/\*\) \[ -f "\$root\/\$changed_path" \] && continue/u, "existing content-addressed trace sets are never rewritten");
  assert.equal((ship.match(/^\s*commit_release_to_root$/gmu) || []).length, 2, "a new and a reused release tag both commit the release into the root");
} finally { fs.rmSync(temp, {recursive: true, force: true}); }
console.log("test_release_traceset_paths: PASS");
