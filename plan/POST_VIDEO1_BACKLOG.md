# Post-Video-1 backlog (authoritative list; read after compaction)

Recorded 2026-10-01 by the director. The user's instruction: finish Video 1 first, then do these. Keep this file current: tick items off and add new ones as they arise.

## Wall clock / speed (user priority: sustainable video-to-video, project-to-project)
1. **Sourcing in the background.** S12 needs only the S09 media plan. Run sourcing concurrently with other stages, and with the previous video's render, so its 1-2 h leaves the critical path. This was the biggest agreed win.
2. **Provider circuit breaker.** Skip a provider after a few consecutive failures within a run. Unsplash produced 136 failures in EP001 S12.
3. **Channel-level search-result cache.** Metadata only, bound by query identity, so related episodes on the same channel don't repeat identical queries.
4. **Per-provider timing targets.** Use this run's S12 timing data (W198 instrumentation) to set targets for search, download and probe.
5. **Release cycle is 35-45 min.** The cost splits as preship ~10, engine:release 15-20 and sync ~7 minutes. Shrink it, and make preship run the exact protected "all" suite the release runs. Today, release-only failures (EP literals in published config, timeouts under release load) cost several cycles.
6. **Quiet test/tool output.** Print failures plus a summary only, so lanes re-read less (lane speed).
7. **W198 wall-clock changes** (S09-S30 budgets totalling 90 min, overrun timing alerts) sit in `.worktrees/W198` and were never integrated. Review and ship them.
8. **Shadow/dry-run tooling** must overlay the matching engine and gate state onto the copied channel. W204 hit false gate failures and a stale S12 sheet in the copy.

## Rendering
9. **Modal cloud render (W207, in main, disabled).**
   - When S16 builds real Video 1 chapters, render one chapter locally and on Modal profile `munyad123`. Compare per-frame time, start-up, cost and SSIM. Enable the backend if it passes.
   - The user's design: 1 workspace per video normally; FAST/TURBO modes; weighted least-used ledger; ceiling under $30 per workspace per cycle.
   - Check Modal's terms on multiple free workspaces before relying on several.
   - Frame-range sharding only if HyperFrames proves exact-range identity.
10. **W205 single-session render is shipped.** Measured ~2 s/frame capture on this laptop, so a local full video is ~10 h. Hence Modal.

## Integrations (user decides; report-only first)
11. **W202, paused.** Inventory every `.env` service plus a free-tier-only OmniRoute allowlist, written to `plan/orders/W202/W202-PROPOSAL.md`. Show it to the user, who picks what to integrate. The user said "on omniroute you are aiming for only free tier quotas and limits" and "before you integrate anything stop and show me and ask me".
12. **OmniRoute always on.** Auto-start and health-check OmniRoute whenever a video runs; the user requested this.
13. **Unused services found:** Internet Archive (archival), Vecteezy (stock), Cloudflare (Browser Rendering/R2), AICompute.au, ExperientialLabs; TwelveLabs and NVIDIA used only lightly. All are proposals only until the user chooses.

## Reliability / correctness
14. **W197 reuse-identity audit.** It died before finishing (Agent.Space 402); its worktree holds partial work. Finish it: one shared reuse-identity helper, a rule registry entry, and a static test.
15. **W199 follow-ups.** False-blocker triage is live. Keep converting duplicated literals and expectations to resolver reads as they surface.
16. **npm audit advisories** (adm-zip, hono via HyperFrames; direct undici). Assess them; no forced upgrades.
17. **Generated rung.** The GPT Image 2 via Codex route is down. Qualify Gemini 3.8 Live (quota-window-exhausted).

## Accounts / quota
18. The main Codex account resets **2026-10-06 21:46**; `.codex-b` runs on 5-hour windows. Lanes rotate automatically (`plan/tools/lane.sh`).
19. The Opus weekly limit resets **2026-10-07 18:00 UTC**. Keep Opus lean and delegate diagnosis to narrow lanes.

## Next content
20. **EP2** on the full sourcing-first engine, after the items above that reduce wall clock (1, 2, 5).
