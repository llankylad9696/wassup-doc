#!/usr/bin/env bash
# Close the Astra-decides / Luna-implements loop: when a Luna lane stops on a spec gap or contradiction, send its report,
# the spec, the order and the code files it cites to Astra, append Astra's amendment to the spec, commit, and rerun Luna.
# Usage: plan/tools/spec_amend.sh <WNNN> <codex> [rounds=2]
set -u
id="$1"; route="$2"; rounds="${3:-2}"; root="$(cd "$(dirname "$0")/../.." && pwd)"; cd "$root" || exit 2
case "$route" in codex) ;; *) echo "route must be codex" >&2; exit 2 ;; esac
[ -f plan/tools/ask_astra.mjs ] || { echo "spec amendment stopped: independent review tool is unavailable" >&2; exit 64; }
spec="plan/orders/$id/$id-DESIGN.astra.md"; report="plan/orders/$id/$id.report.md"; luna="plan/orders/$id/$id-LUNA.md"
for round in $(seq 1 "$rounds"); do
  grep -qE "$id-READY-TO-SHIP: yes" "$report" 2>/dev/null && { echo "$id ready"; exit 0; }
  git -C ".worktrees/$id" status --short 2>/dev/null | grep -q . && { echo "$id has changes; review instead of amending"; exit 0; }
  q="plan/orders/$id/$id.amend$round.md"; ctx=()
  { echo "# Spec amendment request ($id, round $round)"
    echo "The Luna lane stopped because your decision spec is ambiguous or contradicts the real code. Its report is below."
    echo "Resolve EVERY point it raises with an explicit decision grounded in the attached code. Return only a section"
    echo "'## Amendment $round' listing each decision (what to do, exact names/fields/files), so Luna has no choice left."
    echo; echo "--- LUNA REPORT ---"; cat "$report"; } > "$q"
  for f in $(grep -oE '(build|engine|plan)/[A-Za-z0-9_./-]+\.(mjs|json|md)' "$report" | sort -u | head -12); do
    src=".worktrees/$id/$f"; [ -f "$src" ] || src="$f"; [ -f "$src" ] && ctx+=(--context "$src")
  done
  node plan/tools/ask_astra.mjs "$q" --context "$spec" --context "$luna" "${ctx[@]}" --context-bytes 60000 --effort high --max-tokens 12000 --out "$q.astra.md" || exit 1
  { printf '\n\n'; cat "$q.astra.md"; } >> "$spec"
  git add "$spec" "$q" "$q.astra.md" && git commit -qm "plan: $id spec amendment $round (Astra resolves Luna's open points)" -- "$spec" "$q" "$q.astra.md"
  git -C ".worktrees/$id" checkout -q --detach "$(git rev-parse HEAD)" 2>/dev/null
  rm -f "$report"; plan/tools/luna_from_spec.sh "$id" "$route"
done
grep -oE "$id-READY-TO-SHIP: (yes|no)" "$report" | tail -1
