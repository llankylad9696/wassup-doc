Kind: design
Worker: gpt-6-astra
Title: Unblock production Luna admission on the Codex subscription (P01/P05/P07/P09/P12) with a fail-closed bounded-response contract

Write only plan/orders/W270/SCHEMATICS/W416.astra.md (lane_build format: "Files:" block with EVERY file, one per line,
ending at a blank line; "Acceptance:" block of `node --test` lines only) and your report.

Base source: the EP001 candidate at C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/EP001-readiness
(branch codex/ep001-readiness-candidate, dd7b83b plus uncommitted candidate work). Read it there; never write there.
Your Files: paths are relative to that candidate tree.

Fact: production Luna tasks route through Codex CLI (W368/W369). admitLunaOutputBudget (lib/p_luna_routes.mjs) and
admitOutputBudget (lib/llm_limits.mjs) require a native output reservation and qualified complete-request measurement.
W370 (plan/orders/W270/SCHEMATICS/W370.astra.md in main) proved Codex CLI 0.147.0 has neither, so
QUALIFIED_CODEX_CLI_PROFILES = [] and every production Luna call is refused before inference. P01 cannot run.
The EP001 readiness sweep (plan/orders/EP001-READINESS-SWEEP/intelligence.md) did not list this blocker.

User decision (2026-10-07, verbatim): "find the path of least resistance to get video 1 done and ready and the system
fully functional. Genuinley working no blockers in one shot". Director selects option A from handoff UPDATE 12:
Design exactly:
1. A new admission class `bounded-response` for subscription transports with no native cap: prompt-declared maximum
   length, `--output-schema` (Codex exec flag) with the task's JSON schema, request-size check by a deterministic
   conservative estimator (state the formula and safety margin), and post-validation that rejects truncated,
   oversized, non-schema or non-final output (fail closed, no retry loop beyond the existing bounded retry).
2. Keep native-reservation admission unchanged for API transports. No profile is faked; QUALIFIED_CODEX_CLI_PROFILES
   stays empty. Record the admission class in the receipt/evidence so audits can see it.
3. Which config/policy row declares the class per route (build/config/llm_routing.json) and which schema changes.
4. Tests: bounded-response admits; oversized request refused before inference; truncated/invalid output rejected;
   API transports still require native reservation; no route can claim bounded-response without schema.
5. A director live check: one zero-cost P01-shaped Luna call through the Codex subscription that passes, as a command.
Luna gets EXACT instructions only. Zero paid spend. Effort high. End with `W416-SCHEMATIC-COMPLETE: yes`.
