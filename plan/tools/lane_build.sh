#!/usr/bin/env bash
# Unattended build of one W270 order from its W307 schematic:
#   Luna implements once -> director-side acceptance + global guards ->
#   pass: commit in the worktree and cherry-pick to main (plan/orders/<ID>/<ID>.MERGED)
#   fail: retain verify0 evidence and stop with <ID>.BLOCKED.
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
acceptance="$(awk '/^Acceptance:/{on=1;next} on&&/^(node|bash) /{print} on&&!/^(node|bash) /&&NF{on=0}' "$schem")"
[ -n "$acceptance" ] || { echo "schematic $schem has no Acceptance: commands" > "$d/$id.BLOCKED"; exit 2; }
guards="build/tools/test_architecture_regressions.mjs build/tools/test_execution_blueprint.mjs build/tools/test_rule_registry.mjs build/tools/test_production_model_routes.mjs"
guard_versions="$(for file in $guards; do sha256sum "$file"; done)"
schematic_sha="$(sha256sum "$schem" | cut -d' ' -f1)"
contract_sha="$(printf '%s\n%s\n' "$allowed" "$acceptance" | sha256sum | cut -d' ' -f1)"
lane_commit="$(git rev-parse HEAD)"
ledger_path="$root/.tmp/reuse_ledger.jsonl"; mkdir -p "$root/.tmp"

record_lane_step() {
  node --input-type=module - "$ledger_path" "$1" "$2" "$schematic_sha" "$contract_sha" "$lane_commit" <<'NODE'
import {appendReuseLedgerRow, reuseComponentDigests, reuseIdentitySha256} from "./build/tools/lib/reuse_ledger.mjs";
const [ledgerPath, unitId, outcome, schematic, contract, laneCommit] = process.argv.slice(2);
const components = reuseComponentDigests({schematic, exactFilesAllowlistAndAcceptance: contract, laneCommit, guardVersions: process.env.LANE_GUARD_VERSIONS || "not-bound"});
appendReuseLedgerRow({ledgerPath, row: {step: "lane-acceptance", unitId, identitySha256: reuseIdentitySha256(components), outcome,
  missReason: outcome === "miss" ? "acceptance-failed" : null, componentDigests: components}});
NODE
}

run_luna() { # $1 = order file
  rm -f "$report"
  case "$route" in agent-space) export LANE_ROUTE=agent-space ;; *) export LANE_ROUTE= ;; esac
  plan/tools/lane.sh "$1" "$report" "$d/$id.log" "${LANE_BUILD_MODEL:-gpt-6-luna}" 1 >/dev/null 2>&1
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
    printf 'script must be registered in exactly one tier in build/tools/lib/gate_file_tiers.mjs, and every new config file needs\n'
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

# LANE_BUILD_FAILURES=<file>: director-run failures from the previous verification, handed to Luna as a fix round.
order="$d/$id-BUILD.md"; write_order "$order" "${LANE_BUILD_FAILURES:-}"
git add "$order" >/dev/null 2>&1; git commit -qm "plan: $id build order from W307 schematic" -- "$order" >/dev/null 2>&1
res="$d/$id.verify0.txt"; : > "$res"
# LANE_BUILD_VERIFY_ONLY=1: the worktree already holds Luna's ready implementation (its report says READY-TO-SHIP: yes);
# skip re-dispatch and run director verification only (2026-10-08: a bold-formatted ready line was misread as not ready).
if [ "${LANE_BUILD_VERIFY_ONLY:-0}" = 1 ]; then dispatch_rc=0; elif run_luna "$order"; then dispatch_rc=0; else dispatch_rc=$?; fi
report_ready=0
if [ -s "$report" ]; then
  report_final="$(grep -v '^[[:space:]]*$' "$report" | tail -n 1 | tr -d '*`' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
  [ "$report_final" = "$id-READY-TO-SHIP: yes" ] && report_ready=1
else
  report_final="(report absent)"
fi
printf '[DISPATCH] exit=%s report-final=%s\n' "$dispatch_rc" "$report_final" >> "$res"
if [ "$dispatch_rc" -ne 0 ] || [ ! -s "$report" ] || [ "$report_ready" -ne 1 ]; then
  cp "$res" "$d/$id.BLOCKED"
  echo "$id BLOCKED (dispatch failed or report was not ready)"
  exit 1
fi

