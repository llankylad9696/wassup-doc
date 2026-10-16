#!/usr/bin/env bash
# Qualify a free lane model by replaying a COLLECTED order from its start commit (user 2026-10-16: "qualify the best free
# OmniRoute model"). Pass = the order's own Acceptance tests AND the hidden reference tests from the collected commit pass on
# the model's code, and it changed no file outside the reference commit's file set (+ its report). Writes a JSON verdict.
# Usage: plan/tools/qualify_free_lane.sh <order.md> <start-commit> <reference-commit> <orca:id|omniroute:id|gemini:alias> [extra test ...]
set -u
order="$1"; start="$2"; ref="$3"; model="$4"; shift 4; extra_tests=("$@")
root="$(cd "$(dirname "$0")/../.." && pwd)"
oid="$(basename "$(dirname "$order")")"; slug="$(printf '%s' "$model" | tr -c 'A-Za-z0-9' '-' | sed -E 's/-+/-/g; s/-$//')"
wt="$root/.worktrees/Q-$oid-$slug"; out="$root/.tmp/qual/$oid/$slug"; mkdir -p "$out"
[ -d "$wt" ] || git -C "$root" worktree add --detach "$wt" "$start" >/dev/null 2>&1 || { echo "worktree add failed" >&2; exit 2; }
t0=$(date +%s)
LANE_FREE_QUALIFY=1 LANE_WORKTREE="$wt" bash "$root/plan/tools/lane.sh" "$root/$order" "$out/report.md" "$out/lane.log" "$model" > "$out/dispatch.out" 2>&1
lane_rc=$?; wall=$(( $(date +%s) - t0 ))
changed="$(git -C "$wt" status --porcelain | sed -E 's/^...//' | sort)"
allowed="$(git -C "$root" diff --name-only "$start" "$ref" | sort)"
outside="$(comm -23 <(printf '%s\n' "$changed" | grep -v '^$' | grep -v '^plan/orders/' ) <(printf '%s\n' "$allowed"))"
# Hidden reference tests: the collected commit's test files, run against the candidate's implementation.
refdir="$out/reftests"; rm -rf "$refdir"; mkdir -p "$refdir"
mapfile -t reftests < <(git -C "$root" diff --name-only "$start" "$ref" | grep -E '(^|/)test_[^/]*\.mjs$')
results=()
for t in "${reftests[@]}" "${extra_tests[@]}"; do
  [ -n "$t" ] || continue
  if printf '%s\n' "${reftests[@]}" | grep -qx "$t"; then
    cp "$wt/$t" "$refdir/$(basename "$t").candidate" 2>/dev/null
    git -C "$root" show "$ref:$t" > "$wt/$t"   # reference test over the candidate's code
  fi
  ( cd "$wt" && timeout 600 node "$t" ) > "$refdir/$(basename "$t").log" 2>&1; rc=$?
  results+=("{\"test\":\"$t\",\"exit\":$rc}")
  [ -f "$refdir/$(basename "$t").candidate" ] && cp "$refdir/$(basename "$t").candidate" "$wt/$t"
done
pass=true; [ $lane_rc -eq 0 ] || pass=false; [ -z "$outside" ] || pass=false
for r in "${results[@]}"; do case "$r" in *'"exit":0}') ;; *) pass=false ;; esac; done
node -e 'const [f,...a]=process.argv.slice(1);require("fs").writeFileSync(f,JSON.stringify(JSON.parse(a[0]),null,2)+"\n")' "$out/verdict.json" \
  "{\"order\":\"$oid\",\"model\":\"$model\",\"start\":\"$start\",\"reference\":\"$ref\",\"laneExit\":$lane_rc,\"wallSec\":$wall,\"pass\":$pass,\"outsideOwnership\":$(printf '%s' "$outside" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.stringify(s.split("\n").filter(Boolean))))'),\"tests\":[$(IFS=,; echo "${results[*]}")],\"finishedAt\":\"$(date -Iseconds)\"}"
echo "$oid $model pass=$pass lane=$lane_rc wall=${wall}s -> $out/verdict.json"
