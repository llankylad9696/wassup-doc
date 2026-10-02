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
node build/tools/lib/preship_test_requirement.mjs "$base" HEAD || exit $?
node build/tools/check_undefined_identifiers.mjs || exit $?
node build/tools/affected_tests.mjs --preship --base "$base" --head HEAD || exit $?
# Match the release's protected suites before starting engine:release. The all suite includes the critical suite,
# so its canonical results are reused by the explicit critical pass; stress is checked only for declared paths.
node build/tools/verify_project_hardening.mjs --all || exit $?
node build/tools/verify_project_hardening.mjs --critical || exit $?
stress_required="$(node --input-type=module -e '
import fs from "node:fs";
import {changedEnginePaths, engineTreeEntries, globPathMatches} from "./build/tools/lib/engine_tree.mjs";
import {findPreviousRelease} from "./build/tools/engine_release.mjs";
const root = process.cwd();
const policy = JSON.parse(fs.readFileSync("build/config/engine_release_policy.json", "utf8"));
const previous = findPreviousRelease(root, "HEAD", policy);
const paths = previous ? changedEnginePaths(root, previous.tag, "HEAD") : engineTreeEntries(root, "HEAD").map(entry => entry.path);
console.log(paths.some(relative => policy.stressPaths.some(pattern => globPathMatches(pattern, relative))) ? "yes" : "no");
')" || exit $?
if [ "$stress_required" = yes ]; then
  node build/tools/verify_project_hardening.mjs --stress || exit $?
fi
