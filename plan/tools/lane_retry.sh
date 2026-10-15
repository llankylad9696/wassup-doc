#!/usr/bin/env bash
# Usage: plan/tools/lane_retry.sh <order> <report> <log> [model] [net]
# Runs plan/tools/lane.sh; when the lane dies on a provider 429/rate limit, waits (5, 10, 20 min) and resumes
# in the same worktree (work already done stays). Gives up after 3 retries.
order="$1"; report="$2"; log="$3"; model="${4:-gpt-6-luna}"; net="${5:-${LANE_NET:-web}}"
for wait in 0 300 600 1200; do
  [ "$wait" -gt 0 ] && { echo "[lane_retry] rate limited; retrying in ${wait}s" >> "$log.retry"; sleep "$wait"; }
  plan/tools/lane.sh "$order" "$report" "$log" "$model" "$net"; rc=$?
  if [ $rc -eq 0 ] && grep -q "READY-TO-SHIP" "$report" 2>/dev/null; then exit 0; fi
  tr -d '\000' < "$log" | tail -n 40 | grep -qE "429 Too Many Requests|rate limit|usage limit" || exit $rc
done
exit 1
