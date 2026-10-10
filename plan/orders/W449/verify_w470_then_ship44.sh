#!/bin/bash
# Detached runner (survives the Claude session): verify W470 on main, commit, then ship 44 + EP001 watch.
cd "/c/Users/munya/Desktop/TQP hyper/Wassup Doc"
exec > plan/orders/W449/verify_w470_then_ship44.out 2>&1
ok=1
for t in test_w470_plan_inputs test_canonical_test_reuse test_affected_tests_pool test_engine_release_train test_undefined_identifiers; do
  printf "%s: " $t; if timeout 1000 node build/tools/$t.mjs > ".tmp/$t.w470.log" 2>&1; then echo PASS; else echo FAIL; ok=0; fi
done
[ $ok = 1 ] || { echo "NOT COMMITTED: W470 left staged; see .tmp/*.w470.log"; exit 1; }
git commit -q -m "fix: canonical test plan keeps non-file inputs in validated externalInputs (W470, ship 43 release blocker)

Retained traces contained @probe/. pseudo-paths that the release plan-input validator refused. Non-file identities move to
a typed, validated externalInputs field; file-input validation unchanged; legacy plans readable.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- build/tools/affected_tests.mjs build/tools/engine_release.mjs build/tools/lib/canonical_test_cache_inputs.mjs build/tools/protected_validation_evidence.mjs build/tools/test_canonical_test_reuse.mjs build/tools/test_w470_plan_inputs.mjs
git log --oneline -1
printf '\n## UPDATE 233 (auto, %s)\n- W470 verified on main and committed; ship 44 + EP001 watch started (plan/orders/W449/ship_run44.out; runner log plan/orders/W449/verify_w470_then_ship44.out).\n' "$(date '+%Y-%m-%d %H:%M')" >> plan/HANDOFF_CODEX_20261004.md
git commit -q -m "plan: handoff UPDATE 233" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -- plan/HANDOFF_CODEX_20261004.md
bash plan/orders/W449/ship_and_watch.sh 44
echo "RUNNER_DONE exit=$?"
