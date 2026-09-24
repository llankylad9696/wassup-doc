#!/usr/bin/env bash
# Relaunch queued lane continuations when worker capacity returns (Agent.Space allowance reset or the
# Codex subscription window reopening). Run hourly by the "WassupDoc pending lanes" scheduled task.
# Queue: plan/tools/pending_lanes.txt, one lane per line: name|order|report|model|net
# A lane leaves the queue only after a run that exits 0 and did real work; a run that fails on
# route/quota errors before any work stays queued for the next hour. One instance at a time.
set -u
root="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$root" || exit 2
queue="plan/tools/pending_lanes.txt"
[ -s "$queue" ] || exit 0
lock=".tmp/pending_lanes.lock"
mkdir -p .tmp
if ! mkdir "$lock" 2>/dev/null; then
  # Stale lock (> 12 h) is cleared; otherwise another run owns the queue.
  if [ -n "$(find "$lock" -maxdepth 0 -mmin +720 2>/dev/null)" ]; then rm -rf "$lock"; mkdir "$lock" || exit 0; else exit 0; fi
fi
trap 'rm -rf "$lock"' EXIT
stamp() { date '+%Y-%m-%dT%H:%M:%S'; }
echo "[pending] $(stamp) checking $(grep -c . "$queue") queued lane(s)" >> .tmp/pending_lanes.log
pids=(); names=()
while IFS='|' read -r name order report model net; do
  [ -n "${name:-}" ] || continue
  log=".tmp/$name.log"
  ( bash plan/tools/lane.sh "$order" "$report" "$log" "$model" "$net"; echo "$name exit $?" > ".tmp/$name.done" ) &
  pids+=($!); names+=("$name")
  echo "[pending] $(stamp) launched $name ($model)" >> .tmp/pending_lanes.log
done < "$queue"
for i in "${!pids[@]}"; do
  wait "${pids[$i]}"
  name="${names[$i]}"; log=".tmp/$name.log"
  if grep -q "exit 0" ".tmp/$name.done" 2>/dev/null && grep -qE '^exec$|succeeded in|apply patch' "$log"; then
    grep -v "^$name|" "$queue" > "$queue.tmp"; mv "$queue.tmp" "$queue"
    echo "[pending] $(stamp) $name completed; removed from queue" >> .tmp/pending_lanes.log
  else
    echo "[pending] $(stamp) $name did not complete ($(cat ".tmp/$name.done" 2>/dev/null)); stays queued" >> .tmp/pending_lanes.log
  fi
done
