#!/usr/bin/env bash
# Run the W307 waves unattended: each wave's orders build in parallel (lane_build.sh), routes alternate Codex B /
# Agent.Space, max 6 at once. A wave starts only when the previous wave fully merged; on any BLOCKED order the runner
# stops so the director can act. Usage: plan/tools/wave_run.sh [first_wave_index=0]
set -u
# Run from a private snapshot so editing this file while it runs cannot corrupt it (bash reads incrementally).
if [ -z "${SCRIPT_SNAPSHOT:-}" ]; then snap="$(mktemp "${TMPDIR:-/tmp}/$(basename "$0").XXXXXX")"; cp "$0" "$snap"; SCRIPT_SNAPSHOT="$snap" SCRIPT_ORIGIN="$0" exec bash "$snap" "$@"; fi
trap 'rm -f "$SCRIPT_SNAPSHOT"' EXIT; export -n SCRIPT_SNAPSHOT SCRIPT_ORIGIN
root="$(cd "$(dirname "${SCRIPT_ORIGIN:-$0}")/../.." && pwd)"; cd "$root" || exit 2
waves=("W272" "W273 W276 W293 W294" "W274 W277 W284 W286 W295" "W299" "W275 W278 W279 W280 W281 W282" \
       "W283 W287 W288 W290" "W285 W289 W291" "W292 W296" "W297" "W298" "W301 W304" "W300" "W302" "W303")
start="${1:-0}"; log="plan/orders/W270/WAVES.progress.log"
for ((w=start; w<${#waves[@]}; w++)); do
  echo "$(date '+%F %T') wave $w start: ${waves[$w]}" >> "$log"
  i=0; pids=()
  for id in ${waves[$w]}; do
    [ -f "plan/orders/$id/$id.MERGED" ] && { echo "$(date '+%F %T') $id already merged" >> "$log"; continue; }
    route=codex  # Luna on Codex A/B (lane.sh round-robin); Agent.Space only for Astra (user 2026-10-03)
    ( sleep $((i * 30)); plan/tools/lane_build.sh "$id" "$route" >> "$log" 2>&1 ) & pids+=($!)
    i=$((i + 1))
  done
  for p in "${pids[@]}"; do wait "$p"; done
  blocked=""; for id in ${waves[$w]}; do [ -f "plan/orders/$id/$id.MERGED" ] || blocked="$blocked $id"; done
  if [ -n "$blocked" ]; then echo "$(date '+%F %T') wave $w STOPPED; not merged:$blocked" >> "$log"; echo "wave $w stopped:$blocked"; exit 1; fi
  echo "$(date '+%F %T') wave $w merged" >> "$log"
done
echo "all waves merged"
