#!/usr/bin/env bash
# Director regression gate: run before every integration commit.
# Usage: plan/tools/regress.sh            (full)
#        plan/tools/regress.sh quick      (skip supervisor + engine)
set -u
root="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$root" || exit 2
logdir="${TMPDIR:-${TEMP:-/tmp}}/wd_regress"
mkdir -p "$logdir"
tests=(
  test_treatment_dispatch test_treatment_registry test_treatment_carrythrough
  test_treatment_callout test_treatment_chart test_treatment_comparison test_treatment_diagram test_treatment_stat_callout
  test_subject_tracking test_still_motion test_atmosphere_look_layer test_maps_globe_treatments
  test_sfx_autoplace test_sfx_library test_sfx_generation_manifest test_audio_timeline
  test_disk_budget test_evidence_card test_render_bridge test_render_input test_editorial_scenes test_scene_router
  test_semantic_frame_cache_entrypoint test_channel_portability test_domain_portability test_channel_neutral_engine_invariants
  test_architecture_regressions test_spoken_text
)
[ "${1:-}" = "quick" ] || tests+=(test_autopilot_supervisor)
fail=0
for t in "${tests[@]}"; do
  [ -f "build/tools/$t.mjs" ] || continue
  if timeout 600 node "build/tools/$t.mjs" > "$logdir/$t.log" 2>&1; then echo "PASS $t"; else echo "FAIL $t ($logdir/$t.log)"; fail=1; fi
done
# optional suites added by later lanes: any build/tools/test_*.mjs listed in plan/tools/regress.extra
if [ -f plan/tools/regress.extra ]; then
  while read -r t; do
    [ -n "$t" ] && [ -f "build/tools/$t.mjs" ] || continue
    if timeout 600 node "build/tools/$t.mjs" > "$logdir/$t.log" 2>&1; then echo "PASS $t"; else echo "FAIL $t ($logdir/$t.log)"; fail=1; fi
  done < plan/tools/regress.extra
fi
if timeout 600 node build/tools/test_execution_blueprint.mjs --temp-map-projection > "$logdir/blueprint.log" 2>&1; then echo "PASS test_execution_blueprint"; else echo "FAIL test_execution_blueprint ($logdir/blueprint.log)"; fail=1; fi
if [ "${1:-}" != "quick" ]; then
  if timeout 900 npm.cmd run test:engine > "$logdir/engine.log" 2>&1; then echo "PASS test:engine"; else echo "FAIL test:engine ($logdir/engine.log)"; fail=1; fi
fi
[ $fail -eq 0 ] && echo "REGRESS OK" || echo "REGRESS FAILED"
exit $fail
