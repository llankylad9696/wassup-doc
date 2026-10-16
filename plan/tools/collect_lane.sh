#!/usr/bin/env bash
# Mark lane orders COLLECTED (W611 release train) and retire their worktrees in the same step, so an integrated lane never keeps its
# checkout (2026-10-16: collected W606 + W612 worktrees still held ~30 GB and free space fell to 8.8 GB). Retirement goes through
# retire_worktrees.sh (patch archived, links unlinked, never followed). Usage: plan/tools/collect_lane.sh W616 [W617 ...]
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"; cd "$root"
for id in "$@"; do
  [[ "$id" =~ ^W[0-9A-Z]+$ ]] || { echo "bad order id: $id" >&2; exit 64; }
  [ -d "plan/orders/$id" ] || { echo "no order dir: plan/orders/$id" >&2; exit 65; }
  touch "plan/orders/$id/COLLECTED"; git add -f "plan/orders/$id/COLLECTED"
  if [ -d ".worktrees/$id" ]; then bash plan/tools/retire_worktrees.sh "$id"; else echo "$id: no worktree"; fi
done
df -h . | tail -1
