#!/usr/bin/env bash
# Run one work order on an Agent.Space model through the Codex CLI.
# The provider is defined inline (-c flags) so a Codex desktop app rewrite of ~/.codex/config.toml
# cannot break dispatch (2026-09-23: the app replaced config.toml and dropped the provider).
# Usage: plan/tools/lane.sh <order.md> <report.md> <log> [model=gpt-5.6-luna] [net=0|1]
set -u
order="$1"; report="$2"; log="$3"; model="${4:-gpt-5.6-luna}"; net="${5:-0}"
root="$(cd "$(dirname "$0")/../.." && pwd)"
extra=()
[ "$net" = "1" ] && extra+=(-c sandbox_workspace_write.network_access=true)
codex exec -C "$root" \
  -c model_providers.agent-space.name="Agent.Space" \
  -c model_providers.agent-space.base_url="https://api.agent.space/v1" \
  -c model_providers.agent-space.wire_api="responses" \
  -c model_providers.agent-space.env_key="AGENT_SPACE_API_KEY" \
  -c model_provider="agent-space" -m "$model" -c model_reasoning_effort="xhigh" "${extra[@]}" \
  -o "$report" - < "$order" > "$log" 2>&1
status=$?
echo "[lane] route=agent-space model=$model net=$net exit=$status" >> "$log"
exit $status
