#!/usr/bin/env bash
# Merge and gate a completed lane in an isolated integration worktree.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"; cd "$root"; main_root="$root"

if [ "${1:-}" = "--merge" ]; then
  [ "$#" -eq 3 ] || { echo "usage: collect_lane.sh --merge <ORDER_ID> <COMMIT_SHA>" >&2; exit 64; }
  id="$2"; lane_commit="$3"
  [[ "$id" =~ ^W[0-9A-Za-z]+$ ]] || { echo "bad order id: $id" >&2; exit 64; }
  [ -d "plan/orders/$id" ] || { echo "no order dir: plan/orders/$id" >&2; exit 64; }
  git cat-file -e "$lane_commit^{commit}" 2>/dev/null || { echo "collect refused: commit does not resolve: $lane_commit" >&2; exit 64; }
  pre="$(git rev-parse HEAD)"
  integration_name="collect-$id"
  integration="$root/.worktrees/$integration_name"
  # A previous failed collect may leave its integration worktree; a registered one is retired (retire_worktrees.sh never follows
  # links), anything else at that path is refused.
  if [ -e "$integration" ]; then
    if git worktree list --porcelain | grep -Fxq "worktree $(cygpath -m "$integration" 2>/dev/null || printf '%s' "$integration")"; then
      echo "collect note: retiring leftover integration worktree $integration_name"
      bash plan/tools/retire_worktrees.sh "$integration_name"
    fi
    [ ! -e "$integration" ] || { echo "collect refused: integration worktree exists: $integration_name" >&2; exit 64; }
  fi
  mkdir -p "$root/.worktrees"

  report="plan/orders/$id/report.md"
  if [ -f "$report" ] && git ls-tree -r --name-only "$lane_commit" -- "$report" | grep -Fxq "$report"; then
    lane_copy="plan/orders/$id/report.lane-copy.md"
    if ! git ls-files --error-unmatch "$report" >/dev/null 2>&1; then
      [ ! -e "$lane_copy" ] || { echo "collect refused: destination exists: $lane_copy" >&2; exit 64; }
      mv -- "$report" "$lane_copy"
    elif ! git diff --quiet -- "$report"; then
      # A tracked report modified in the main checkout (e.g. a dispatch's last message) would abort the final merge: keep the local
      # text as a copy and restore the committed report.
      [ ! -e "$lane_copy" ] || lane_copy="plan/orders/$id/report.lane-copy.$(date +%s).md"
      cp -- "$report" "$lane_copy" && git checkout -- "$report"
    fi
  fi

  git worktree add --detach "$integration" "$pre" >/dev/null
  if [ -d "$root/node_modules" ] && [ ! -e "$integration/node_modules" ]; then
    if node -e 'require("fs").symlinkSync(process.argv[1], process.argv[2], "junction")' "$(cygpath -w "$main_root/node_modules")" "$(cygpath -w "$integration")\\node_modules" >/dev/null 2>&1; then
      printf '%s\n' node_modules >> "$integration/.lane_links"
    else
      echo "collect note: node_modules junction not created" >&2
    fi
  fi

  if ! git -C "$integration" merge --no-ff -m "Merge $id" "$lane_commit"; then
    files="$(git -C "$integration" diff --name-only --diff-filter=U | tr '\n' ' ' | sed 's/[[:space:]]*$//')"
    git -C "$integration" merge --abort || true
    bash plan/tools/retire_worktrees.sh "$integration_name"
    echo "COLLECT_CONFLICT $id $files"
    exit 65
  fi

  test_cmd="${COLLECT_TEST_CMD:-npm.cmd run test:affected -- --base $pre}"
  windows_integration="$(cygpath -w "$integration")"
  windows_main="$(cygpath -w "$main_root")"
  windows_venv="$(cygpath -w "$main_root/build/runtime/venv-cv/Scripts/python.exe")"
  # The integration path (.worktrees/collect-<ID>) plus nested test fixture repos passes the Windows 260-character limit
  # ("Filename too long" in test_auto_repair_runner, W652 gate 2026-10-19); env-scoped git config covers fixture repos too.
  export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.longpaths GIT_CONFIG_VALUE_0=true
  set +e
  # The gate shares the git-common-dir test cache with ship preship (identity-bound, content-addressed): passes proven here
  # are reused by the next ship instead of rerunning ~all affected tests in a cold integration cache (2026-10-19).
  ( cd "$integration" && \
    TQP_VENV_CV_PYTHON="$windows_venv" \
    MAIN_WORKTREE_ROOT="$windows_main" \
    eval "$test_cmd" ) > "$root/plan/orders/$id/collect_gate.log" 2>&1
  gate_status=$?
  set -e
  # Same rule as engine:release (2026-10-27): a test that also fails at the base commit is pre-existing, reported and never blocking;
  # only a failure the merge introduces blocks. Each FAIL test reruns alone in a base worktree; any test that passes there is new.
  gate_log="$root/plan/orders/$id/collect_gate.log"
  if [ "$gate_status" -ne 0 ]; then
    mapfile -t failed_tests < <(grep -oE '^FAIL [^ ]+' "$gate_log" | cut -d' ' -f2 | sort -u)
    if [ "${#failed_tests[@]}" -gt 0 ]; then
      base_name="collect-$id-base"; base_wt="$root/.worktrees/$base_name"
      [ -e "$base_wt" ] && bash plan/tools/retire_worktrees.sh "$base_name"
      git worktree add --detach "$base_wt" "$pre" >/dev/null
      if [ -d "$main_root/node_modules" ] && [ ! -e "$base_wt/node_modules" ] && node -e 'require("fs").symlinkSync(process.argv[1], process.argv[2], "junction")' "$(cygpath -w "$main_root/node_modules")" "$(cygpath -w "$base_wt")\\node_modules" >/dev/null 2>&1; then
        printf '%s\n' node_modules >> "$base_wt/.lane_links"
      fi
      new_failures=0
      for test_file in "${failed_tests[@]}"; do
        if [ ! -f "$base_wt/$test_file" ]; then echo "COLLECT_NEW_FAILURE $test_file (absent at base ${pre:0:12})" >> "$gate_log"; new_failures=1; continue; fi
        if ( cd "$base_wt" && MAIN_WORKTREE_ROOT="$windows_main" node "$test_file" ) > "$gate_log.base.tmp" 2>&1; then
          # 2026-10-27 (W786 gate): a pool timeout under load is not a regression. Rerun alone on the merged tree too; a test that
          # passes alone on both trees failed only in the pool (load/ETIMEDOUT) and is reported, never blocking.
          if ( cd "$integration" && MAIN_WORKTREE_ROOT="$windows_main" node "$test_file" ) > "$gate_log.merged.tmp" 2>&1; then
            echo "COLLECT_LOAD_FLAKE $test_file (passes alone at base ${pre:0:12} and on the merged tree)" >> "$gate_log"
          else
            echo "COLLECT_NEW_FAILURE $test_file (passes alone at base ${pre:0:12}, fails alone merged)" >> "$gate_log"; new_failures=1
            { echo "--- merged output: $test_file"; tail -20 "$gate_log.merged.tmp"; } >> "$gate_log"
          fi
          rm -f "$gate_log.merged.tmp"
        else
          echo "COLLECT_PREEXISTING_FAILURE $test_file (also fails alone at base ${pre:0:12})" >> "$gate_log"
        fi
        { echo "--- base output: $test_file"; tail -20 "$gate_log.base.tmp"; } >> "$gate_log"
      done
      rm -f "$gate_log.base.tmp"
      bash plan/tools/retire_worktrees.sh "$base_name" >/dev/null
      if [ "$new_failures" -eq 0 ]; then echo "COLLECT_GATE_PREEXISTING_ONLY ${#failed_tests[@]} test(s) pre-existing at base or load-only" >> "$gate_log"; gate_status=0; gate_result="pass-preexisting:${#failed_tests[@]}"; fi
    fi
  fi
  if [ "$gate_status" -eq 0 ] && [ -z "${COLLECT_TEST_CMD+x}" ]; then
    # The generic affected-test discovery currently covers build/tools only. Also run
    # plan/tools tests changed by this merge or that directly name a changed plan tool.
    mapfile -t changed_plan_tools < <(git -C "$integration" diff --name-only "$pre"..HEAD -- plan/tools/)
    mapfile -t plan_tests < <(git -C "$integration" ls-files 'plan/tools/test_*.mjs')
    plan_gate_status=0
    for test_file in "${plan_tests[@]}"; do
      selected=0
      for changed_file in "${changed_plan_tools[@]}"; do
        if [ "$changed_file" = "$test_file" ]; then selected=1; break; fi
        changed_base="${changed_file##*/}"
        if grep -Fq -- "$changed_base" "$integration/$test_file"; then selected=1; break; fi
      done
      if [ "$selected" -eq 1 ]; then
        echo "COLLECT_PLAN_TEST $test_file" >> "$root/plan/orders/$id/collect_gate.log"
        if ( cd "$integration" && node "$test_file" ) >> "$root/plan/orders/$id/collect_gate.log" 2>&1; then
          echo "COLLECT_PLAN_TEST_PASS $test_file" >> "$root/plan/orders/$id/collect_gate.log"
        else
          test_status=$?
          echo "COLLECT_PLAN_TEST_FAIL $test_file status=$test_status" >> "$root/plan/orders/$id/collect_gate.log"
          plan_gate_status=1
        fi
      fi
    done
    [ "$plan_gate_status" -eq 0 ] || gate_status=1
  fi
  if [ "$gate_status" -ne 0 ]; then
    bash plan/tools/retire_worktrees.sh "$integration_name"
    echo "COLLECT_GATE_FAILED $id see plan/orders/$id/collect_gate.log"
    exit 66
  fi

  merge_commit="$(git -C "$integration" rev-parse HEAD)"
  # A batched integration can add other orders' report.md files that exist untracked in main (lane copies): move them
  # aside so the final merge cannot abort on "untracked working tree files would be overwritten" (W668 batch, 2026-10-19).
  while IFS= read -r added; do
    case "$added" in plan/orders/*/report.md) ;; *) continue ;; esac
    if [ -f "$added" ] && ! git ls-files --error-unmatch "$added" >/dev/null 2>&1; then
      copy="${added%report.md}report.lane-copy.md"; [ ! -e "$copy" ] || copy="${added%report.md}report.lane-copy.$(date +%s).md"
      mv -- "$added" "$copy"
    fi
  done < <(git -C "$integration" diff --name-only --diff-filter=A "$pre"..HEAD)
  current="$(git rev-parse HEAD)"
  if [ "$current" = "$pre" ]; then
    git merge --ff-only "$merge_commit"
  elif ! git merge --no-ff -m "Merge $id (gated at ${merge_commit:0:12})" "$merge_commit"; then
    git merge --abort || true
    # The gated merge commit stays reachable by its sha; the worktree would only block the retry.
    bash plan/tools/retire_worktrees.sh "$integration_name"
    echo "COLLECT_MAIN_MOVED_CONFLICT $id integration=$merge_commit"
    exit 67
  fi

  final_merge="$(git rev-parse HEAD)"
  printf 'COLLECTED %s merge=%s lane=%s gate=%s base=%s integration=%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$final_merge" "$lane_commit" "${gate_result:-pass}" "$pre" "$merge_commit" > "plan/orders/$id/COLLECTED.md"
  git add -f "plan/orders/$id/COLLECTED.md"
  git commit -m "$id COLLECTED"
  if [ -d ".worktrees/$id" ]; then bash plan/tools/retire_worktrees.sh "$id"; else echo "$id: no worktree"; fi
  bash plan/tools/retire_worktrees.sh "$integration_name"
  echo "COLLECT_OK $id"
  exit 0
fi

# Existing no-flag collection behavior, retained for existing callers.
for id in "$@"; do
  [[ "$id" =~ ^W[0-9A-Za-z]+$ ]] || { echo "bad order id: $id" >&2; exit 64; }
  [ -d "plan/orders/$id" ] || { echo "no order dir: plan/orders/$id" >&2; exit 65; }
  touch "plan/orders/$id/COLLECTED"; git add -f "plan/orders/$id/COLLECTED"
  if [ -d ".worktrees/$id" ]; then bash plan/tools/retire_worktrees.sh "$id"; else echo "$id: no worktree"; fi
done
df -h . | tail -1
