# W491 Per-unit checkpoints + partial-failure continuation for P05/P08; reusable P12 QA; account-free reuse keys

Kind: complex

START FROM: HEAD (256d44c or later). Prior work to build on, not redo: W473 (267b591) per-unit reuse P04/P06/P07/P11/P12; W454 reuse-everywhere; 0a83a52 readiness free-space probe. Audit evidence: plan/orders/W490/AUDIT_P04_P13.md (read it first).
Rules: content identity only (never weaken reuse identity: every reused unit must be bound to the exact content/config/route it was produced from); fail closed; no shell:true; never hardcode episode ids; node --check every edited file; run every test you touch plus test_architecture_regressions.mjs and test_p_supervisor.mjs; leave changes uncommitted; write the report with exact files, before/after behaviour and test output.

Problem: P05 checks every candidate/requirement pair with no per-pair checkpoint and one relevance/probe error aborts the stage
(p_media_adapters.mjs:213,217; p05_checks.mjs:22-33). P08 runs gap-by-gap with no checkpoint and any non-quota Opus error throws
the whole stage (p08 :206,209). P12 final QA key contains runId and the attempt id (p_delivery_adapters.mjs:77,128,223,563) so QA
never reuses; concat and Opus creative acceptance rerun every attempt (:535,676). Luna/Opus reuse keys include the Codex account
(p_luna_routes.mjs:111, p_editorial_options.mjs:64) so switching account discards answers.
Do: per-pair (P05) and per-gap (P08) work-unit checkpoints via the existing stage_retry_store work units; a failed unit is recorded
DEFERRED with its typed cause and the stage continues and reports partial results per the stage contract (only fail the stage when
the contract requires that unit); P12 QA/concat/acceptance keyed by content hashes of inputs (chapters, final file, config), not
run/attempt; drop the account from semantic reuse keys (keep it in provenance). Files: p05_checks.mjs, lib/p_media_adapters.mjs
(P05 path only - W490 owns cache keys in that file: coordinate by touching only the P05 check loop), p08_*.mjs, lib/p_delivery_adapters.mjs,
lib/p_luna_routes.mjs, lib/p_editorial_options.mjs, + tests.
