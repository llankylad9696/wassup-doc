# W694c implementation report

Base: `a1ecadd80d8cec52c3566fe200ca10a79b7198c0`  
Scope: AudienceInsightsV1 comments insight builder, CLI, schema, tests, registry entries, and this report.

## Steps

1. **PASS** — Added `buildInsights` and `mergeInsights`. The builder uses `analyzeCommentBatch` for classification, ranks complete question and correction lists, preserves source and channel labels, and emits the normalized corpus SHA-256. Merged results retain separate source documents with own-channel results first.
2. **PASS** — Added the raw-file and channel-URL CLI paths. Channel collection uses `YOUTUBE_DATA_API_KEY` when present and the existing collector's yt-dlp fallback otherwise. Raw collection output is cached beside the insights file for seven days. Injected-collector tests confirm key forwarding and fresh-cache reuse. The requested real corpus invocation could not complete because its input file is absent; see acceptance below.
3. **PASS** — Added the `AudienceInsightsV1` JSON Schema.
4. **PASS** — Added fixture and injected-collector coverage for ranking and cap, existing-classifier corrections and buckets, deterministic hashes, merge order, and seven-day cache reuse. Added the rule-registry row and automatic gate-file entries at the ordered insertion points.

## Acceptance

| Check | Result |
|---|---|
| `node --check` on every changed `.mjs` file | **PASS** — checked `audience_insights.mjs`, `lib/audience_insights.mjs`, `test_w694c_audience_insights.mjs`, and `lib/gate_file_tiers.mjs`. |
| `node build/tools/test_w694c_audience_insights.mjs` | **PASS** |
| `node build/tools/test_comments_learn.mjs` | **PASS** — `rows=7 topicRequests=1 mergedAdvisories=3`. |
| `node build/tools/test_rule_registry.mjs` | **PASS** — 345 rules; all config files tiered. |
| `node build/tools/test_architecture_regressions.mjs` | **PASS** |
| LIVE-FREE command for `engineering-megaprojects` | **FAIL / unavailable input** — `research/channels/engineering-megaprojects/comments/comments_raw.jsonl` does not exist in this checkout (`ENOENT`). No substitute data or network collection was used; comment and video counts therefore could not be reported. |
| `npm.cmd run test:affected -- --base a1ecadd80d8cec52c3566fe200ca10a79b7198c0` | **PASS** — `AFFECTED_TESTS_SUMMARY passed=5 failed=0`. |
| `git diff --stat` scope and `git diff --check` | **FAIL** — `git diff --check` is clean and the worktree paths are within the ordered Files list, but the expected `insights.json` output is absent because the named raw corpus is missing. |

## Changed paths

- `build/tools/lib/audience_insights.mjs`
- `build/tools/audience_insights.mjs`
- `build/schemas/AudienceInsightsV1.schema.json`
- `build/tools/test_w694c_audience_insights.mjs`
- `build/tools/lib/gate_file_tiers.mjs`
- `build/config/rule_registry.json`
- `plan/orders/W694c/report.md`

No commit was created. No network or provider access was used.
