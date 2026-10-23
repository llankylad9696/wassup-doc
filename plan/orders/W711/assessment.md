# W711 - Outside production-system audit (codex/scc-break a9937a2e), item-by-item disposition (2026-10-23, Opus)

Source: user-supplied outside-LLM audit (2026-10-23). Each claim checked against HEAD (root ada1a8946 + scc-break 253125ce0).
Verdicts: ADOPT (build), ALREADY (exists; cite), REFINE (adopt with a correction), DEFER (after EP001, recorded), REJECT.

## Editorial architecture (audit sections 2, 3, 6, 12 A-C)

| # | Audit item | Verdict | Evidence / action |
|---|---|---|---|
| 1 | Beat-by-beat fulfilment -> editorial sequence planning | ALREADY (in progress) | W710 approved; A-B built (253125ce0: 47 sections, 183 context / 114 designed / 82 anchor requirements). C (P06 time gate) and D (hold-or-cut P07) are next. The audit audited a9937a2e, before A-B. |
| 2 | Correction to W710: never reuse one section verdict for every beat; separate asset understanding from per-placement admissibility | ADOPT (REFINE W710 B) | Correct. A-B counts a context beat met when its section holds accepted shots; that is a coverage *projection* only. C/D must place a shot over a span only when it is admissible for every requirement it covers: an existing pair verdict for that requirement (GENERIC+), else a deterministic check of the shot's recorded evidence (era from record date, place, mustAvoid, anchor names) against the span; a model call only when that check cannot decide. Asset perception stays cached per candidate (P05 pair evidence). |
| 3 | P07 data shape: one shot with source in/out, timeline in/out, coveredBeatIds[], relationship, cutReason | BUILT (D v1, f9134e996) | lib/editorial_shots.mjs derives shots deterministically from the allocation (shotId, coveredBeatIds, timeline in/out, holdOffsets, cutReason); P10 records each held unit's source window. The allocation schema is unchanged, so P07-P13 contracts and reuse stay intact. |
| 4 | Variety: continuing shot is a hold, not a repeat; replay after a cut is a reuse | BUILT (D v1) | V1 exempts holds; caps, spacing, camera moves and asset reuse count a hold once; a replay past the hold limit is still a repeat. |
| 5 | Cuts classed required / recommended / optional with a recorded reason; duration a soft preference except hard limits | ALREADY (designed) | W710 D hold table + cut rules; cutReason recorded per ADOPT 3. |
| 6 | P10 and P12 must consume continuous multi-beat shots (else planner decisions are not executed) | BUILT for P10 (D v1); P12 next | P10 sequence audit treats a hold as one shot; continueHeldShots plays held units on from the shot's source window. P12's per-beat watch-through is unchanged; the cut-level view is item 11. v1 holds moving footage only (a still's move restarts per node). |
| 7 | P05 3-beat sharing cap (p05_demand.json shareMaxBeats 3) -> section-wide candidate registry | ADOPT (with C/D) | Sharing becomes section-scoped once placement admissibility (item 2) guards each span. |
| 8 | Data/map/document beats: source values/documents first, no literal footage search | ALREADY | A-B: designed beats take zero literal P05 checks (W710 A). Documents keep anchor search (a real document is evidence). |
| 9 | Provider scheduling by expected value with an exploration allowance | ALREADY | Yield-tier ordering (7f60d5be5) uses a measured rate with a prior (replenish.priorAcceptRate 0.15, weight 4): untested providers sit in the top tier until evidence arrives, and a proven low-yield provider is still judged once a requirement's better options are exhausted (ordering is per requirement queue, never exclusion). |
| 10 | No embedding pre-filter | ALREADY | DECISIONS 2026-10-23 (W707 measured AUC 0.59-0.63). |
| 11 | P12 second QA view at every actual cut (outgoing/incoming frames, long holds, too-brief graphics, near-duplicates) + contact sheet + cut-decision report | ADOPT (after D) | Deterministic checks first (timing, reuse, reading time), model only for uncertain judgements. Contact sheet + cut report also serve the user's review of EP001. |
| 12 | Editorial fixture corpus (right/wrong place, wrong era, named person, holds, repeats, cut/no-cut transitions) testing whole timelines | BUILT (D v1) | test_editorial_shots.mjs: Hoover Dam 3-beat hold, new named person breaks the section, hold limit, stills, fair use, clip end, settings change, gap, variety hold vs replay, P10 continuation and clip-end clamp. |
| 13 | Blind A/B of EP001 sections, current vs planner | ALREADY (W710 F) | Run after D on rendered sections. |

## Reliability and throughput (audit sections 5, 8, 12 D)

| # | Audit item | Verdict | Evidence / action |
|---|---|---|---|
| 14 | Malformed model output must never become a footage rejection | ALREADY | p05_claude_judge.mjs: non-JSON -> typed UNKNOWN (rejudged), whole-batch Gemini malformed re-asked twice (f5b4a213c), capability-outage guard. |
| 15 | Per-route health dashboard (structured success, malformed, 429/503, deferred, accepts per call) | DEFER (partial now) | Counts exist in P05 receipts (providerAcceptRates, geminiFallbackDetail); one summary line per wave is cheap; full dashboard after EP001. |
| 16 | Do not raise concurrency to fix instability | ALREADY | Gemini admission + proactive pacing (provider_rate_limits, llm_rate_tracker). |
| 17 | Stage latency median/tail, queue vs work, bytes per accepted media-minute | ALREADY (partial) | stage_wallclock_review + ship_wallclock_review (W528/W530). Bytes-per-accepted-minute: DEFER. |

## Operations and maintainability (audit section 9)

| # | Audit item | Verdict | Evidence / action |
|---|---|---|---|
| 18 | docs/CHANNELS.md cites channel:init/status/doctor/sync with no package scripts | ADOPT (confirmed) | Tools exist (build/tools/channel_init/status/doctor/sync.mjs); scripts missing (also build/tools/CLAUDE.md channel:sync). Add the scripts + a test that every documented npm command exists. |
| 19 | worker_orchestration.json legacy S-stage refs + Claude CLI wording | ADOPT (liveness audit) | Consumed by supervisor, worker bridges, model_worker_pool, automatic_repair - so not dead. Audit which fields are read; quarantine unreachable S fields. After EP001 unless a live path reads a contradicting field. |
| 20 | autopilot_supervisor.mjs ~10.7k lines: extract services incrementally | DEFER | After EP001; never a big-bang rewrite (agree). |
| 21 | No GitHub Actions runs on the branch | REJECT as a gap for now | The release train's preship (critical + all suites, content-addressed release evidence) is the gate; CI on a push would duplicate it on a runner without channel state. Revisit when the repo has collaborators. |
| 22 | Branch divergence (57 ahead / 105 behind an older base) | ALREADY (process) | scc-break -> cherry-pick to root is the process; reconcile with a merge after EP001 so both branches converge (S0.5). |
| 23 | Provisional duration budgets | DEFER | Calibrate from EP001 receipts (stage wall-clock review already records them). |

## Scale and portability (audit sections 10, 11, 13, 14)

| # | Audit item | Verdict | Evidence / action |
|---|---|---|---|
| 24 | Three real episodes across two contexts before "production proven" | ALREADY | production_readiness_registry.json; S6.2 new-channel discovery after EP001. |
| 25 | Metadata + re-fetch recipes durable, bytes transient | ALREADY | Hard rule (no local media library). |
| 26 | Graphic design grammar, music-picture coordination, timeline inspection UI, post-publish learning | DEFER | Post-EP001 backlog; contact sheet (item 11) is the cheap first piece of the inspection view. |
| 27 | Things not to do (second orchestrator, vector DB, media warehouse, new render engine, overseer agent, relaxing hard constraints) | ALREADY | Matches DECISIONS. |

## Build order (this account)

1. Ship-af fixture fix (W705d frozen receipts drifted; sync tool + fast drift test). 2. Cherry-pick scc-break guards + A-B to
root. 3. Part C with placement admissibility (items 2, 7, 9). 4. Docs/CLI fix (18). 5. ONE batched ship; EP001 rebinds; P06 on
coverage-by-time. 6. Part D incl. P10/P12 contracts and fixture corpus (3-6, 12). 7. Cut-level P12 view + contact sheet (11).
