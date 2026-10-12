# W505 P-stage producer short-circuit: an unchanged stage does not re-run its producer

Kind: complex

START FROM: HEAD (c6ec854 or later). Read first: plan/orders/W501/REPORT.md finding "P-stage receipt reuse is
observational, not a producer short circuit" (build/tools/lib/p_stage_runtime.mjs ~318-348 recordPStageReuseBoundary
logs hit/miss after producePxx already ran). User rule (DECISIONS "Hold EP001 ..."; memory "Reuse everywhere"): reuse
every pass whose input identity is unchanged, at every stage; redo only changed or failed work.
Do: in build/tools/lib/p_stage_runtime.mjs runPStage, BEFORE calling produce(context): if the stage's current input
identity (the same identity the reuse ledger records: stage input identity incl. the previous stage's receipt content
identity, code identity / implementation hash, engine/config read-set, policy) equals the identity bound in the existing
valid receipt for this episode, and every output artifact referenced by that receipt exists with its recorded hash, then
skip produce(), re-validate the receipt with the stage gate exactly as a normal completion would, record a reuse "hit",
and return COMPLETE with the existing receipt. Any mismatch, missing/changed output, gate failure, or a stage flagged
non-reusable (e.g. stages with live time-dependent checks - list them from the code) falls back to running produce().
The decision must be fail-closed and logged (stage_timing / reuse ledger reason). Respect the existing selective rebind
(W493) and stage-retry semantics; do not change receipts' schema.
Tests: build/tools/test_w505_stage_short_circuit.mjs (node:test, registered in build/tools/lib/gate_integrity.mjs): an
unchanged stage skips the producer (spy) and returns the same receipt; a changed input, a missing output, a changed output
hash, and a code-identity change each run the producer.
Files you may change: build/tools/lib/p_stage_runtime.mjs, build/tools/lib/stage_reuse*.mjs or reuse-ledger helpers it
uses, the new test, build/tools/lib/gate_integrity.mjs (registration).
Acceptance (run all, report each): node --check; node build/tools/test_w505_stage_short_circuit.mjs;
node build/tools/test_p_stage_reuse_ledger.mjs; node build/tools/test_p_early_cutoff_reuse.mjs;
node build/tools/test_p_supervisor.mjs; node build/tools/test_w358_p00_p03_real.mjs;
node build/tools/test_architecture_regressions.mjs. Commit naming W505 (if the sandbox blocks git, leave the diff and say so).
