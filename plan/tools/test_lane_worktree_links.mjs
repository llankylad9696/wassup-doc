#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
import {runEngineOnly} from "../../build/tools/lib/director_tooling.mjs";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const lane=fs.readFileSync(path.join(root,"plan/tools/lane.sh"),"utf8");
const retire=fs.readFileSync(path.join(root,"plan/tools/retire_worktrees.sh"),"utf8");

runEngineOnly(root,"lane-worktree-dependency-junction source assertions",()=>{
  assert.doesNotMatch(lane,/agent[-_.]?space/i,"lane.sh contains no removed provider route");
  assert.match(lane,/Codex subscription is Luna\/Sol only; refusing model/,"unsupported models receive a typed refusal");
  assert.match(lane,/Astra on Codex needs LANE_ASTRA_ON_CODEX=1/,"Astra stays behind its explicit Codex opt-in");
  assert.match(lane,/route=codex-subscription; run_codex_accounts_with_wait/,"ordinary lane dispatch uses Codex and preserves quota waits");
  const functionStart=lane.indexOf("validate_codex_model() {");
  const functionEnd=lane.indexOf("\n}",functionStart)+2;
  assert.ok(functionStart>=0 && functionEnd>functionStart,"Codex model gate is present");
  const refusal=spawnSync(process.env.BASH || "bash",["-c",`${lane.slice(functionStart,functionEnd)}\nmodel=gpt-6-unsupported\nLANE_CODEX_MODEL=$model\nlog=/dev/null\nvalidate_codex_model`],{encoding:"utf8"});
  assert.equal(refusal.status,64,refusal.stderr);
  // W768b: lane worktrees are added without checkout, then sparse-checked-out (build/releases/*.json excluded).
  const add=lane.indexOf('git -C "$root" worktree add --no-checkout --detach "$wt" HEAD');
  const added=lane.indexOf('added=1',add);
  const link=lane.indexOf('symlinkSync(process.argv[1], process.argv[2], "junction")',added);
  assert.ok(add>=0 && added>add && link>added,"junction creation follows a successful worktree add");
  assert.ok(lane.indexOf('[ "$added" = 1 ]',added)<link,"junction creation is guarded by added=1");
  assert.match(lane,/\[ -d "\$root\/node_modules" \] && \[ ! -e "\$wt\/node_modules" \]/);
  assert.match(lane,/printf '%s\\n' node_modules >> "\$wt\/.lane_links"/);
  assert.match(lane,/lane note: node_modules junction not created/);

  assert.match(lane,/mkdir -p "\$root\/\.git\/tqp-cache"/);
  assert.ok(lane.includes('export TQP_TEST_LOCAL_CANONICAL_CACHE_ROOT="$(cygpath -w "$wt")" TQP_TEST_LOCAL_REUSE_LEDGER_ROOT="$(cygpath -w "$wt")"'),"lanes keep the canonical test cache in their own worktree .tmp");
  assert.match(lane,/sandbox_workspace_write\.writable_roots=\[\\"\$cache_root\\"\]/);
  assert.match(lane,/cygpath -m "\$root\/\.git\/tqp-cache"/);

  const manifest=retire.indexOf(".lane_links");
  const validation=retire.indexOf("Contains('..')",manifest);
  const firstScan=retire.indexOf('-Attributes ReparsePoint');
  assert.ok(manifest>=0 && validation>manifest && firstScan>validation,"manifest entries are validated and processed before recursive reparse scanning");
  assert.match(retire,/Contains\('\.\.'\)/,"entries containing .. are refused");
  assert.match(retire,/Contains\('\/'\)/,"entries containing forward separators are refused");
  assert.match(retire,/Contains\('\\\\'\)/,"entries containing backslash separators are refused");
  // Live probe 2026-10-18: `cmd //c mklink /J` and the quoted `cmd /c rmdir` both failed under Git Bash/PowerShell quoting.
  assert.ok(retire.includes("[IO.Directory]::Delete(\\$target, \\$false)"),"manifest reparse points are removed link-only (non-recursive)");
  assert.ok(lane.includes('symlinkSync(process.argv[1], process.argv[2], "junction")')&&!lane.includes("mklink /J"),"lane.sh creates the junction with node, not cmd mklink");
  assert.ok(retire.includes("if (Test-Path -LiteralPath \\$target) { Write-Output ('REFUSED lane link remains:"),"manifest targets are checked after unlink");
  // 2026-10-19 W671: a leftover non-worktree directory is removed only when empty and not a link; otherwise the dispatch refuses.
  const guard=lane.indexOf('worktree list --porcelain | grep -Fxq "worktree $(cygpath -m "$wt"');
  assert.ok(guard>=0 && guard<add,"the non-worktree directory guard runs before worktree creation");
  assert.match(lane,/if \[ ! -L "\$wt" \] && \[ -z "\$\(ls -A "\$wt" 2>\/dev\/null\)" \]; then rmdir "\$wt"/);
  assert.match(lane,/lane refused: \$wt exists but is not a registered git worktree/);
  // 2026-10-26 official-contract-first: ecosystem-integration orders must cite official docs, refused before any worktree exists.
  const docsGate=lane.indexOf("cites no official docs on a 'Design refs:' line");
  assert.ok(docsGate>=0 && docsGate<add,"orders changing HyperFrames/Remotion/catalog/provider code are refused without official docs, before worktree creation");
  assert.match(lane,/\^Design refs:\.\*\(\/docs\/\|https\?:\/\/\)/);
});