# Director-side verification runs exactly once, after the single ready dispatch.
fail=0
  (cd "$wt" && node "$root/plan/tools/auto_tier_targets.mjs" "$PWD") >> "$res" 2>&1
  # Copy complete dependencies into a real worktree directory; never link or delete them.
  if ! node "$root/plan/tools/prepare_lane_dependencies.mjs" "$root" "$root/$wt" >> "$res" 2>&1; then
    echo "[ENV] real lane dependencies could not be prepared; operator action required" >> "$res"
    cp "$res" "$d/$id.BLOCKED"
    exit 2
  fi
  export LANE_GUARD_VERSIONS="$guard_versions"
  # One acceptance round (2026-10-10): a second identical round doubled every lane's verification wall clock.
  for round in first; do
    private_tmp="$(mktemp -d "${TMPDIR:-/tmp}/$id-$round.XXXXXX")" || { fail=1; break; }
    while IFS= read -r cmd; do
      [ -n "$cmd" ] || continue
      out="$(cd "$wt" && TMPDIR="$private_tmp" TEMP="$private_tmp" TMP="$private_tmp" timeout 900 bash -c "$cmd" 2>&1)"; rc=$?
      [ $rc -ne 0 ] && fail=1
      echo "[$rc] $cmd :: $(printf '%s' "$out" | grep -v '^ *at ' | tail -6 | tr '\n' ' ' | cut -c1-600)" >> "$res"
      record_lane_step "$round:$cmd" "$([ "$rc" -eq 0 ] && echo ran || echo miss)" || fail=1
    done < <(printf '%s\n' "$acceptance"; for g in $guards; do echo "node $g"; done; echo "node build/tools/check_undefined_identifiers.mjs")
    rm -rf "$private_tmp"
  done
  current_schematic="$(sha256sum "$schem" | cut -d' ' -f1)"
  current_contract="$(printf '%s\n%s\n' "$(awk '/^Files:/{on=1;sub(/^Files:[[:space:]]*/,"");if(NF)print;next} on&&NF{print;next} on&&!NF{on=0}' "$schem" | tr ' ' '\n' | grep -v '^$')" "$(awk '/^Acceptance:/{on=1;next} on&&/^(node|bash) /{print} on&&!/^(node|bash) /&&NF{on=0}' "$schem")" | sha256sum | cut -d' ' -f1)"
  current_guards="$(for file in $guards; do sha256sum "$file"; done)"
  [ "$current_schematic" = "$schematic_sha" ] && [ "$current_contract" = "$contract_sha" ] && [ "$current_guards" = "$guard_versions" ] || { echo "[REUSE_REGRESSION] lane schematic, scope, command or guard identity drifted" >> "$res"; fail=1; }
  node --input-type=module - "$ledger_path" >> "$res" <<'NODE'
import {readReuseLedger, summarizeReuseLedger} from "./build/tools/lib/reuse_ledger.mjs";
const rows = readReuseLedger({ledgerPath: process.argv[2]});
console.log(`REUSE_LEDGER_SUMMARY ${JSON.stringify(summarizeReuseLedger(rows))}`);
NODE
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
    # Affected-test gate before merge (2026-10-09 run 24: B3B/B3D2/B7 passed their schematic Acceptance but broke 4
    # other tests that preship found 16 min later). Same selector as preship (--preship), on the lane's own commit.
    if [ "${LANE_BUILD_SKIP_AFFECTED:-0}" != 1 ]; then
      aff="$(cd "$wt" && timeout 2700 node build/tools/affected_tests.mjs --preship --base "$sha~1" --head "$sha" 2>&1)"; arc=$?
      echo "[AFFECTED rc=$arc] $(printf '%s' "$aff" | grep -E '^(AFFECTED_TESTS_SUMMARY|FAIL )' | tr '\n' ' ' | cut -c1-900)" >> "$res"
      if [ $arc -ne 0 ]; then
        git -C "$wt" reset -q --soft "$sha~1"
        cp "$res" "$d/$id.BLOCKED"; echo "$id BLOCKED (affected tests failed; see $d/$id.BLOCKED)"; exit 1
      fi
    fi
    # Never merge into the shared .git while a bootstrap/ship release runs (merges during preship broke
    # test_engine_release_train twice, UPDATE 185); the lane waits, verified, until the release finishes.
    # ship_release.sh writes $root/.tmp/ship_release.active (its pid) for this repo only.
    while [ -f "$root/.tmp/ship_release.active" ] && kill -0 "$(cat "$root/.tmp/ship_release.active" 2>/dev/null)" 2>/dev/null; do sleep 30; done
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
    git cherry-pick --abort >/dev/null 2>&1
    rmdir "$root/.tmp/merge.lock"
    echo "[CONFLICT] root cherry-pick conflicted and was aborted; verified worktree commit $sha is retained. A fresh Astra/Sol-authored exact order is required for repair." >> "$res"
    cp "$res" "$d/$id.BLOCKED"
    echo "$id BLOCKED (verified change conflicts with root)"
    exit 1
  fi
cp "$res" "$d/$id.BLOCKED"; echo "$id BLOCKED (verification failed)"; exit 1
