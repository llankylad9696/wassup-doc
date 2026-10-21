#!/usr/bin/env bash
# Run the deferred offline full suite against the exact source tree adopted by a fast release.
set -uo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
engine_hash="${1:-}"
source_commit="${2:-}"
channel_root="${3:-}"
if [[ ! "$engine_hash" =~ ^[0-9a-fA-F]{64}$ || ! "$source_commit" =~ ^[0-9a-fA-F]{40}$ || -z "$channel_root" || ! -d "$channel_root" ]]; then
  echo "usage: plan/tools/deferred_full_validation.sh <engineTreeHash> <sourceCommit> <channelRoot>" >&2
  exit 2
fi
hash12="${engine_hash:0:12}"
worktree="$root/.worktrees/deferred-full"
log="$root/.tmp/deferred_full_${hash12}.log"
mkdir -p "$root/.tmp"
exec >>"$log" 2>&1
echo "DEFERRED_FULL_SUITE start engineTreeHash=$engine_hash sourceCommit=$source_commit"

write_receipts() {
  local status="$1" ended_at="$2" failed_tests_json="$3"
  node --input-type=module - "$root" "$channel_root" "$engine_hash" "$source_commit" "$status" "$ended_at" "$failed_tests_json" "$log" <<'NODE'
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
const [engineRoot, channelRoot, engineTreeHash, sourceCommit, status, endedAt, failedJson, logFile] = process.argv.slice(2);
const failedTests = JSON.parse(failedJson);
const logPath = path.relative(engineRoot, logFile).replaceAll("\\", "/");
const enginePath = path.join(engineRoot, "build/runtime/deferred_validation", `${engineTreeHash}.json`);
const channelPath = path.join(channelRoot, "build/runtime/engine_deferred_validation.json");
const startedAt = (() => {
  for (const file of [enginePath, channelPath]) {
    try {
      const prior = JSON.parse(fs.readFileSync(file, "utf8"));
      if (prior.engineTreeHash === engineTreeHash && prior.sourceCommit === sourceCommit && prior.startedAt) return prior.startedAt;
    } catch {}
  }
  return new Date().toISOString();
})();
const body = {schemaVersion: 1, engineTreeHash, sourceCommit, status, startedAt, endedAt: endedAt || null, failedTests, logPath};
for (const file of [enginePath, channelPath]) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(body, null, 2)}\n`, {flag: "wx"});
  fs.renameSync(temp, file);
}
NODE
}

write_receipts running "" '[]' || exit 1
if [ -d "$worktree" ]; then
  RETIRE_PARENT=.worktrees bash "$root/plan/tools/retire_worktrees.sh" deferred-full || {
    echo "DEFERRED_FULL_SUITE failed to retire previous worktree"
    write_receipts failed "$(date -u +%Y-%m-%dT%H:%M:%SZ)" '["worktree-retirement"]'
    exit 1
  }
fi
git -C "$root" worktree add --quiet --detach "$worktree" "$source_commit" || {
  echo "DEFERRED_FULL_SUITE failed to create validation worktree"
  write_receipts failed "$(date -u +%Y-%m-%dT%H:%M:%SZ)" '["worktree-create"]'
  exit 1
}
git -C "$worktree" checkout --quiet --detach "$source_commit" || {
  echo "DEFERRED_FULL_SUITE failed to select source commit"
  write_receipts failed "$(date -u +%Y-%m-%dT%H:%M:%SZ)" '["source-checkout"]'
  exit 1
}

if [ -d "$root/node_modules" ]; then
  root_win="$(cygpath -w "$root")"; worktree_win="$(cygpath -w "$worktree")"
  powershell.exe -NoProfile -Command "New-Item -ItemType Junction -Path (Join-Path '$worktree_win' 'node_modules') -Target (Join-Path '$root_win' 'node_modules') | Out-Null" || {
    echo "DEFERRED_FULL_SUITE failed to link the existing locked dependencies"
    write_receipts failed "$(date -u +%Y-%m-%dT%H:%M:%SZ)" '["dependency-link"]'
    exit 1
  }
fi

actual_hash="$(cd "$worktree" && node --input-type=module -e 'import {computeEngineTreeHash} from "./build/tools/lib/engine_tree.mjs"; console.log(computeEngineTreeHash(process.cwd(), "HEAD").hash)')"
if [ "$actual_hash" != "$engine_hash" ]; then
  echo "FAIL engine-tree-hash-mismatch expected=$engine_hash actual=$actual_hash"
  write_receipts failed "$(date -u +%Y-%m-%dT%H:%M:%SZ)" '["engine-tree-hash-mismatch"]'
  exit 1
fi

concurrency="$(cd "$worktree" && node --input-type=module -e 'import os from "node:os"; import {defaultTestConcurrency} from "./build/tools/lib/test_timeouts.mjs"; console.log(Math.max(1, Math.floor(defaultTestConcurrency(os.cpus().length) / 2)))')"
case "$concurrency" in ''|*[!0-9]*) concurrency=1;; esac
echo "DEFERRED_FULL_SUITE concurrency=$concurrency log=$log"
set +e
if command -v nice >/dev/null 2>&1; then
  (cd "$worktree" && HARDENING_CONCURRENCY="$concurrency" nice -n 10 node build/tools/verify_project_hardening.mjs)
else
  (cd "$worktree" && HARDENING_CONCURRENCY="$concurrency" node build/tools/verify_project_hardening.mjs)
fi
validation_rc=$?
# Stay without -e: every exit path below must write a final receipt, or P13 would wait on a "running" receipt forever.

failed_tests="$(node --input-type=module - "$log" <<'NODE'
import fs from "node:fs";
const text = fs.readFileSync(process.argv[2], "utf8");
const summaries = [...text.matchAll(/^FAILED_TESTS=([^\r\n]*)/gm)];
const tests = summaries.length
  ? summaries.at(-1)[1].split(",").map(value => value.trim()).filter(Boolean)
  : [...text.matchAll(/^FAIL\s+([^\s]+)/gm)].map(match => match[1]);
console.log(JSON.stringify([...new Set(tests)]));
NODE
)"
if [ "$validation_rc" -eq 0 ]; then
  echo "DEFERRED_FULL_SUITE status=passed"
  write_receipts passed "$(date -u +%Y-%m-%dT%H:%M:%SZ)" '[]' || exit 1
else
  echo "DEFERRED_FULL_SUITE status=failed exit=$validation_rc"
  write_receipts failed "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$failed_tests" || exit 1
fi
exit "$validation_rc"
