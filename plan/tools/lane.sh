#!/usr/bin/env bash
# Run one work order on an Agent.Space model through the Codex CLI.
# Provider, sandbox, approval and feature settings are all passed inline so a Codex desktop app
# rewrite of ~/.codex/config.toml cannot break dispatch (2026-09-23: the app replaced config.toml,
# dropping the agent-space provider and the workspace-write default, which left lanes read-only;
# CLI 0.147's code-mode host also failed with "stale code-mode host generation", so it is off).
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
  -c model_provider="agent-space" -m "$model" -c model_reasoning_effort="xhigh" \
  -s workspace-write -c approval_policy="never" \
  -c features.apps=false \
  -c features.browser_use=false -c features.computer_use=false \
  "${extra[@]}" \
  -o "$report" - < "$order" > "$log" 2>&1
status=$?
echo "[lane] route=agent-space model=$model net=$net exit=$status" >> "$log"
exit $status
