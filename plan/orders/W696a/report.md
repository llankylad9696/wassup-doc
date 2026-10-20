# W696a report

Worktree: `.worktrees/W696a`

Start commit: `d1bc2b33703ad61af563046cf8828f5003505022`

## Steps

1. **PASS** — Added `runFinalMediaQa` with assembled-file loudness, black/freeze/silence, flash, stream-duration synchronization, and caption word-LCS checks. The final render oracle uses the existing final scope and receives the P12 static-span resolver.
2. **PASS** — P12 compiles the same SRT from the P01 alignment and narration that the delivery writer emits, stores `final_media_qa.json` under the active episode/run delivery directory, returns its path and SHA-256, and raises `QA_BLOCK` with failed check IDs. The call runs before collected inputs return, after current P12 input joins validate.
3. **PASS** — Added the strict `FinalMediaQaV1` schema with the required eight check IDs and report fields.
4. **PASS** — Added injected FFmpeg/ffprobe fixtures covering PASS and failure for each check, cue-number/timecode stripping, QA_BLOCK IDs, and a clean report.
5. **PASS** — Added the registry rule directly after `archive-pull-deep-field-scoped`; added the new library and test to `GATE_FILES_AUTO` directly after `test_w690e_archive_pull.mjs`.

## Acceptance

- **PASS** — `node --check` on all changed `.mjs` files.
- **PASS** — `node build/tools/test_w696a_final_media_qa.mjs`.
- **PASS** — `node build/tools/test_p12_p13_pipeline.mjs`.
- **PASS** — `node build/tools/test_p12_supplier_contract.mjs`.
- **PASS** — `node build/tools/test_rule_registry.mjs`.
- **PASS** — `node build/tools/test_architecture_regressions.mjs`.
- **PASS** — `npm.cmd run test:affected -- --base d1bc2b33703ad61af563046cf8828f5003505022`; `AFFECTED_TESTS_SUMMARY passed=209 failed=0`.
- **PASS** — `git diff --stat` contains only tracked files listed in this order; all new files are within the order’s file list.
- **PASS** — `git diff --check` is clean.

## Changed paths

- `build/tools/lib/final_media_qa.mjs`
- `build/tools/lib/p12_delivery_supplier.mjs`
- `build/schemas/FinalMediaQaV1.schema.json`
- `build/tools/test_w696a_final_media_qa.mjs`
- `build/tools/lib/gate_file_tiers.mjs`
- `build/config/rule_registry.json`
- `plan/orders/W696a/report.md`
