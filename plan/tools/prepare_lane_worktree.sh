#!/usr/bin/env bash
# Create (or refresh) an isolated lane worktree with everything a lane needs to act on its authority:
# junctions for node_modules and build/runtime/{tools,bin,venv-cv}, the governance packet plus its
# ignored HEAD-identity sidecar, and the
# active build delegation (build/runtime/build_delegation.json is gitignored, so a bare worktree lacks it
# and lanes wrongly concluded they had no protected-engineering-repair authority, 2026-09-26).
# Usage: plan/tools/prepare_lane_worktree.sh <name>   (creates .worktrees/<name> at HEAD if missing)
set -euo pipefail
name="${1:?worktree name}"
root="$(cd "$(dirname "$0")/../.." && pwd)"
wt="$root/.worktrees/$name"
[ -d "$wt" ] || git -C "$root" worktree add -q --detach "$wt" HEAD
powershell.exe -NoProfile -Command "
  \$r='$(cygpath -w "$root")'; \$w='$(cygpath -w "$wt")'
  if (-not (Test-Path \"\$w\\node_modules\")) { New-Item -ItemType Junction -Path \"\$w\\node_modules\" -Target \"\$r\\node_modules\" | Out-Null }
  New-Item -ItemType Directory -Force \"\$w\\build\\runtime\" | Out-Null
  foreach (\$d in @('tools','bin','venv-cv')) { if ((Test-Path \"\$r\\build\\runtime\\\$d\") -and -not (Test-Path \"\$w\\build\\runtime\\\$d\")) { New-Item -ItemType Junction -Path \"\$w\\build\\runtime\\\$d\" -Target \"\$r\\build\\runtime\\\$d\" | Out-Null } }
"
cp "$root/.codex/control-packet.json" "$wt/.codex/control-packet.json"
if [ -f "$root/.codex/control-packet.runtime.json" ]; then
  cp "$root/.codex/control-packet.runtime.json" "$wt/.codex/control-packet.runtime.json"
else
  rm -f "$wt/.codex/control-packet.runtime.json"
fi
[ -f "$root/build/runtime/build_delegation.json" ] && cp "$root/build/runtime/build_delegation.json" "$wt/build/runtime/build_delegation.json"
echo "lane worktree ready: $wt"
