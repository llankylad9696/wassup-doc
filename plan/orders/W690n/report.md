# W690n completion report

## Step results

1. **Routing and call ceilings — PASS.** Added `research-queries` on `claude-local/claude-opus-5-5` with a six-thousand-token ceiling and `mayAccept: false`; added `research-extract` on `gemini-3.5-flash-lite` with the configured `gemini-3.1-flash-lite` fallback, a four-thousand-token ceiling, and `mayAccept: false`. Added per-episode limits of three query-author calls and four hundred extraction calls.
2. **Research retrieval library — PASS.** Added injected query authoring, Wikipedia and Internet Archive discovery, exact-substring extraction guards, source classification, two-independent-primary-source delta construction, and a thirty-day text-only URL cache. The current verifier limits query plans to twenty rows and search results to three pages per query, and accepts verified support only from primary/official Tier 1 results; the CLI preserves those existing limits while discovery may return up to eight candidates.
3. **Retrieval CLI — PASS.** Added `--episode`, `--topic`, `--outline`, and `--max-queries` handling; existing query-plan reuse; four-query concurrency; one request per host per second; output writing; existing deterministic research-plan generation; cached exact verification and merge; and requested counts. Retryable network failures remain typed and stop the run. No live provider or retrieval call was made in this lane, as ordered.
4. **Offline test and registrations — PASS.** Added the injected retrieval test, the single `research-retrieval-verbatim-two-source` rule row after the script-authoring rule, and the library, CLI, and test in `GATE_FILES_AUTO` after the W690h test.

## Acceptance

- `node --check` for every changed `.mjs` file — **PASS** (`research_retrieval.mjs`, `research_retrieve.mjs`, `test_w690n_research_retrieval.mjs`, `gate_file_tiers.mjs`).
- `node build/tools/test_w690n_research_retrieval.mjs` — **PASS**.
- `node build/tools/test_research_evidence.mjs` — **PASS**.
- `node build/tools/test_rule_registry.mjs` — **PASS** (338 rules).
- `node build/tools/test_architecture_regressions.mjs` — **PASS**.
- `npm.cmd run test:affected -- --base 70b1dbe1dfe5a7bf84f5424b8fa1ac4c6f05975d` — **PASS**; `AFFECTED_TESTS_SUMMARY passed=9 failed=0`.
- `git diff --stat` / changed-path audit — **PASS**; tracked edits and the three new implementation modules plus this report are within the order's Files list.
- `git diff --check` — **PASS**.
- Live retrieval/model acceptance — **NOT RUN**, as the director runs it from the main checkout after collect.
