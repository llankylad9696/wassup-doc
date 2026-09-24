# Work order W48-SPOKEN — narration text is spoken words only (numbers/symbols as words), enforced by the engine

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna xhigh (Fast). Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra. Dispatch after W37-B integrates (shared S06/TTS files).

## Authorization
Continuity satisfied — proceed; HEAD may advance while you work (the order is bound to its work_orders entry, not to one commit; the packet identity is kept at live HEAD by the director). Modified protected gate files in the working tree belong to other integrated work awaiting the director's re-pin — they are not your concern unless your task touches them.
Authorized (work_orders id "W48-SPOKEN" in .codex/control-packet.json; standing user amendment + extension). Local-only: no network, no paid calls, no git writes, no real-episode state; do not edit the control packet.

## User HARD RULE (2026-09-24, verbatim)
"for all numbers don't type out the numbers ever that is a hard rule type out the wording so it is always correct and can't be misread by TTS. Do this for all instances that are like this."

## Task
1. `build/tools/lib/spoken_text.mjs`: (a) `validateSpokenText(text, {locale})` → typed findings for ANY digit, currency/percent/degree symbol, "&", "/", "~", "±", "–" used as a range, unexpanded abbreviations from a configurable list (U.S., km, ft, mph, No., vs., etc.), Roman numerals in names where ambiguous, times, and ordinals written with digits; (b) `toSpokenText(text, {locale, context})` deterministic converter used ONLY as a suggestion generator for authors (years vs quantities vs money vs decimals vs ranges vs phone-like numbers handled distinctly; en-US and en-GB variants, e.g. "and" usage) with unit tests covering money ("$48,890,995" → "forty-eight million, eight hundred ninety thousand, nine hundred ninety-five dollars"), decimals ("726.4 feet"), years ("1931" → "nineteen thirty-one", "2026" → "twenty twenty-six"), ranges ("2027–28" → "twenty twenty-seven to twenty twenty-eight"), percentages, large rounded numbers, negative numbers, fractions.
2. Enforce: S06 script validation (validate_script_package.mjs) and every TTS entry point (build/tools/tts_ai33.mjs and any other narration synthesizer) FAIL CLOSED if spoken text contains a violation (report line + suggestion from toSpokenText). Visual-intent / on-screen text lines are exempt; define how the script format marks spoken vs non-spoken text (reuse the existing script shape; document it in SCRIPT_RESEARCH_CONTRACT.md's schema section and scripts/EPISODE_TEMPLATE/README.md).
3. Also supply a pronunciation-dictionary helper for AI33 v3 (POST /v3/dictionaries, rules {from,to,matchType,caseSensitive}) so names that TTS mispronounces (e.g. Hualapai) can be fixed per channel without changing the text — code + mocked tests only (no network).
4. Tests + run test_architecture_regressions, test_execution_blueprint, plan/tools/regress.sh. Register new files in gate_integrity (AUTO). List protected files changed.

## Final message (<250 words)
Validator/converter design, enforcement points, test results, protected files changed.

## Director note (2026-09-25 01:20) — relaunch
W37-B IS integrated (commit eebd5e2) and the packet now records W48-SPOKEN active. Your previous hold was on a stale packet read. Proceed with the full task now. HEAD may advance while you work.
