#!/usr/bin/env bash
# Convert an order to a Luna implementation order bound to its Astra decision spec, then run it.
# Usage: plan/tools/luna_from_spec.sh <WNNN> <codex|agent-space>   (spec: plan/orders/WNNN/WNNN-DESIGN.astra.md)
# Commit the spec and order before calling (lanes work from a fresh worktree of HEAD).
set -u
id="$1"; route="$2"; root="$(cd "$(dirname "$0")/../.." && pwd)"; cd "$root" || exit 2
spec="plan/orders/$id/$id-DESIGN.astra.md"
[ -s "$spec" ] || { echo "no spec $spec" >&2; exit 2; }
order="$(ls plan/orders/$id/$id-*.md | grep -vE 'astra|SUPERSEDED|LUNA' | head -1)"
luna="plan/orders/$id/$id-LUNA.md"; [ -s "$luna" ] && skipgen=1 || skipgen=0
[ "$skipgen" = 1 ] || { printf 'Kind: implementation\nWorker: gpt-6-luna\nDesign: %s\n\n' "$spec"
  printf 'Implement exactly the Astra decision spec %s (same path in this worktree). Luna makes no design decisions: if the\n' "$spec"
  printf 'spec is ambiguous or contradicted by the code, stop and report the contradiction. The original order follows for context.\n\n'
  sed -E '/^(Kind|Worker):/d' "$order"; } > "$luna"
case "$route" in codex) export LANE_ROUTE= ;; agent-space) export LANE_ROUTE=agent-space ;; *) echo "route?" >&2; exit 2 ;; esac
plan/tools/lane_retry.sh "$luna" "plan/orders/$id/$id.report.md" "plan/orders/$id/$id.log" gpt-6-luna 1
echo "$id $(grep -oE 'READY-TO-SHIP: (yes|no)' plan/orders/$id/$id.report.md 2>/dev/null | tail -1)"
