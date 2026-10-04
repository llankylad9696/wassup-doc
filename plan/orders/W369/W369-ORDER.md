Kind: design
Worker: gpt-6-astra
Title: Production services for Codex Luna output admission (P01 fails "output-budget-rejected")

Write only plan/orders/W270/SCHEMATICS/W369.astra.md (lane_build format: "Files:" block, EVERY file including tests; "Acceptance:"
only `node --test` lines) and your report.
Fact (scratch rehearsal of EP001 on real data, release 28e1a2b3 plus the projection refresh, 2026-10-05 00:38): P00 completes;
P01 fails "output-budget-rejected". build/tools/lib/p_luna_routes.mjs admitLunaOutputBudget requires
context.services.measureCodexInput (trusted serialized-input token measurement with evidenceHash) and
context.services.codexOutputCapability (model, accountId, transport, supportsOutputReservation, providerMaxOutputTokens,
contextWindow, expiresAt, evidenceHash, launcherHash, reservationControlMapping). In production those services are not
provided (only test stubs). This is the "native Codex output reservation remains unqualified" item from the W368 Luna report
(plan/orders/W368/W368.luna-blocked.md).
Design the real production implementations, wired in build/tools/lib/p_stage_runtime.mjs context services:
- input measurement: a deterministic tokenizer-free upper bound (for example UTF-8 bytes / 3, rounded up) is acceptable
  ONLY if it is provably an upper bound for the model; state the evidence. Otherwise use the Codex CLI's own measure.
- output capability: derived from the installed Codex CLI (build/runtime/tools/codex-cli, launcher hash), the model
  catalogue for gpt-6-luna/astra/sol (providerMaxOutputTokens, contextWindow from official docs or the CLI model list;
  cite) and the CLI flag that enforces the output reservation (reservationControlMapping.field). Cache with expiry.
- It must be fail-closed (never guess), zero spend, and covered by offline tests with no network.
End with `W369-SCHEMATIC-COMPLETE: yes`.
