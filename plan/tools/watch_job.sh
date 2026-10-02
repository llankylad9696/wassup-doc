#!/usr/bin/env bash
# Usage: plan/tools/watch_job.sh <channel-dir> <until-stage-regex> [interval-s]
# Fails loudly on an unreadable job (empty status), any new error line in autopilot stderr,
# a failed state, or no checkpoint/stdout progress for 15 min.
ch="$1"; until_re="$2"; iv="${3:-120}"
job=$(ls "$ch"/production/jobs/*/job.json | head -1)
err="$ch/build/runtime/autopilot_watch.stderr.log"; out="$ch/build/runtime/autopilot_watch.stdout.log"
base=$(wc -l < "$err"); stall=0
# Progress = newest write among logs, review artifacts/checkpoints and runtime state (quiet stages like S12 only write checkpoints).
newest() { find "$out" "$err" "$ch/assets/history/_review" "$ch/build/runtime" -maxdepth 1 -type f -printf '%T@
' 2>/dev/null | sort -n | tail -1 | cut -d. -f1; }
last_out=$(newest)
while :; do
  cur=$(grep -o "next=S[0-9]*" "$out" | tail -1)
  s=$(node -e 'const s=require(process.argv[1]).state||{};const st=s.status,sg=s.lastProgressStage||"";if(!st)process.exit(3);console.log(st+"|"+sg)' "$job") || { echo "WATCH-BROKEN: cannot read status from $job"; exit 3; }
  new=$(tail -n +$((base+1)) "$err" | grep -E '^(Error|TypeError|RangeError)|code: .S1|not-usable|FAILED' | head -3)
  echo "$(date +%H:%M) $s $cur $(tail -1 "$out" | cut -c1-120)"
  [ -n "$new" ] && { echo "NEW-ERROR:"; echo "$new"; exit 2; }
  case "$s" in failed*) echo "JOB-FAILED"; exit 2;; esac
  echo "$cur" | grep -qE "$until_re" && exit 0
  m=$(newest); [ "$m" = "$last_out" ] && stall=$((stall+iv)) || stall=0; last_out=$m
  [ $stall -ge 900 ] && { echo "STALL: no log, checkpoint or runtime write for 15 min"; exit 4; }
  sleep "$iv"
done
