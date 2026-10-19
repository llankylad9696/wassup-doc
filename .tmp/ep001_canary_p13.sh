#!/usr/bin/env bash
# EP001 live canary through P12 (stop before P13 purge-close, so the final video and media stay inspectable). Director 2026-10-19
# (UPDATE 463): downstream proof runs live on ship #9; W674a showed the rehearsal harness cannot seed P06-P13 before a clean live P05.
set -u
CH="/c/Users/munya/Desktop/TQP hyper/channels/titanic-works"
LOG="$CH/build/runtime/autopilot_canary_p13_20261019.log"
cd "$CH" || exit 2
export PRODUCTION_AGENT=agent
export CODEX_CLI_PATH="C:/Users/munya/Desktop/TQP hyper/Wassup Doc/build/runtime/tools/codex-cli/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe"
echo "[canary $(date +%H:%M:%S)] canary --stop-before P13" | tee -a "$LOG"
npm.cmd run autopilot -- --canary --stop-before P13 >>"$LOG" 2>&1
echo "canary rc=$?" | tee -a "$LOG"
