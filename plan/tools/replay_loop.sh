#!/usr/bin/env bash
# Run while the channel authoring runs: replay stored answers until authoring exits or a request needs a real answer.
cd "/c/Users/munya/Desktop/TQP hyper/Wassup Doc"
while true; do
  out="$(node plan/tools/replay_channel_answers.mjs)"; [ -n "$out" ] && echo "$out"
  node plan/tools/claude_bridge.mjs submit-answers 2>&1 | grep submitted
  echo "$out" | grep -q NEEDS_ANSWER && { echo "STOP needs a real answer"; break; }
  powershell.exe -NoProfile -Command "(Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | ? { \$_.CommandLine -match 'author_episode' }).Count" | grep -q '^0' && { echo "STOP authoring exited"; break; }
  sleep 10
done
