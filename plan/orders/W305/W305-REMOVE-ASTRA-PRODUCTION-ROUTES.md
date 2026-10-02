Kind: mechanical
Worker: gpt-6-luna
Title: Remove Astra/Sol from production routing and add the routing guard test

Decision already made (user hard rule, plan/orders/W270/CONSTRAINT_PRODUCTION_MODELS.md): production runs only on
claude-local/claude-opus-5-5 and gpt-6-luna (Codex subscription accounts, Agent.Space Luna as overflow). Astra and Sol are
build-time only. Do exactly these changes, nothing else:

1. build/config/llm_routing.json
   - creativeAuthorRouteAllowlist: remove "agent-space/gpt-6-astra" (keep "claude-local/claude-opus-5-5").
   - tasks.script-critique: change to {"provider": "claude-local", "model": "claude-opus-5-5", "maxTokens": 4000, "mayAccept": false}.
2. build/config/worker_orchestration.json: find every entry naming gpt-6-astra (around lines 61-83). Where it is a
   production route, replace the model with claude-opus-5-5 on provider claude-local for decision roles. If an entry is an
   outage fallback with activation "typed-astra-unavailable-only", remove that entry and any reference to it. Do not
   invent new roles. Record every edit (file, key, before, after) in the report.
3. Fix every code reference and test that depended on those entries (grep for gpt-6-astra, ASTRA_MODEL, script-critique,
   creativeAuthorRouteAllowlist under build/). plan/tools/ask_astra.mjs and build/tools/lib/agent_space_client.mjs are
   build-time tools: keep them.
4. Add build/tools/test_production_model_routes.mjs: load llm_routing.json and worker_orchestration.json and fail if any
   production task, allowlist entry or orchestration route names gpt-6-astra, gpt-6.1-sol, or any model containing
   "astra" or "sol"; assert script-critique routes to claude-local/claude-opus-5-5. Print a PASS line.
5. Run directly: node build/tools/test_production_model_routes.mjs, node build/tools/test_creative_routing.mjs,
   node build/tools/test_provider_contracts.mjs. Child-process suites (architecture, blueprint, node --test) fail with
   spawn EPERM here: list them for the director.

Report every change and test result, and end with `W305-READY-TO-SHIP: yes|no`.
