# P04-P13 reuse / cache / recovery audit (2026-10-11, read-only, Opus director via Explore agent)

Paths relative to build/tools/. rt = lib/p_stage_runtime.mjs, rs = lib/stage_retry_store.mjs.

## Cross-cutting
- writePArtifact keys outputs by runId:stage:role (rt:334); the check happens AFTER produce() (rt:189) -> no skip; a matching key keeps old bytes and discards the new work; changed inputs in the same run -> STALE_CHECKPOINT (rs:34-35, BLOCKED non-retryable rt:419).
- Stage identity is global: ~25 whole files (all build/config, provider_registry, llm_routing, worker_orchestration, episode mp3, job manifest, previous stage output content) (rs:54-62).
- runId binds engineCommit + adoptedEngineTreeHash (rt:69,84): a new commit/adoption = new run = every per-run cache orphaned.
- P_REUSE only writes a ledger (rt:267-278); it never skips a stage.
- Engine rebind archives the run's whole checkpoint dir when any stage reopens (lib/p_engine_rebind.mjs:300,385).
- lib/p_stage_gates.mjs:8-34 imports the P03/P07/P08/P09/P11 scripts and p_media_adapters, and rt:14 imports p_stage_gates: an edit to any of those is a change for every stage -> reopen from P00 + new run.
- stage_retries.json (485 KB) is read and rewritten in full on every artifact write (rs:17,26).

## Per stage
| Stage | Granularity | External cache | Partial failure | Gap |
|---|---|---|---|---|
| P04 | per provider page + candidate (provider_frontier.mjs:161-253) | per-run checkpoint store; identity includes whole p_media_adapters.mjs source hash (:72-74) | failing provider deferred; others continue; 20 s/90 s timeouts | new run/adapter edit -> all queries rerun |
| P05 | whole stage, sequential pairs (p05_checks.mjs:22-33) | media in _work/<runId>; episode store only if contentHash known (p_production_media_services.mjs:49); Luna answers reused but keyed by Codex account (p_luna_routes.mjs:111) | one relevance/probe error aborts stage (p_media_adapters.mjs:213,217); 120 s transfer timeout | redownloads per run, no per-pair checkpoint |
| P06 | per gap/round (p_gap_recovery.mjs:30,44) | via P05 path | deferral throws but finished gaps kept (p06:92) | lost on rebind |
| P07 | per chapter part <=16 units (p07_allocate.mjs:72-103) | Opus answers reused across runs keyed by prompt+account (p_editorial_options.mjs:64-68) | failed part throws; earlier kept | chained parts: edit chapter k invalidates later parts; any P07 code edit invalidates all |
| P08 | whole stage, sequential gaps (p08:127-218) | re-runs the full P04 search (p08:233); widening disabled (wideningSteps:[] :242) | non-quota Opus error throws stage (:206,209) | after rebind requeries every provider |
| P09 | per audition (p09:370-389,444-446); sourcing unchekpointed (p_audio_sourcing.mjs:94-106) | Gemini auditions reused across runs; media per run | music transport failure throws stage (:106); ffmpeg 30-60 s timeouts | sourcing+downloads repeat each attempt |
| P10 | whole stage, local compile | n/a | whole | fine |
| P11 | per chapter (p11:121-133); fingerprint excludes runId (render_fingerprint.mjs:17) but includes asset PATHS (:56) that live in _work/<runId> (p_render_adapters.mjs:120,134) | rendered chapters beside chapter dir | finished chapters reused on retry (:147); render timeout max(900 s, 5x duration) | every new run re-renders all chapters; audio mix (p_chapter_audio.mjs:84), 120 s HyperFrames check (p11:151-154), render oracle rerun every attempt |
| P12 | whole stage sequential; QA cache key includes runId (p_delivery_adapters.mjs:77,128) | Gemini observation per-item progress (p_media_observation_packets.mjs:83) | any QA failure blocks; 1 h command timeout (:417) | final QA producer identity includes attempt id (:563,223) -> never reused; concat + Opus acceptance rerun every attempt (:535,676) |
| P13 | freeze/purge checkpoints | n/a | whole | fine |

## Ranked gaps -> orders
1. Rebind reopens everything after a shared-file edit -> W493.
2. runId-scoped caches (pages, media, recovery) -> W490.
3. P11 re-render every new run (path fingerprint) -> W490.
4. No stage-level skip (produce() before checkpoint check) -> follow-up after W490/W491.
5. P05/P08 no per-unit checkpoint; one error aborts -> W491.
6. P12 QA never reused -> W491.
7. Remote media re-downloaded each run -> W490.
8. Reuse keys include Codex account -> W491.

## Supervisor between stages -> W492 (+0a83a52 already removed the two disk tree walks)
Watcher waits 0 s after progress (autopilot.mjs:293); the gap is pass work: OmniRoute health up to 180 s when unhealthy (omniroute_lifecycle.mjs:45,64-71; paid twice at startup autopilot.mjs:422,424); recovery resolver 3x per pass (autopilot_supervisor.mjs:7652, p_readiness.mjs:92, :7697), each gate re-running assessP00Currency incl. 15 MB mp3 hash (p00_context.mjs:91-101, rt:58), resolver memo only P00-P05 (p_recovery_resolver.mjs:21), P11-P13 gates hash rendered MP4s (p_stage_gates.mjs:239,270,326) -> grows with progress; readiness: git rev-parse, engine-release + provider-qualification reads, 751 protected-file hashes (:98), SHA-256 of ffmpeg/ffprobe/browser (:161), stage identity again (:166); stage identity again at :7662; results dir walked twice (:7684,7687); npm spawn; stage_runner loads full gate graph. Live: 16:10:03Z wake -> 16:10:20Z audit -> 16:13:50Z P00 launch; journal lock holds only ~0.4 s/15 s. No per-phase timers exist.
