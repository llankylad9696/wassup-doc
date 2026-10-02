#!/usr/bin/env bash
# Preship selects and executes through the same canonical test inventory and resource scheduler as
# affected, critical, and all-suite validation. Successful records can be reused by engine:release
# only when the test runner proves their current input identity.
set -uo pipefail
root="${PRESHIP_ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"; root="$(cd "$root" && pwd)"; cd "$root"
base="${1:-$(git log --format=%s --grep='^release: engine ' -1 | sed -n 's/.* from \([0-9a-f]\{7,40\}\)$/\1/p')}"
[ -n "$base" ] || { echo "preship: no prior release found; using HEAD as the comparison base"; base=HEAD; }
node build/tools/lib/preship_untracked_guard.mjs "$root" || exit $?
# Exercise every current S08-S30 package route against the real stage-runner
# wrapper and Node target in a disposable, input-free shadow. The preloader
# syntax-checks targets before any producer code or provider adapter can run.
node plan/tools/real_command_dryrun.mjs --smoke || exit $?
node plan/tools/s12_job_plan_dryrun.mjs --all-current-channels || exit $?
node build/tools/lib/preship_test_requirement.mjs "$base" HEAD || exit $?
node build/tools/check_undefined_identifiers.mjs || exit $?
node build/tools/affected_tests.mjs --preship --base "$base" --head HEAD || exit $?
# Run the full suite once before engine:release so its hash-bound canonical results are reused there.
# Critical is covered by all. Stress is a multi-round gate and runs once in engine:release when required.
node build/tools/verify_project_hardening.mjs --all || exit $?
