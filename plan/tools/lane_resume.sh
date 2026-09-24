#!/usr/bin/env bash
# Resume an interrupted Codex lane session on Agent.Space with the same inline settings as lane.sh.
# Writes .tmp/<name>.done when finished so a watcher can pick it up even if the launching Claude
# session restarted (lanes are launched detached for exactly that reason).
# Usage: plan/tools/lane_resume.sh <name> <session-id> <prompt-file> <report.md> <log> [model] [net=0|1]
set -u
name="$1"; sid="$2"; prompt="$3"; report="$4"; log="$5"; model="${6:-gpt-5.6-luna}"; net="${7:-0}"
root="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$root" || exit 2
extra=()
[ "$net" = "1" ] && extra+=(-c sandbox_workspace_write.network_access=true)
rm -f ".tmp/$name.done"
echo "[lane-resume] $(date -Is) session=$sid model=$model net=$net" >> "$log"
codex_bin="${LANE_CODEX_BIN:-$root/build/runtime/tools/codex-cli/node_modules/.bin/codex}"
[ -x "$codex_bin" ] || codex_bin=codex
"$codex_bin" exec resume "$sid" \
  -c model_providers.agent-space.name="Agent.Space" \
  -c model_providers.agent-space.base_url="https://api.agent.space/v1" \
  -c model_providers.agent-space.wire_api="responses" \
  -c model_providers.agent-space.env_key="AGENT_SPACE_API_KEY" \
  -c model_provider="agent-space" -m "$model" -c model_reasoning_effort="xhigh" \
  -c sandbox_mode="workspace-write" -c approval_policy="never" \
  -c features.apps=false -c features.browser_use=false -c features.computer_use=false \
  "${extra[@]}" \
  -o "$report" - < "$prompt" >> "$log" 2>&1
status=$?
echo "[lane] route=agent-space model=$model net=$net exit=$status (resumed)" >> "$log"
echo "$name exit $status" > ".tmp/$name.done"
exit $status
