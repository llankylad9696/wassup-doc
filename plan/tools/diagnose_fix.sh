#!/usr/bin/env bash
# Failure -> Astra diagnosis lane (reads code, writes the fix schematic) -> Luna lane_build (implements,
# director-side verification, merge). Opus never diagnoses (user 2026-10-03).
# Usage: plan/tools/diagnose_fix.sh <WNNN> <failures.txt> [title] [luna_route=codex]
set -u
if [ -z "${SCRIPT_SNAPSHOT:-}" ]; then snap="$(mktemp "${TMPDIR:-/tmp}/$(basename "$0").XXXXXX")"; cp "$0" "$snap"; SCRIPT_SNAPSHOT="$snap" SCRIPT_ORIGIN="$0" exec bash "$snap" "$@"; fi
trap 'rm -f "$SCRIPT_SNAPSHOT"' EXIT; export -n SCRIPT_SNAPSHOT SCRIPT_ORIGIN
id="$1"; failures="$2"; title="${3:-Fix failures}"; route="${4:-codex}"
case "$route" in codex) ;; *) echo "route must be codex" >&2; exit 2 ;; esac
root="$(cd "$(dirname "${SCRIPT_ORIGIN:-$0}")/../.." && pwd)"; cd "$root" || exit 2
d="plan/orders/$id"; schem="plan/orders/W270/SCHEMATICS/$id.astra.md"; mkdir -p "$d"
[ -s "$failures" ] || { echo "no failures file $failures"; exit 2; }
order="$d/$id-DIAGNOSE.md"
{
  printf 'Kind: diagnosis\nWorker: gpt-6-astra\n\nTitle: %s\n\n' "$title"
  printf 'Diagnose the failures below by reading the code in this worktree (run the failing commands where the sandbox\n'
  printf 'allows; child-process suites fail with spawn EPERM here). Find the root cause of each, and the class of defect if\n'
  printf 'several share one. Do not edit code. Write ONE implementation schematic at %s in the same shape as the\n' "$schem"
  printf 'other SCHEMATICS/W3xx.astra.md files: root cause per failure, exact files and edits, no open design choices for\n'
  printf 'Luna, never weaken an assertion or gate, and an Acceptance section whose lines are `node build/tools/test_*.mjs`.\n\n'
  printf '## Failures (director run on main %s)\n' "$(git rev-parse --short HEAD)"
  cat "$failures"
} > "$order"
printf 'Title: %s\nSee %s\n' "$title" "$schem" > "$d/$id-ORDER.md"
git add "$order" "$d/$id-ORDER.md" >/dev/null 2>&1; git commit -qm "plan: $id diagnosis order" -- "$order" "$d/$id-ORDER.md" >/dev/null 2>&1
plan/tools/lane_retry.sh "$order" "$d/$id.diagnosis.md" "$d/$id.diagnosis.log" gpt-6-astra 1 >/dev/null 2>&1
if [ -s ".worktrees/$id/$schem" ]; then cp ".worktrees/$id/$schem" "$schem"; fi
[ -s "$schem" ] || { echo "Astra wrote no schematic" > "$d/$id.BLOCKED"; echo "$id BLOCKED (no schematic)"; exit 1; }
git add "$schem" >/dev/null 2>&1; git commit -qm "plan: $id schematic from Astra diagnosis" -- "$schem" >/dev/null 2>&1
exec plan/tools/lane_build.sh "$id" "$route"
