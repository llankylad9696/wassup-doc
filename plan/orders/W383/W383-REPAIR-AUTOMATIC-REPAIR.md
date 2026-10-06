# W383 implementation amendment — projection-bound repair recognition
Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W383.astra.md
max_output_tokens: 4500
final_response_reserve_tokens: 1600

Implement only the final section titled `Astra correction: consume projection-bound releases for repair recognition (2026-10-06)` in the design file. This is an exact implementation order, not a diagnosis task. Do not infer additional fixes, alter design decisions, widen scope, run any FIX/repair round, or change any other file. Use the existing W383 draft in this worktree as-is.

Files:
build/tools/lib/automatic_repair.mjs
build/tools/legacy/test_engine_release_train.mjs

Exact changes: follow every bullet and all ten ordered fixture cases in that Astra section. The production helper must select release evidence through `readAdoptedProviderQualification({root})`, bind it to the computed tree and accepted projection digest, preserve all current release/protected/ancestry checks, return `evidence.releaseFile`, and retain fail-closed null behavior. No tree-only fallback, directory scan, mutable adoption-JSON trust, qualification renewal, provider eligibility change, gate change, or production/channel mutation. The test keeps the existing positive assertion and adds all specified positive/negative cases with per-mutation byte/ref restoration; no test mutations may be committed.

Acceptance:
node --test build/tools/legacy/test_engine_release_train.mjs
node --test build/tools/test_auto_repair_runner.mjs
node --test build/tools/test_provider_qualification_release.mjs
node --test build/tools/test_provider_qualification_lineage.mjs

Run only these named commands. If the Luna environment cannot execute child processes, report that limitation and stop; the director will run the same commands. Do not edit `.env`, call providers, change episode state, or commit.
