# W456 reuse enforced at every step (director, 2026-10-09)
nKind: architecture

Authority: DECISIONS row "Reuse enforced at every step (W456)" (user verbatim, two statements). W454 built reuse
paths; nothing measured whether they hit. Evidence: bootstrap runs 24-27 reused 0 of ~130 cacheable tests because a
per-run env path (BOOTSTRAP_SNAPSHOT) entered the traced environment hash (fixed b783ffb). A silent miss is
indistinguishable from "nothing to reuse"; this order makes misses visible and enforced everywhere.

Role: you are the architect. Read-only on code. Output: plan/orders/W270/SCHEMATICS/W456.astra.md plus, when larger
than one lane, W456A..W456n.astra.md each with exact `Files:` (disjoint from W453 and from each other) and
`Acceptance:` lines (`node ...` commands), in the W307 schematic format used by W454B*.astra.md.

Design required:
1. One shared reuse ledger helper (lib/) every step calls: {step, unitId, identitySha256, outcome: hit|miss|fresh,
   missReason: no-record | identity-changed:<components> | refused:<why> | disabled:<why>}. Never store secret values;
   per-component digests only (pattern: affected_tests.mjs environmentKeyDigests).
2. Inventory EVERY step with an input identity and wire it to the ledger: hardening/preship tests, affected tests,
   engine:release suites, adopt replay, provider qualification/preflight/probes, P00-P13 stage receipts (B2/B7),
   model-call reuse (B3 store), media search/fetch caches, render chunks, TTS/AI33, QA checks, lane_build acceptance.
   For each: file:line of the identity computation, which components can be volatile (env, absolute paths, temp dirs,
   timestamps, pids, ordering), and the fix.
3. Enforcement: a miss whose recorded identity components are all unchanged except named-volatile ones is a
   REUSE_REGRESSION and fails the step's summary/gate; summaries print per-step hit rate. A guard test per step
   runs the step twice on identical fixture inputs with different launcher env/tmp paths and asserts the second run
   is all hits.
4. Fastest-route retries: a rehearsal entry for each long chain (bootstrap: preship -> release -> sync -> adopt) that
   re-runs only the failed step with the fix (e.g. adopt replay of the critical suite in a channel-shaped checkout)
   before re-running the chain. Specify the CLI.
Constraints: fail closed (identity covers every input that can change output); medium/high effort; no edits.
