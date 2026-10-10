#!/bin/bash
# Wait for ship 44's release/adopt to end (SHIP_EXIT line), then ship 45 (W472 D1-D3 + P02 engine-commit fix, 4be0523).
cd "/c/Users/munya/Desktop/TQP hyper/Wassup Doc"
log=plan/orders/W449/verify_w470_then_ship44.out
until grep -q "SHIP_EXIT=" $log; do sleep 30; done
grep "SHIP_EXIT=" $log
grep -q "SHIP_EXIT=0" $log || { echo "SHIP 44 FAILED - not starting 45"; exit 1; }
# Ship 44's EP001 watch keeps polling; it only reads receipts. Ship 45 stops/restarts autopilot itself.
bash plan/orders/W449/ship_and_watch.sh 45
echo "SHIP45_RUNNER_DONE exit=$?"
