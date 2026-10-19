# W682 implementation report

## Steps

1. **Provider search split — done.** Extracted `planProviderSearch` from `adaptS12ProviderFrontier` and added `dispatchProviderSearch` over the non-demand provider frontier. The existing adapter retains the demand dispatch and output path.
2. **Pre-transfer cap — done.** Candidates with known bytes above `p05_demand.json` `transfer.maxBytes` return a closed rejection before preview or full materialization, with the configured byte values in the technical reason.
3. **Preview-first review — done.** Eligible candidates download bounded preview frames and then the thumbnail, when available, through the P05 materialization gate and host-aware download service. A preview sheet uses the existing ffmpeg sheet pipeline and visual judge dispatch. A preview REJECT closes the pair without full transfer; ACCEPT or UNKNOWN continues through full materialization and review.
4. **Transport host attribution — done.** Deferred errors without their own URL/host fall back to the candidate direct URL, then source URL.
5. **Regression coverage and rule registration — done.** Added `test_w682_preview_first.mjs`, registered it in `GATE_FILES_AUTO`, and added the `p05-preview-first-review` rule row.

## Acceptance

- `node --check build/tools/lib/p_media_adapters.mjs` — PASS
- `node --check build/tools/lib/p05_claude_judge.mjs` — PASS
- `node --check build/tools/lib/p05_pair.mjs` — PASS
- `node --check build/tools/lib/gate_file_tiers.mjs` — PASS
- `node --check build/tools/test_w682_preview_first.mjs` — PASS
- `node build/tools/test_w682_preview_first.mjs` — PASS
- `node build/tools/test_p05_claude_judge.mjs` — PASS
- `node build/tools/test_p05_pair_checkpoint.mjs` — PASS
- `node build/tools/test_w581_p05_pair_content_error.mjs` — PASS
- `node build/tools/test_w582_p05_sheet_content_error.mjs` — PASS
- `node build/tools/test_p04_discovery_routing.mjs` — PASS
- `node build/tools/test_p04_model3d_routing.mjs` — PASS
- `node build/tools/test_p05_ladder_retry.mjs` — PASS
- `node build/tools/test_rule_registry.mjs` — PASS
- `node build/tools/test_architecture_regressions.mjs` — PASS
- `git diff --check` — PASS

Only the W682 files named in the order were changed. No external network was used.
- `git diff --stat` — PASS; tracked changes are limited to the rule registry, gate tier list, judge, pair adapter, and media adapter listed in the order. The new W682 test and this report are untracked deliverables listed in `git status --short`.
