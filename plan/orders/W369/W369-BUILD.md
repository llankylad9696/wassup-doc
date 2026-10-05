Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W369.astra.md

Implement order W369 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W369.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W369/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W369-READY-TO-SHIP: yes|no`.
Repo governance (failed W305/W285 before): every NEW build/config/*.json and every new test named by a package
script must be registered in exactly one tier in build/tools/lib/gate_integrity.mjs, and every new config file needs
a configCoverage entry plus a config-governance-<name> rule in build/config/rule_registry.json (copy the shape of
config-governance-supervisor-side-lane; its validator enforcement must point at the module that reads the file).
NEW tests you write use the fixture-episode helpers (build/tools/lib/fixture_episode.mjs), never a literal EP### id;
never rewrite identities in existing tests.
STRICT SCOPE: change ONLY the files listed on the schematic Files: lines; any other changed file fails verification.
Do not change test expectations, fixtures, pinned hashes, assertions, package scripts, routes or docs unless the
schematic names that exact change. Do not tidy or "improve" anything else. Follow the instructions literally.

## Original order (context)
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
