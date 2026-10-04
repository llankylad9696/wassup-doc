Kind: design
Worker: gpt-6-astra
Title: P07-P09 production model route: Opus 5.5, Astra or Sol as equal configurable options

Write only plan/orders/W270/SCHEMATICS/W363.astra.md and your report. Format (enforced by plan/tools/lane_build.sh):
"Files:" then one path per line ending at a blank line (EVERY file the change touches, including every test that
asserts the old rule); "Acceptance:" then only `node --test <file>` lines. Exact changes, no design latitude for Luna.

User decision (2026-10-04, authoritative): "p07-p09 should either be opus or astra/sol". Today P07 (allocation and
overlays), P08 (gap resolution) and P09 (audio plan) call claude-opus-5-5 through the user's Claude plan (lean client,
build/tools/lib/claude_local_client.mjs and p_route_clients.mjs). When the Opus weekly quota is exhausted, they pause at
PAUSE_CHECKPOINT with substituteModel null (test_production_routing.mjs asserts this). The rule "production routes are
Opus 5.5 + Luna only" is test-enforced (test_production_model_routes.mjs, rule registry, llm_routing.json).
Design the change (user correction: "its not a fallback it is an option, it can either be opus/astra or sol any of
them can handle those sections"):
1. P07-P09 model calls accept any of claude-opus-5-5, Agent.Space gpt-6-astra or gpt-6-sol as equal production options.
   The operator selects them in config (one committed setting, e.g. in build/config/llm_routing.json: an ordered list
   for P07-P09). Commit the setting as [gpt-6-astra, gpt-6-sol, claude-opus-5-5], because Opus weekly quota is nearly
   spent until 2026-10-07. When the selected model is unavailable (typed quota or rate exhaustion), the next listed
   option is used. Effort medium or high only, never xhigh/max. Every other stage keeps Opus + Luna only.
2. Receipts and review evidence record the model actually used. Reuse identity and hashes must stay correct when the
   model changes; a resumed unit must not silently mix models without recording it.
3. Update the enforced rule (rule registry, model-route tests, the routing test's substituteModel expectation) so it
   permits exactly this and still forbids Astra/Sol everywhere else. Zero paid spend: no top-ups; if Agent.Space is also
   exhausted, pause at the checkpoint as today.
4. Find the existing Agent.Space client code used by plan/tools/ask_astra.mjs / lane.sh and reuse it; no new provider.
End with `W363-SCHEMATICS-COMPLETE: yes`.
