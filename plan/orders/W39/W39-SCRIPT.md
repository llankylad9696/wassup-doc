# Work order W39-SCRIPT — story gate + claim trace (from W38-AUDIT high findings 1–2, 18)

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna xhigh (Fast). Dispatch AFTER W35-GROWTH (it owns retention_check/retention_policy) and W37-ADAPT.

## Authorization
Authorized (work_orders id "W39-SCRIPT" in .codex/control-packet.json). Local-only; no network, no paid calls, no git writes, no real-episode state.

## Task
1. **Story gate:** retention checks stop being advisory-only for the parts that are objective — hook promise present within the channel's cold-open ceiling, every material hook promise paid off (title promise ↔ payoff linked as one checked identity), re-hooks at the contract's interval, sentence-length/rhythm ceilings from the contract. Checker failure must block validation (typed), never degrade to "advisory-unavailable". Subjective items stay advisory with the W35 learned profile.
2. **Claim trace:** every material claim in the script carries an exact supporting passage (quote/locator: page, timestamp, paragraph or selector) from a registered source; the validator checks the passage exists in the stored source text/snapshot and matches the claim span; unsupported material claims cannot enter narration (per SCRIPT_RESEARCH_CONTRACT.md).
Tests for both; run validate_script_package tests, test_architecture_regressions, test_execution_blueprint, plan/tools/regress.sh. List protected files changed.

## Allowed writes
build/tools/validate_script_package.mjs, build/tools/lib/script_shape.mjs, build/tools/lib/retention_check.mjs, build/config/retention_policy.json, SCRIPT_RESEARCH_CONTRACT.md (schema section only), new build/tools/lib/claim_trace.mjs, related tests, build/tools/lib/gate_integrity.mjs.
