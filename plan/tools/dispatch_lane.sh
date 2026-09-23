#!/usr/bin/env bash
# Dispatch one bounded work order to a Luna worker.
# Primary: local codex-router (ChatGPT Pro) gpt-5.6-luna xhigh.
# Fallback (user-authorized 2026-09-23): Agent.Space when the primary quota/usage limit is exhausted.
# Usage: plan/tools/dispatch_lane.sh <order.md> <report.md> <log> [fallback-model]
set -u
order="$1"; report="$2"; log="$3"; fallback_model="${4:-gpt-5.6-luna}"
root="$(cd "$(dirname "$0")/../.." && pwd)"

codex exec -C "$root" -m gpt-5.6-luna -c model_reasoning_effort="xhigh" -o "$report" - < "$order" > "$log" 2>&1
status=$?
if [ $status -ne 0 ] && grep -qiE "usage limit|quota|rate.?limit|429|insufficient_quota|limit reached" "$log"; then
  echo "[dispatch] primary quota exhausted; falling back to agent-space/$fallback_model" >> "$log"
  codex exec -C "$root" -c model_providers.agent-space.name="Agent.Space" -c model_providers.agent-space.base_url="https://api.agent.space/v1" -c model_providers.agent-space.wire_api="responses" -c model_providers.agent-space.env_key="AGENT_SPACE_API_KEY" -c model_provider="agent-space" -m "$fallback_model" -c model_reasoning_effort="xhigh" \
    -o "$report" - < "$order" >> "$log" 2>&1
  status=$?
  echo "[dispatch] route=agent-space model=$fallback_model exit=$status" >> "$log"
else
  echo "[dispatch] route=codex-router model=gpt-5.6-luna exit=$status" >> "$log"
fi
exit $status
