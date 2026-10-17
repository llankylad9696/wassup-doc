# W606 report

**The P12/P09 route changes are in the W606 worktree, but live acceptance is incomplete.** No commit, ship, or channel run was made.

| Route | Before | W606 route |
| --- | --- | --- |
| P12 chapter and final media | Gemini 3 Flash Preview, `generateContent` | Gemini 3.5 Flash-Lite, `generateContent` |
| P12 watch-through image | Codex Luna, subscription transport | Gemini 3.5 Flash-Lite, `generateContent` |
| P12 watch-through audio | Gemini 3 Flash Preview, `generateContent` | Gemini 3.5 Flash-Lite, `generateContent` |
| P09 audio observation and review | Gemini 3 Flash Preview, `generateContent` | Gemini 3.5 Flash-Lite, `generateContent` |
| Escalation | None | Gemini 3.8 Flash, `generateContent` |

Every new Gemini route uses Google request format with `systemInstruction`, labeled media before the instruction, image-only `MEDIA_RESOLUTION_HIGH`, `thinkingLevel: "high"`, and a 48,000 token request budget. The [route configuration](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W606/build/config/llm_routing.json>) sets a **40 physical-call per-episode escalation cap**. FAIL and UNCERTAIN first passes receive a recorded confirmed, overridden, or unconfirmed outcome; unavailable escalation leaves the Flash-Lite verdict explicitly unconfirmed. The cap now returns unused retry slots after a completed call.

The active P12/P09 observer paths and receipt checks no longer use Flash Preview or the Codex watch-through image route. Flash Preview remains in the generic model catalog and limits; Codex Luna remains in unrelated tasks and legacy native review validation.

**Acceptance**

| Check | Result |
| --- | --- |
| `node --check` on changed JavaScript; parse changed JSON | PASS — 36 files checked |
| Changed tests individually; P12/P09 gate tests | PASS |
| `test_rule_registry`, `test_architecture_regressions`, `test_w602_gemini_request_format` | PASS |
| Actual-media qualification dry run | `DRY_VALID` — 4 cases |
| Watch-through image benchmark dry check | `DRY_VALID` — 2 cases |
| P09 real-audio qualification dry run | `DRY_VALID` — 6 cases |
| `npm.cmd run test:affected -- --base HEAD` | **FAIL** — it exposed a stale Flash-Lite ceiling assertion, which is fixed and passes alone; `test_w358_p00_p03_real` lacks its retained audit input in this worktree; the runner then timed out on the reuse-ledger lock |
| [Live contract check](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W606/build/tools/live_model_route_contract_check.mjs>) | **LIVE_BLOCKED** before dispatch — 0 of the attested 19 Gemini keys are configured here |

The live check therefore has **no latency or VALUE verdict to report** for any of the five routes. After merge, the director still needs to run the live qualifications and this contract check with the configured key pool.