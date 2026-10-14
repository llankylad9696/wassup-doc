#!/usr/bin/env bash
# Resume production after a reboot or logon (user approved 2026-10-14). The 03:33 reboot on 2026-10-14 killed ship 117 and the
# Titanic Works autopilot and nothing restarted them for four hours although every result was saved.
#
# It runs one normal ship. A ship is idempotent: with nothing new committed every phase reuses its recorded result (preflight,
# snapshot, preship, release tag, channel sync, adoption), so it finishes an interrupted ship or just restarts the autopilot.
# Usage: plan/tools/boot_resume.sh <channel-slug> <EPxxx> [--dry-run]
set -u
root="$(cd "$(dirname "$0")/../.." && pwd)"
slug="${1:?channel slug}"; episode="${2:?episode}"; dry="${3:-}"
mkdir -p "$root/plan/orders/W449"
log="$root/plan/orders/W449/boot_resume_$(date +%Y%m%d_%H%M%S).out"
say() { echo "[boot $(date +%H:%M:%S)] $*" | tee -a "$log"; }

# One resumer at a time, and never alongside a running ship. This process's own ancestor chain (the task's bash) is excluded
# by Windows pid; Git Bash's $$ is not one.
if node -e '
const {execFileSync}=require("node:child_process");
const raw=execFileSync("powershell.exe",["-NoProfile","-Command","Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress"],{encoding:"utf8",maxBuffer:64*1024*1024});
const rows=[].concat(JSON.parse(raw)),byId=new Map(rows.map(row=>[row.ProcessId,row])),mine=new Set();
for(let pid=process.pid;pid&&!mine.has(pid);pid=byId.get(pid)?.ParentProcessId)mine.add(pid);
const others=rows.filter(row=>!mine.has(row.ProcessId)&&row.Name!=="powershell.exe"&&/ship_release\.sh|boot_resume\.sh/.test(row.CommandLine||""));
process.exit(others.length?0:1);'; then
  say "a ship or resumer is already running; nothing to do"; exit 0
fi

# Wait (bounded) for the network so provider and release steps do not fail on a cold boot.
for attempt in $(seq 1 30); do
  if curl -s -o /dev/null --max-time 5 https://github.com; then break; fi
  say "network not ready (attempt $attempt)"; sleep 10
done

if [ "$dry" = "--dry-run" ]; then say "dry run: would run plan/tools/ship_release.sh $slug $episode"; exit 0; fi
say "resuming: plan/tools/ship_release.sh $slug $episode"
(cd "$root" && bash plan/tools/ship_release.sh "$slug" "$episode") >> "$log" 2>&1
status=$?
say "SHIP_EXIT=$status"
exit "$status"
