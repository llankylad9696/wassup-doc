Kind: design
Worker: gpt-6-astra
Title: Route production Luna calls through the Codex A/B subscription (Agent.Space is out of balance) + correct output budgets

Write only plan/orders/W270/SCHEMATICS/W368.astra.md (lane_build format: "Files:" block one path per line, EVERY file
including tests that assert the old routes; "Acceptance:" only `node --test <file>` lines) and your report.
Facts (director, 2026-10-04 23:05, scratch rehearsal of EP001 on the real channel copy .tmp/rehearsal/titanic-works):
- P00 now completes. P01 fails: "P01 context extraction returned malformed JSON"
  (build/tools/lib/p_retained_adapters.mjs parseLunaResult: strict JSON.parse of result.text).
- build/config/llm_routing.json routes p01-context-extract, p05-relevance, p07-independent-review,
  p09-independent-review and p12-independent-review to provider "agent-space" model gpt-6-luna (maxTokens 3000, 1500,
  3000, 2500, 3000). Agent.Space returns 402 (balance exhausted) and must never be topped up. boundedWorkerRoute
  already lists codex-a/codex-b codex-subscription gpt-6-luna.
- build/tools/lib/codex_text_client.mjs (callCodexText, W363) allows only gpt-6-astra/gpt-6-sol.
  build/tools/lib/p_route_clients.mjs make()/call has no codex-subscription transport for luna tasks.
- 3000 output tokens is likely too small for P01 extraction over 8 chapters/50 beats/2,961 words (truncated JSON).
User rule: Luna/Astra/Sol run through the Codex A/B lanes when the operator is in Claude, and directly when in Codex.
Design exactly:
1. These five luna tasks use provider codex-subscription (A/B round robin via codex_text_client; allow gpt-6-luna),
   agent-space only as an optional overflow when it has balance; a 402 is typed exhaustion.
2. Size maxTokens per task from the real EP001 input sizes (state your arithmetic), within the output-budget guard
   (test_llm_output_budget.mjs) and its rules; never xhigh/max effort.
3. parseLunaResult (and the other P JSON parsers of model text) use the proven extractJsonPayload from
   claude_local_client.mjs (fenced or wrapped JSON), and a truncated/invalid reply fails typed with length and a short
   redacted head/tail in the error so the next failure is diagnosable.
4. Receipts record provider, account and model actually used. Update every route/receipt test that asserts agent-space.
Rules: zero paid spend; gates never weakened; production models remain Opus 5.5 + Luna (+ Astra/Sol for P07-P09 per W363).
End with `W368-SCHEMATIC-COMPLETE: yes`.
