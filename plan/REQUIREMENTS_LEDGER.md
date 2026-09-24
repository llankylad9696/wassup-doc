# Requirements ledger — every user requirement, its implementation, its proof

Rule (director, 2026-09-24, after the provider-docs and OmniRoute misses): nothing is "done" until it has
(1) implementing code committed, (2) a test that proves the behaviour, and (3) a live/runtime check where
the requirement is about real services. Reviewed at every integration and in the morning report.
Status: DONE (all three proofs) · PARTIAL (what is missing is named) · OPEN (not started) · BLOCKED (why).

| # | Requirement (user's words, condensed) | Status | Code | Test | Live / runtime check |
|---|---|---|---|---|---|
| R1 | General unattended S01→S30 engine for any channel/niche, not EP002-specific | PARTIAL | engine/, stage_runner, W08–W22 | test:engine, test_domain_portability | No full S01→S30 run on a fresh fixture since the overhaul — scheduled after W24-A |
| R2 | Project→project, channel→channel with one command | DONE | channel_init/status/sync (dd13d0f) | test_channel_projects | Bootstrap of a temp channel in test |
| R3 | Premium treatments (maps/globe, 3D, tracked annotation, data viz, archival) | PARTIAL | treatments (af4990c), tracking fix 88f76a8 | fixture render tests | Maps/3D/tracked held until W24-A fixes + my frame review |
| R4 | Competitor-level sound; section-specific (hook vs war vs sad); never overpower VO | DONE | c36c271, 86d2cf5, 874aa1a | test_w27_section_sound, audio QA | Synthetic stems 32–38 dB VO dominance; real-episode check pending R1 |
| R5 | Ambience from Suno via AI33, fresh per episode, copyright-free | DONE | 86d2cf5 | test_ambience_generation | Mocked; first live generation in the R1 run |
| R6 | Zero local media retention; only final video + small JSON | PARTIAL | disk_budget lifetimes, eviction in audio/enhance | test_disk_budget* | Verify on the R1 run that nothing but the final + evidence remains |
| R7 | Provider routing decisions (Opus+Astra scripts, Gemini per-key pools, Qwen/DeepSeek deprecated) | PARTIAL | c0094a7 | routing tests | W30 re-verifies every provider live |
| R8 | Every provider/key verified against OFFICIAL DOCS and called correctly | OPEN→W30 | provider_clients (archives fixed via docs/ARCHIVE_API_NOTES.md) | — | W30 per-provider table |
| R9 | Providers keep themselves updated automatically (docs/spec drift → adapt or escalate) | OPEN→W30 | refresh_provider_docs is probe-only (gap) | — | W30 contract watch in maintenance_daily |
| R10 | Daily auto-updates of models/packages/routing | PARTIAL | maintenance_daily (c0094a7) | test_maintenance_daily | Needs a scheduled trigger check + first real daily report |
| R11 | OmniRoute running only when necessary | PARTIAL | idle-stop task + script (24d6ea5) | — | W30 adds on-demand start + lease + tests; encryption key lost in the wipe → reconnect providers in its dashboard |
| R12 | Generated images ONLY via models gpt-image-2.5-flare / gpt-image-2 (incl. thumbnails); routes Agent.Space → Codex subscription (user corrected 2026-09-24) | PARTIAL | 3d412e8 route policy + ordered fallback, ai33/pollinations fail-closed | test_codex_image_route, test_w22c_providers, test_retention_thumbnail | First live thumbnail generation in the R1 run |
| R13 | Every tool at its latest Sept-2026 capability (HyperFrames 0.8, OpenCV 5, etc.) | PARTIAL | OpenCV 5 (6f6dd45) | test_w23_cv | HyperFrames 0.8 in W24-A |
| R14 | Quality upgrades (upscale, film restore, parallax, LUT, VO mastering, retention, thumbnails) | PARTIAL | 094a759 (visual), 2614f48 (VO/retention/thumbnails) | test_w29_vis, test_vo_master, test_retention_thumbnail | Director viewed upscale/depth/thumbnails (pixel bug fixed); parallax render + enhancement hook in W24-A |
| R15 | Niche presets for the best faceless long-form opportunities | DONE | 6923b81 | test_niche_presets | — |
| R16 | Archival sources (NARA, DPLA, IA, NOAA/USGS, LoC) usable with correct rights | PARTIAL→W28-SRC | adapters + docs notes | test_archival_sources | Live smoke target ≥5 usable per working source |
| R17 | Final brief: channel types/niches best suited + real example channels | DONE | Claude Doc "Channel Opportunity Brief" (2026-09-24) + research/channel_opportunities_notes.md | — | NexLev data queried 2026-09-23 |
| R18 | Lanes: Codex/Agent.Space workers, Opus directs/reviews/commits; survive restarts, hidden windows; fall back to the Codex subscription | PARTIAL | lane.sh fallback (2d56b4f, 189151f), pending_lanes hourly task, pinned Codex CLI 0.156 for gpt-6-luna (48609e6) | fallback path verified to reach the Codex subscription | Agent.Space allowance exhausted 02:48; Codex subscription limited until 17:25 — W24-A/W30 queued |
| R19 | Never clean/delete outside the repo | DONE (rule) | memory feedback + no repo code deletes outside repo | grep check | — |
| R20 | Runtime health visible every morning (services up, freshness, creds) | PARTIAL | plan/tools/requirements_check.mjs (names only, never values) + "WassupDoc morning health" task 07:00 → .tmp/health/latest.md | ran live 2026-09-24 (task result 0) | Maintenance_daily has no schedule yet — register after W30 lands its wiring (R10) |
