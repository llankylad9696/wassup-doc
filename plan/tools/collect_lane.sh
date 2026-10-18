#!/usr/bin/env bash
# Merge and gate a completed lane, or mark legacy lane orders COLLECTED and retire their worktrees.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"; cd "$root"

if [ "${1:-}" = "--merge" ]; then
  [ "$#" -eq 3 ] || { echo "usage: collect_lane.sh --merge <ORDER_ID> <COMMIT_SHA>" >&2; exit 64; }
  id="$2"; lane_commit="$3"
  [[ "$id" =~ ^W[0-9A-Z]+$ ]] || { echo "bad order id: $id" >&2; exit 64; }
  [ -d "plan/orders/$id" ] || { echo "no order dir: plan/orders/$id" >&2; exit 64; }
  git diff --quiet && git diff --cached --quiet || { echo "collect refused: tracked modifications in main worktree" >&2; exit 64; }
  git cat-file -e "$lane_commit^{commit}" 2>/dev/null || { echo "collect refused: commit does not resolve: $lane_commit" >&2; exit 64; }
  pre="$(git rev-parse HEAD)"

  report="plan/orders/$id/report.md"
  if [ -f "$report" ] && ! git ls-files --error-unmatch "$report" >/dev/null 2>&1 &&
     git ls-tree -r --name-only "$lane_commit" -- "$report" | grep -Fxq "$report"; then
    lane_copy="plan/orders/$id/report.lane-copy.md"
    [ ! -e "$lane_copy" ] || { echo "collect refused: destination exists: $lane_copy" >&2; exit 64; }
    mv -- "$report" "$lane_copy"
  fi

  if ! git merge --no-ff -m "Merge $id" "$lane_commit"; then
    files="$(git diff --name-only --diff-filter=U | tr '\n' ' ' | sed 's/[[:space:]]*$//')"
    git merge --abort || true
    echo "COLLECT_CONFLICT $id $files"
    exit 65
  fi

  test_cmd="${COLLECT_TEST_CMD:-npm.cmd run test:affected -- --base $pre}"
  set +e
  eval "$test_cmd" > "plan/orders/$id/collect_gate.log" 2>&1
  gate_status=$?
  set -e
  if [ "$gate_status" -ne 0 ]; then
    git revert -m 1 --no-edit HEAD
    echo "COLLECT_GATE_FAILED $id see plan/orders/$id/collect_gate.log"
    exit 66
  fi

  # The generic affected-test discovery currently covers build/tools only. Also run
  # plan/tools tests changed by this merge or that directly name a changed plan tool.
  # COLLECT_TEST_CMD is the isolated fixture override and intentionally skips this gate.
  if [ -z "${COLLECT_TEST_CMD+x}" ]; then
    mapfile -t changed_plan_tools < <(git diff --name-only "$pre"..HEAD -- plan/tools/)
    mapfile -t plan_tests < <(git ls-files 'plan/tools/test_*.mjs')
    plan_gate_status=0
    for test_file in "${plan_tests[@]}"; do
      selected=0
      for changed_file in "${changed_plan_tools[@]}"; do
        if [ "$changed_file" = "$test_file" ]; then selected=1; break; fi
        changed_base="${changed_file##*/}"
        if grep -Fq -- "$changed_base" "$test_file"; then selected=1; break; fi
      done
      if [ "$selected" -eq 1 ]; then
        echo "COLLECT_PLAN_TEST $test_file" >> "plan/orders/$id/collect_gate.log"
        if node "$test_file" >> "plan/orders/$id/collect_gate.log" 2>&1; then
          echo "COLLECT_PLAN_TEST_PASS $test_file" >> "plan/orders/$id/collect_gate.log"
        else
          test_status=$?
          echo "COLLECT_PLAN_TEST_FAIL $test_file status=$test_status" >> "plan/orders/$id/collect_gate.log"
          plan_gate_status=1
        fi
      fi
    done
    if [ "$plan_gate_status" -ne 0 ]; then
      git revert -m 1 --no-edit HEAD
      echo "COLLECT_GATE_FAILED $id see plan/orders/$id/collect_gate.log"
      exit 66
    fi
  fi

  merge_sha="$(git rev-parse HEAD)"
  printf 'COLLECTED %s merge=%s lane=%s gate=pass base=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$merge_sha" "$lane_commit" "$pre" > "plan/orders/$id/COLLECTED.md"
  git add -f "plan/orders/$id/COLLECTED.md"
  git commit -m "$id COLLECTED"
  if [ -d ".worktrees/$id" ]; then bash plan/tools/retire_worktrees.sh "$id"; else echo "$id: no worktree"; fi
  echo "COLLECT_OK $id"
  exit 0
fi

# Existing no-flag collection behavior, retained for existing callers.
for id in "$@"; do
  [[ "$id" =~ ^W[0-9A-Z]+$ ]] || { echo "bad order id: $id" >&2; exit 64; }
  [ -d "plan/orders/$id" ] || { echo "no order dir: plan/orders/$id" >&2; exit 65; }
  touch "plan/orders/$id/COLLECTED"; git add -f "plan/orders/$id/COLLECTED"
  if [ -d ".worktrees/$id" ]; then bash plan/tools/retire_worktrees.sh "$id"; else echo "$id: no worktree"; fi
done
df -h . | tail -1
