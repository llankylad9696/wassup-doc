# W669 implementation report

## Steps

1. **Done.** Provider-declared Gemini capacity 429s now qualify for shared cooldown recording without `GEMINI_INFER_SHARED_QUOTA`; the shared-quota inference opt-in and bucket threshold are otherwise unchanged.
2. **Done.** The primary P05 Gemini judge preserves retry metadata, waits once with the bounded delay for retryable failures, then tries Gemini once more before the existing Haiku fallback. Invalid routes still fail immediately.
3. **Done.** The P05 tie-break waits once between its two attempts when the first attempt is unavailable and retry timing is present. Both retry paths use the injectable `context.services.p05Sleep` override and the shared module sleeper by default.
4. **Done.** Added the source assertion and primary-judge/tie-break retry regression assertions using existing fixtures.
5. **Done.** Extended the existing `gemini-proactive-key-aware-pacing` registry row with enforcement for the capacity condition and both P05 retry assertions.

## Acceptance

- PASS `node --check build/tools/lib/llm_client.mjs`
- PASS `node --check build/tools/lib/p05_claude_judge.mjs`
- PASS `node --check build/tools/test_gemini_proactive_pacing.mjs`
- PASS `node --check build/tools/test_p05_claude_judge.mjs`
- PASS `node build/tools/test_gemini_proactive_pacing.mjs`
- PASS `node build/tools/test_p05_claude_judge.mjs`
- PASS `node build/tools/test_provider_rate_limits.mjs`
- PASS `node build/tools/test_gemini_admission.mjs`
- PASS `node build/tools/test_rule_registry.mjs`
- PASS `node build/tools/test_architecture_regressions.mjs`
- PASS `git diff --check`
- PASS `git diff --stat` lists only the five modified implementation/design-listed files; the report is the sixth allowed path.

## Changed paths

- `build/tools/lib/llm_client.mjs`
- `build/tools/lib/p05_claude_judge.mjs`
- `build/tools/test_gemini_proactive_pacing.mjs`
- `build/tools/test_p05_claude_judge.mjs`
- `build/config/rule_registry.json`
- `plan/orders/W669/report.md`

No network access, commit, release, or production action was used.
