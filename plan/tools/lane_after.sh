#!/usr/bin/env bash
# Run a lane only after other lanes finish: waits until every named lane's .tmp/<name>.done marker is
# newer than this script's start, then runs plan/tools/lane.sh and writes .tmp/<self>.done.
# Lets overnight work chain (dossier -> script) without the director awake. Gives up after 18 h.
# Usage: plan/tools/lane_after.sh <self-name> <wait-name[,wait-name...]> <order.md> <report.md> [model] [net]
set -u
self="$1"; waits="$2"; order="$3"; report="$4"; model="${5:-gpt-6-luna}"; net="${6:-${LANE_NET:-web}}"
root="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$root" || exit 2
mkdir -p .tmp
# AFTER_SINCE=<file>: count prerequisites finished after that file's mtime (lanes already running).
if [ -n "${AFTER_SINCE:-}" ]; then stamp="$AFTER_SINCE"; else stamp=".tmp/.after_$self"; : > "$stamp"; fi
echo "[after] $(date -Is) $self waiting for $waits" >> ".tmp/$self.log"
deadline=$(( $(date +%s) + 18*3600 ))
IFS=',' read -r -a names <<< "$waits"
while :; do
  ready=1
  for n in "${names[@]}"; do [ ".tmp/$n.done" -nt "$stamp" ] || ready=0; done
  [ "$ready" = 1 ] && break
  [ "$(date +%s)" -gt "$deadline" ] && { echo "$self exit timeout-waiting" > ".tmp/$self.done"; exit 3; }
  sleep 60
done
echo "[after] $(date -Is) prerequisites done; launching $self" >> ".tmp/$self.log"
bash plan/tools/lane.sh "$order" "$report" ".tmp/$self.run.log" "$model" "$net"
status=$?
cat ".tmp/$self.run.log" >> ".tmp/$self.log" 2>/dev/null
echo "$self exit $status" > ".tmp/$self.done"
exit $status
