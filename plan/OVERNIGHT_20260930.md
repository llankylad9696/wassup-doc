# Overnight 2026-09-30 → 10-01 — Video 1 end to end on the final sourcing-first engine

Director: Claude Opus 5.5 (weekly usage 6%, 5-hour window 44% at 20:55 UTC). Workers: Codex gpt-6-luna only (Agent.Space balance is empty). Mandate (user, 2026-09-30): stay on goal through compaction; fix failures intelligently for every future video and channel; minimise wall clock; Gemini keys working at full legal speed ("fast good review stages"). Full allowance to use every provider/tool in the project: free tiers, the user's keys, and the no-auth OmniRoute free lanes (build/config/free_first_routing.json, omniroute_free_lane_sources.json). The user has left me in charge.

## GOAL (never drift)
Video 1 (Titanic Works EP001, Hoover Dam / Lake Mead) produced S01→S30 on the final sourcing-first (pool-first) engine at premium quality, with the engine proven reusable for any episode or channel.

## Hard rules (all enforced in code)
- **Visual fill:** real subject footage, then reviewed real still with motion or annotation, then a content-matched catalog/map/3D/diagram treatment, then generated (narrative only, capped). No repetitive cards.
- **Credits:** small, semi-transparent lower-left `CREDIT: <source>` on every third-party excerpt. Source audio always stripped. Sources listed in the description, plus a credits document.
- **Sourcing:** subject-literal YouTube/news/agency footage and public-domain archives (USBR, HAER/LOC, NARA, NPS) first. Stock gets short terms and must fit the context.
- **Mix bands:** real 20-35%, archival 20-30%, designed 35-50%, stock ≤10%, generated ≤5%. These are the floor to beat, not a target to copy.
- **Gemini routing:** Gemma for strips, Flash Lite for video, overflow to qualified Live, 3.x Flash never in bulk. Least-loaded rotation across all 19 keys.
- **Standing constraints:** numbers as words in narration; the voice is the user's choice (narration already exists); HyperFrames renders always `--gpu`; never hand-edit job/cursor/evidence records; no uploads or publishing; no spend beyond authorisation.
- **Lane hygiene:** fresh worktrees only; retire each after integration; tests must pass after commit; check for conflicts before every commit.

## Pipeline tonight
1. W187 (credits, smart sourcing, mix bands, premium treatments) and W188 (W103 gate publisher) are running. The b97tmmott chain commits both, then runs W189.
2. W189: Video 1 → pool-first, keep S01-S08, supported restart at S09, parity with everything above, S09-S30 shadow proof, stage upgrades where they save wall clock.
3. Ship W181 + W185-W189 together (fix preship failures in ONE batch: run `npm.cmd run test:affected -- --base <last release>` first).
4. Watch Video 1 live S09→S30 with a background watcher. For any failure: read the error, classify it (engine class vs instance), fix the class with a lane plus tests, ship, and confirm the job reopens (W176 rule).
5. S12-S15 wall clock: target minutes for review. If it is slow, profile it immediately (rate tracker, per-key distribution) and fix it. Use OmniRoute free lanes for text work where it helps.
6. Renders: measure the chapter-render concurrency the laptop can take, then parallelise within that limit.

## Log
- 20:55Z: plan written. Live: W182/W183/W184 shipped. Video 1 parked at S15 (missing selections.json) until the W189 ship.
- 21:14Z: W188 done, ready (publisher + selector re-verification; ship republishes the gate). Waiting for W187; then the chain commits both and runs W189.
- 22:53Z: W187 done (credits + metadata + credits docs, subject-first queries, context-fit review, variety limits, mix bands, premium treatments; 52 tests pass). Its 'no' is only the rejected live-probe copy. Chain commits W187 + W188 and starts W189.
- 00:05Z: W189 committed e05a59a (pool-first routing, release revision S09 restart). Shadow did not reach S09: S08 TTL stale and shadow gate drift. Real gap: the pool shortlist drops YouTube excerpts. W190 dispatched (YouTube in pool, streaming S12-S15, time-proof S08, real Video 1 S09-S30 shadow). Pre-ship batch test running in parallel.
- 05:16Z: W190 committed 0771a17. Video 1 shadow S09-S30 PASSES (credits, audio stripped, Sources section, credits document, GPU smoke). Pending: streaming consumer (S13-S15 still wait for the full S12 batch). Shipping W181-W190 now.
