# Full-agent completion plan before EP001 (2026-10-17)

Authority: DECISIONS "Full agent complete before EP001; nothing left unfinished (2026-10-17)". EP001 resumes only after every row
below is DONE, closed as OBSOLETE with evidence, or answered by the user. Facts for the old backlog: plan/orders/BACKLOG_AUDIT/
facts_1_20.md and facts_21_39.md (Haiku, evidence only).

## Done today
| Item | Commit |
|---|---|
| Qualification reuse (per-treatment content identity, gate reuse, evidence store, incremental fixture) | e0931fb, 98f9a5f, 1b8f3fd, 768bdc6 |
| Gemini client throughput (TPM counted output; 2 keys per call) - also speeds P05/P06/P10-P12 | eaa0e21 |
| Spend-ledger lock under concurrency | bd55998 |
| camera-dolly-zoom: camera coverage (never shows past source content) + valid synthetic dolly source | dc63f5e |
| tracked-annotation: spotlight ghost (feather + one-frame jitter padding) | b957385 |
| Fixture root ownership (no wipe of a running qualification) | dc63f5e |

## Remaining - engineering (director; Codex quota out, Haiku for frozen 1-3 file pieces)
| # | Item | Why it matters for every episode | Status |
|---|---|---|---|
| 1 | Qualification run #9 with NO accepted losses (all 69 treatments PASS) | every treatment available to the planner | RUNNING |
| 2 | EP001 P03 re-derive on the new engine (F20 same-shot fix) in the contained rehearsal, then P06->P13 rehearsal to P13 PASS | P07-P13 never ran on real data | next |
| 3 | F10: one verified long video serves several beats through distinct scenes (order W621) | more real footage, fewer gaps | todo |
| 4 | F9: ship speed - test closures far too wide, warm preship cache (W622) | every release 35-45 min | todo |
| 5 | count-up / fade-through calibration margin | reviewer stability | todo |
| 6 | S-era ids left in configs | no legacy paths | todo |
| 7 | Provider follow-ups (W361): providers without a safe live probe (LOC, NARA, Internet Archive first for history) | sourcing coverage per channel | todo (re-check current state) |
| 8 | HyperFrames QA wiring: keyframes (motion), beats (music cuts), normalize-audio (LUFS), compare (approved 2026-10-10) | motion/sound QA in P10-P12 | todo |
| 9 | Motion distill (approved 2026-10-11): turn LottieFiles motion-design + GSAP timeline/performance guidance into engine motion rules and deterministic checks | consistent premium motion across channels | todo |
| 10 | Per-provider circuit breaker + timing targets; tool_invocation_log entry cap | wall clock, disk | todo |
| 12 | Modal cloud render (W207, in main, disabled): one chapter local vs Modal (per-frame time, start-up, cost, SSIM), check Modal terms on multiple free workspaces, enable if it passes | P11 render is the longest stage | todo |
| 11 | Background/streamed sourcing (old backlog 1, 21-26): P04 sourcing off the critical path | biggest wall-clock win episode to episode | todo (design) |

## Needs the user
| # | Item | Ask |
|---|---|---|
| U1 | Real public-domain dated before/after image pair for before-after-wipe qualification (fixture uses a graded stand-in) | permission to download (source, size named before download) |
| U2 | YouTube Data API provider (competitor outliers for packaging) | add YOUTUBE_API_KEY to .env (agents never edit .env); Analytics OAuth only once the channel has uploads |
| U3 | Scope (answered 2026-10-17): Modal cloud render IN; Operator UI v2 and OmniRoute OUT (after EP001) | done |
