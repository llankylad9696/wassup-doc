# W616 gemini-3.8-flash escalation answers fail their schema (ESCALATION_RESPONSE_INVALID)

Kind: diagnosis

START FROM: HEAD after ship 142. Read plan/orders/W614/live_contract_check.json and build/tools/lib/gemini_media_escalation.mjs.
HISTORY: (read, do not redo) Live contract check 2026-10-16 07:22: the forced escalation reached gemini-3.8-flash, answered in 24.5 s,
and the engine rejected the answer as ESCALATION_RESPONSE_INVALID (outcome unconfirmed, first verdict stands - fail closed).
Do: capture the raw answer shape (no keys), find why binding/validation rejects it (schema mismatch, Google-format JSON schema field
unsupported, thinking text, truncation), fix the request or the binder without weakening validation, add a fixture test from the
captured shape, rerun the contract check and report the escalation verdict.
Ownership: build/tools/lib/gemini_media_escalation.mjs and its test; build/config/llm_routing.json (gemini-media-escalator row only).
Acceptance: node --check; changed tests alone; test_rule_registry; test_architecture_regressions; live contract check output.
