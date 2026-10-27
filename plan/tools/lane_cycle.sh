#!/usr/bin/env bash
# Full unattended cycle for one order: Luna implements from the Astra spec -> (no changes: Astra amends the spec) ->
# director-side suites run outside the sandbox -> Astra reviews diff + results -> CHANGES: Luna applies them -> repeat.
# Ends with the worktree change committed on a detached commit and plan/orders/<ID>/<ID>.MERGE_READY holding its SHA,
# or <ID>.BLOCKED with the reason. The director only merges MERGE_READY commits.
# Usage: plan/tools/lane_cycle.sh <WNNN> <codex> [max_rounds=4]
set -u
id="$1"; route="$2"; max="${3:-4}"; root="$(cd "$(dirname "$0")/../.." && pwd)"; cd "$root" || exit 2
case "$route" in codex) ;; *) echo "route must be codex" >&2; exit 2 ;; esac
d="plan/orders/$id"; wt=".worktrees/$id"; report="$d/$id.report.md"; spec="$d/$id-DESIGN.astra.md"
[ -f plan/tools/ask_astra.mjs ] || { echo "lane cycle stopped: independent review tool is unavailable" >&2; exit 64; }
suites=(build/tools/test_architecture_regressions.mjs build/tools/test_execution_blueprint.mjs build/tools/test_rule_registry.mjs build/tools/test_production_model_routes.mjs)
run_luna() { # $1 = order file
  rm -f "$report"
  plan/tools/lane_retry.sh "$1" "$report" "$d/$id.log" gpt-6-luna 1 >/dev/null 2>&1; }
[ -s "$report" ] || plan/tools/luna_from_spec.sh "$id" "$route" >/dev/null 2>&1
for round in $(seq 1 "$max"); do
  if ! git -C "$wt" status --short | grep -q .; then
    plan/tools/spec_amend.sh "$id" "$route" 1 >/dev/null 2>&1
    git -C "$wt" status --short | grep -q . || { echo "no changes after spec amendment" > "$d/$id.BLOCKED"; echo "$id BLOCKED"; exit 1; }
  fi
  # Direct suites from the spec plus the global guards, outside the sandbox.
  res="$d/$id.suites$round.txt"; : > "$res"
  for t in $(grep -ohE 'build/tools/test_[A-Za-z0-9_]+\.mjs' "$spec" "$report" 2>/dev/null | sort -u) "${suites[@]}"; do
    [ -f "$wt/$t" ] || continue; out="$(cd "$wt" && timeout 900 node "$t" 2>&1)"; rc=$?
    echo "[$rc] $t :: $(printf '%s' "$out" | tail -3 | tr '\n' ' ' | cut -c1-300)" >> "$res"
  done
  git -C "$wt" add -A >/dev/null 2>&1; git -C "$wt" diff --cached > "$d/$id.diff$round"
  q="$d/$id.review$round.md"
  printf '# Review %s (round %s) before merge\nYou wrote the decision spec (attached). Review the Luna diff and the suite results run outside the sandbox. Answer with a first line exactly APPROVE or CHANGES, then for CHANGES a numbered list of exact, decided changes (Luna makes no decisions). Never approve a weakened gate, a failing suite, or an Astra/Sol production route.\n' "$id" "$round" > "$q"
  node plan/tools/ask_astra.mjs "$q" --context "$spec" --context "$res" --context "$report" --context "$d/$id.diff$round" --context-bytes 120000 --effort high --max-tokens 6000 --out "$q.astra.md" >/dev/null 2>&1 || { sleep 120; continue; }
  if head -3 "$q.astra.md" | grep -q 'APPROVE'; then
    git -C "$wt" commit -qm "$id: Luna implementation of the Astra spec (Astra-approved round $round)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" >/dev/null 2>&1
    git -C "$wt" rev-parse HEAD > "$d/$id.MERGE_READY"; echo "$id MERGE_READY $(cat "$d/$id.MERGE_READY")"; exit 0
  fi
  fix="$d/$id-FIX$round.md"
  printf 'Kind: implementation\nWorker: gpt-6-luna\nDesign: %s\nTitle: %s review round %s fixes\n\nThis worktree holds your earlier %s changes. Apply every item of the Astra review %s (main checkout path C:/Users/munya/Desktop/TQP hyper/Wassup Doc/%s) on top of them, and keep the original spec %s satisfied. Luna makes no decisions: stop and report any ambiguity. Run the direct tests named in the spec. End with `%s-READY-TO-SHIP: yes|no`.\n' "$q.astra.md" "$id" "$round" "$id" "$q.astra.md" "$q.astra.md" "$spec" "$id" > "$fix"
  git add "$d" >/dev/null 2>&1; git commit -qm "plan: $id review round $round (Astra CHANGES) and Luna fix order" -- "$d" >/dev/null 2>&1
  run_luna "$fix"
done
echo "review rounds exhausted" > "$d/$id.BLOCKED"; echo "$id BLOCKED"; exit 1
