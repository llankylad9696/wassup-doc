#!/usr/bin/env bash
# Unattended build of one W270 order from its W307 schematic:
#   rebase any existing draft onto current main -> Luna implements -> director-side acceptance + global guards ->
#   pass: commit in the worktree and cherry-pick to main (plan/orders/<ID>/<ID>.MERGED)
#   fail: Luna fix order with the failing output (up to 2 fix rounds) -> else <ID>.BLOCKED.
# Usage: plan/tools/lane_build.sh <WNNN> <codex|agent-space>
set -u
# Run from a private snapshot so editing this file while it runs cannot corrupt it (bash reads incrementally).
if [ -z "${SCRIPT_SNAPSHOT:-}" ]; then snap="$(mktemp "${TMPDIR:-/tmp}/$(basename "$0").XXXXXX")"; cp "$0" "$snap"; SCRIPT_SNAPSHOT="$snap" SCRIPT_ORIGIN="$0" exec bash "$snap" "$@"; fi
trap 'rm -f "$SCRIPT_SNAPSHOT"' EXIT; export -n SCRIPT_SNAPSHOT SCRIPT_ORIGIN
id="$1"; route="$2"; root="$(cd "$(dirname "${SCRIPT_ORIGIN:-$0}")/../.." && pwd)"; cd "$root" || exit 2
d="plan/orders/$id"; wt=".worktrees/$id"; report="$d/$id.report.md"
schem="plan/orders/W270/SCHEMATICS/$id.astra.md"; index="plan/orders/W270/SCHEMATICS/INDEX.md"
[ -s "$schem" ] || { echo "no schematic $schem" > "$d/$id.BLOCKED"; exit 2; }
rm -f "$d/$id.BLOCKED" "$d/$id.MERGED"
# Scope is enforced, not requested (2026-10-04: W309E/W354/W356 changed routes, fixtures and assertions no order named).
# Every schematic lists the exact files Luna may change under "Files:" (space-separated paths or bash globs, on the
# same line or one per line until a blank line).
allowed="$(awk '/^Files:/{on=1;sub(/^Files:[[:space:]]*/,"");if(NF)print;next} on&&NF{print;next} on&&!NF{on=0}' "$schem" | tr ' ' '\n' | grep -v '^$')"
[ -n "$allowed" ] || { echo "schematic $schem has no Files: allowlist" > "$d/$id.BLOCKED"; exit 2; }
# Acceptance = every "node ..." line under the schematic's Acceptance: heading, run verbatim (engine node --test included).
acceptance="$(awk '/^Acceptance:/{on=1;next} on&&/^node /{print} on&&!/^node /&&NF{on=0}' "$schem")"
[ -n "$acceptance" ] || { echo "schematic $schem has no Acceptance: commands" > "$d/$id.BLOCKED"; exit 2; }
guards="build/tools/test_architecture_regressions.mjs build/tools/test_execution_blueprint.mjs build/tools/test_rule_registry.mjs build/tools/test_production_model_routes.mjs"

# 1. Refresh the worktree onto current main, carrying any earlier draft.
head="$(git rev-parse HEAD)"
if [ -d "$wt" ]; then
  git -C "$wt" add -A >/dev/null 2>&1
  git -C "$wt" diff --cached --binary > "$d/$id.draft.patch"
  git -C "$wt" reset -q --hard >/dev/null 2>&1; git -C "$wt" clean -fdq >/dev/null 2>&1
  git -C "$wt" checkout -q --detach "$head"
  [ -s "$d/$id.draft.patch" ] && { git -C "$wt" apply --3way "$root/$d/$id.draft.patch" >/dev/null 2>&1 || git -C "$wt" apply --reject "$root/$d/$id.draft.patch" >/dev/null 2>&1; }
fi

