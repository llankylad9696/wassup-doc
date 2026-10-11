#!/bin/bash
# ship $N, then hold P03: stop the restarted autopilot and run P00-P02 only (canary stop-before P03)
cd "/c/Users/munya/Desktop/TQP hyper/Wassup Doc"; N="$1"
bash plan/orders/W449/ship_and_watch.sh $N > plan/orders/W449/ship${N}_runner.out 2>&1 &
f=plan/orders/W449/ship_run$N.out; sleep 10
until grep -qE "autopilot pid=|preship FAILED|release FAILED|adopt FAILED|FAILED" $f plan/orders/W449/ship${N}_runner.out 2>/dev/null || grep -q "SHIP_EXIT" plan/orders/W449/ship${N}_runner.out 2>/dev/null; do sleep 20; done
grep -E "^\[ship|autopilot pid" $f | tail -10 | cut -c1-200
if grep -q "autopilot pid=" $f; then
  sleep 5; cd ../channels/titanic-works
  node build/tools/autopilot.mjs --stop --wait-ms 600000 2>&1 | tail -2 | cut -c1-200; echo "HOLD: autopilot stopped $(date +%T)"
  node build/tools/autopilot.mjs --canary --stop-before P03 > ../../Wassup\ Doc/.tmp/canary$N.out 2>&1; echo "CANARY rc=$? $(date +%T)"; tail -5 "../../Wassup Doc/.tmp/canary$N.out" | cut -c1-300
else grep -E "^FAIL |FLAKY|AFFECTED_TESTS_SUMMARY|HARDENING_SUMMARY" .tmp/preship.log | cut -c1-250; fi
