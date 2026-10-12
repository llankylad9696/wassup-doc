#!/bin/bash
# ship then watch EP001 receipts; print error_detail on failure
cd "/c/Users/munya/Desktop/TQP hyper/Wassup Doc"
node build/tools/check_undefined_identifiers.mjs >/dev/null || { echo "PRE-CHECK: undefined identifiers"; exit 9; }
# Real P03 rows through the production query path (seconds); 2026-10-12 lost one ship cycle per P04 seam without it.
node plan/tools/p04_smoke.mjs --offline > "plan/orders/W449/p04_smoke$1.out" 2>&1 || { echo "PRE-CHECK: P04 smoke failed (plan/orders/W449/p04_smoke$1.out)"; tail -5 "plan/orders/W449/p04_smoke$1.out"; exit 8; }
bash plan/tools/ship_release.sh titanic-works EP001 > "plan/orders/W449/ship_run$1.out" 2>&1; rc=$?
tail -5 "plan/orders/W449/ship_run$1.out"; echo "SHIP_EXIT=$rc"; [ $rc -ne 0 ] && exit $rc
ch=../channels/titanic-works; rec=$ch/build/runtime/pipeline/EP001/receipts
end=$((SECONDS+7200)); last=""
while [ $SECONDS -lt $end ]; do
  now=$(ls $rec 2>/dev/null | tr '\n' ' ')
  [ "$now" != "$last" ] && { echo "[$(date +%T)] receipts: $now"; last="$now"; }
  st=$(ls -t $ch/build/runtime/pipeline/EP001/runs/*/stages/*/attempts/*/error_detail.json 2>/dev/null | head -1)
  if [ -n "$st" ] && [ "$st" -nt "plan/orders/W449/ship_run$1.out" ]; then echo "FAILURE DETAIL: $st"; cat "$st"; exit 3; fi
  [ -f $rec/P13.json ] && { echo DELIVERED; exit 0; }
  sleep 60
done; echo "WATCH_TIMEOUT receipts: $last"