run_luna() { # $1 = order file
  rm -f "$report"
  case "$route" in agent-space) export LANE_ROUTE=agent-space ;; *) export LANE_ROUTE= ;; esac
  plan/tools/lane_retry.sh "$1" "$report" "$d/$id.log" "${LANE_BUILD_MODEL:-gpt-6-luna}" 1 >/dev/null 2>&1
}
write_order() { # $1 = order path, $2 = extra text file (may be empty)
  {
    printf 'Kind: implementation\nWorker: gpt-6-luna\nDesign: %s\n\n' "$schem"
    printf 'Implement order %s exactly as specified by the Astra schematic %s and the shared contract index %s\n' "$id" "$schem" "$index"
    printf '(read both from this worktree; the schematic and index override older specs in %s/*.astra.md).\n' "$d"
    printf 'Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.\n'
    printf 'Internal details the schematic does not mention (helper structure, local variable names, code layout) follow\n'
    printf 'existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or\n'
    printf 'a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft\n'
    printf 'disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn\n'
    printf 'EPERM here; the director runs them. Do not commit. End the report with `%s-READY-TO-SHIP: yes|no`.\n' "$id"
    printf 'Repo governance (failed W305/W285 before): every NEW build/config/*.json and every new test named by a package\n'
    printf 'script must be registered in exactly one tier in build/tools/lib/gate_integrity.mjs, and every new config file needs\n'
    printf 'a configCoverage entry plus a config-governance-<name> rule in build/config/rule_registry.json (copy the shape of\n'
    printf 'config-governance-supervisor-side-lane; its validator enforcement must point at the module that reads the file).\n'
    printf 'NEW tests you write use the fixture-episode helpers (build/tools/lib/fixture_episode.mjs), never a literal EP### id;\n'
    printf 'never rewrite identities in existing tests.\n'
    printf 'STRICT SCOPE: change ONLY the files listed on the schematic Files: lines; any other changed file fails verification.\n'
    printf 'Do not change test expectations, fixtures, pinned hashes, assertions, package scripts, routes or docs unless the\n'
    printf 'schematic names that exact change. Do not tidy or "improve" anything else. Follow the instructions literally.\n'
    [ -n "${2:-}" ] && [ -s "$2" ] && { printf '\n## Failures from the director run (fix these)\n'; cat "$2"; }
    printf '\n## Original order (context)\n'
    sed -E '/^(Kind|Worker|Design):/d' "$(ls "$d"/"$id"-*.md | grep -vE 'astra|SUPERSEDED|LUNA|FIX|BUILD|SESSION' | head -1)"
  } > "$1"
}

