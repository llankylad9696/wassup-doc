#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
import {runEngineOnly} from "../../build/tools/lib/director_tooling.mjs";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const lane=fs.readFileSync(path.join(root,"plan/tools/lane.sh"),"utf8");
const retire=fs.readFileSync(path.join(root,"plan/tools/retire_worktrees.sh"),"utf8");

runEngineOnly(root,"lane-worktree-dependency-junction source assertions",()=>{
  const add=lane.indexOf('git -C "$root" worktree add --detach "$wt" HEAD');
  const added=lane.indexOf('added=1',add);
  const link=lane.indexOf('cmd //c mklink /J',added);
  assert.ok(add>=0 && added>add && link>added,"junction creation follows a successful worktree add");
  assert.ok(lane.indexOf('[ "$added" = 1 ]',added)<link,"junction creation is guarded by added=1");
  assert.match(lane,/\[ -d "\$root\/node_modules" \] && \[ ! -e "\$wt\/node_modules" \]/);
  assert.match(lane,/printf '%s\\n' node_modules >> "\$wt\/.lane_links"/);
  assert.match(lane,/lane note: node_modules junction not created/);

  assert.match(lane,/mkdir -p "\$root\/\.git\/tqp-cache"/);
  assert.match(lane,/sandbox_workspace_write\.writable_roots=\[\\"\$cache_root\\"\]/);
  assert.match(lane,/cygpath -m "\$root\/\.git\/tqp-cache"/);

  const manifest=retire.indexOf(".lane_links");
  const validation=retire.indexOf("Contains('..')",manifest);
  const firstScan=retire.indexOf('-Attributes ReparsePoint');
  assert.ok(manifest>=0 && validation>manifest && firstScan>validation,"manifest entries are validated and processed before recursive reparse scanning");
  assert.match(retire,/Contains\('\.\.'\)/,"entries containing .. are refused");
  assert.match(retire,/Contains\('\/'\)/,"entries containing forward separators are refused");
  assert.match(retire,/Contains\('\\\\'\)/,"entries containing backslash separators are refused");
  assert.match(retire,/cmd \/c rmdir/,"manifest reparse points are removed with rmdir");
  assert.ok(retire.includes("if (Test-Path -LiteralPath \\$target) { Write-Output ('REFUSED lane link remains:"),"manifest targets are checked after unlink");
});