order="$d/$id-BUILD.md"; write_order "$order" ""
git add "$order" >/dev/null 2>&1; git commit -qm "plan: $id build order from W307 schematic" -- "$order" >/dev/null 2>&1
for round in 0 1 2; do
  run_luna "$order"
  # 2. Director-side verification outside the sandbox.
  res="$d/$id.verify$round.txt"; : > "$res"; fail=0
  (cd "$wt" && node "$root/plan/tools/auto_tier_targets.mjs" "$PWD") >> "$res" 2>&1
  # Verify against main's complete dependencies: lane installs skip package install scripts, so ffmpeg-static,
  # maplibre and similar were missing and failed renders/tests for environmental reasons (W318, 2026-10-03).
  if [ ! -f "$wt/node_modules/.main-junction" ] && [ -d "$root/node_modules" ]; then
    rm -rf "$wt/node_modules" 2>/dev/null
    powershell.exe -NoProfile -Command "New-Item -ItemType Junction -Path '$(cygpath -w "$wt/node_modules")' -Target '$(cygpath -w "$root/node_modules")' | Out-Null" >/dev/null 2>&1
    [ -f "$wt/node_modules/.main-junction" ] || echo "[ENV] node_modules junction to main could not be created" >> "$res"
    : > "$root/node_modules/.main-junction"
  fi
  while IFS= read -r cmd; do
    [ -n "$cmd" ] || continue
    out="$(cd "$wt" && timeout 900 bash -c "$cmd" 2>&1)"; rc=$?
    [ $rc -ne 0 ] && fail=1
    echo "[$rc] $cmd :: $(printf '%s' "$out" | grep -v '^ *at ' | tail -6 | tr '\n' ' ' | cut -c1-600)" >> "$res"
  done < <(printf '%s\n' "$acceptance"; for g in $guards; do echo "node $g"; done; echo "node build/tools/check_undefined_identifiers.mjs")
  git -C "$wt" add -A >/dev/null 2>&1
  # Lane reports/logs live in the main checkout (lane.sh -o); never carry them in the code commit (W272 merge conflict).
  git -C "$wt" reset -q -- 'plan/orders/*/*.report.md' 'plan/orders/*/*.log' >/dev/null 2>&1
  while IFS= read -r changed; do
    [ -n "$changed" ] || continue; ok=0
    while IFS= read -r pat; do [[ "$changed" == $pat ]] && { ok=1; break; }; done <<< "$allowed"
    [ $ok -eq 1 ] || { echo "[SCOPE] $changed is not on the schematic Files: allowlist; revert it" >> "$res"; fail=1; }
  done < <(git -C "$wt" diff --cached --name-only)
  if [ $fail -eq 0 ] && git -C "$wt" diff --cached --quiet; then fail=1; echo "[NOCHANGE] lane made no changes" >> "$res"; fi
  if [ $fail -eq 0 ]; then
    git -C "$wt" commit -qm "$id: Luna implementation of the W307 schematic (director-verified)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" >/dev/null 2>&1
    sha="$(git -C "$wt" rev-parse HEAD)"
    # Serialize merges into main across concurrent lane_build runs.
    while ! mkdir "$root/.tmp/merge.lock" 2>/dev/null; do sleep 5; done
    # Dirty or half-staged plan records in main made cherry-pick refuse ("local changes would be overwritten") and that
    # was misread as a conflict (W309/W317, 2026-10-03). Commit pending plan records first, under the merge lock.
    git add -- plan/orders ':!plan/orders/*/*.log' >/dev/null 2>&1
    git diff --cached --quiet || git commit -qm "plan: lane records before merging $id" >/dev/null 2>&1
    if git cherry-pick "$sha" >/dev/null 2>&1; then
      # Commit the marker under the lock: an untracked marker failed preship's clean-tree check (2026-10-03).
      git rev-parse HEAD > "$d/$id.MERGED"; git add "$d/$id.MERGED" >/dev/null 2>&1
      git commit -qm "plan: $id merged" -- "$d/$id.MERGED" >/dev/null 2>&1
      rmdir "$root/.tmp/merge.lock"; echo "$id MERGED $(cat "$d/$id.MERGED")"; exit 0
    fi
    git cherry-pick --abort >/dev/null 2>&1; rmdir "$root/.tmp/merge.lock"
    # Parallel lanes in one family edit the same files. Rebase this lane onto current main with a 3-way apply (conflict
    # markers stay in the files) and let the next Luna round resolve them by keeping both sides' intent.
    git -C "$wt" diff --binary "$sha~1" "$sha" > "$d/$id.rebase.patch"
    git -C "$wt" reset -q --hard "$(git rev-parse HEAD)" >/dev/null 2>&1; git -C "$wt" clean -fdq >/dev/null 2>&1
    git -C "$wt" apply --3way --binary "$root/$d/$id.rebase.patch" >/dev/null 2>&1
    git -C "$wt" reset -q >/dev/null 2>&1
    echo "[CONFLICT] merging onto main conflicted with lanes merged meanwhile. This worktree now holds your change rebased onto current main; files with <<<<<<< / >>>>>>> markers must be resolved by keeping BOTH sides' behaviour (main's merged work and yours). Then rerun the acceptance tests." >> "$res"
    fail=1
  fi
  [ $round -eq 2 ] && break
  order="$d/$id-FIX$((round+1)).md"; write_order "$order" "$res"
  git add "$order" "$res" >/dev/null 2>&1; git commit -qm "plan: $id fix round $((round+1))" -- "$order" "$res" >/dev/null 2>&1
done
cp "$res" "$d/$id.BLOCKED"; echo "$id BLOCKED (verification failed)"; exit 1
