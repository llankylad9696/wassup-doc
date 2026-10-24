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

## Streaming / parallel pipeline (user design 2026-10-01; audit in .worktrees/W211/plan/orders/W211/W211.report.md, copy kept in plan/orders/W211)
21. **Per-allocation closed loop.** Search a tier, slice/preview, review, then accept or deny. A denial widens the search for only that allocation; the loop ends on exhaustion, which goes to S17. It replaces the S13-S16 barriers and records append-only checkpointed events. Global de-duplication/assignment runs through a serialized coordinator, plus a final reconciliation pass. (W211 rank 3)
22. **Stream S12 sealed slices into S13/S14 unit work.** (W211 rank 2) Do this after W210 has landed.
23. **Per-chapter S23 to S24 streaming** after the S22 lock; the GPU semaphore stays narrow. (W211 rank 4)
24. **Supervisor ready-unit queue** with leases, heartbeats and per-resource-class concurrency pools: network wide, creative-model calls by quota, local GPU at 1. (W211 rank 5)
25. **S12 should not wait for S11.** Remote search needs only the plan, config and provider health.
26. **Audio in parallel (W212 attempt, 2026-10-01): not feasible as a small change.**
    - The supervisor dispatches workflows synchronously (`executeWorkflow`, with `spawnSync` package launches), so a side lane needs the item 24 ready-unit queue first.
    - The map gives the S19/S20 author steps census inputs. S20 also reads S15 review evidence and S19's music plan; check whether those are real data needs.
    - Do this together with item 24.
27. **S12 slice re-seal and delivery is CPU-bound, about 5 s per slice.**
    - Seen 2026-10-01 at 23:40 after the W210 ship: the process used 1.8 GB and wrote no checkpoint for more than 10 minutes while it rewrote `pool-slices/*/stream.json`.
    - Profile it. Likely causes are an O(n^2) stream rewrite and re-hashing the 72 MB candidates file.
    - Persist the checkpoint during re-seal.
28. **The ship script's preship runs the protected "all" hardening suite.** `affected_tests --preship` missed `astra_recovery_policy` for a `fetch_history_media` change (now mapped). Make the director's preship run exactly the same suite (see item 5).
29. **`ship_release.sh` adopt.** `if (... | tail -1)` hides adopt failures, because the pipeline exit status is tail's. Use pipefail or check the output.
30. **[RESOLVED 2026-10-02 by ba6b56b; W239 verified] Pre-existing test failure:** `engine/tests/youtube_excerpt_pool_pipeline.test.mjs` fails with "S18 visual validator requires the resolved domain sourcing contract with provenance". It already failed at 83a065e and is likely a W196 domain-strategy fixture gap. Fix the fixture.
31. **W216 offline S12 job-plan dry run** (built in `.worktrees/W216`, not integrated).
    - Its routing uses the preflight stamp bound to the previous W103 gate (`cutoverGateSha256`), so after every gate republish it reports 74 stranded entities.
    - Make it either evaluate preflight authorization offline from the registry plus credentials, or accept the latest stamp when only the gate hash differs.
    - Its `affected_tests` run also needs the pinned HyperFrames 0.8.67 package in the worktree.
    - Then wire it into preship.
32. **The gate manifest is 465 MB** (`build/gate_manifest.json`, 535 delegated approvals each embedding about 8 MB of `validationEvidence`). Every gate inspection parses it, which costs seconds and GB of memory per stage. Store the evidence content-addressed in a sidecar and keep only hashes in the manifest, with a migration. The tier is HARDCODED gate integrity, so design it carefully. The episode cursor was already trimmed on 2026-10-02 after it overflowed.
33. **Closed-loop per-slice review (the user's core design) does not work yet.** Seen live on 2026-10-02:
    - Concurrent consumers collide on one stage-journal name (`pool-s12-slice-index already has a fresh active run`).
    - The S14 stream fails with `candidate [object Object] not found` (`fetch_history_media.mjs` materializeStrips: `job.id` is an object).
    - Outcomes are `{ok:true, passingCandidates:[]}`, so `stoppedAllocations` stays at 0, nothing early-stops, and tiers 2-3 never widen before the 1-hour deadline.
    - Fix: per-slice stage identity, the S14 id bug, and a real-run test. Then raise consumers and the deadline policy.
34. **Held lane patches, ready to ship after Video 1 passes S16** (in `.tmp/held/`):
    - `W220.patch`: closed-loop consumers fixed (per-slice stage identity, S14 id bug; verified on a copy).
    - `W221.patch`: gate manifest goes from 512 MB to 1.2 MB with content-addressed evidence, plus a migration tool. Run its dry run first, then the migration on the live channel.
    - `W222.patch`: the offline S12 dry run, 14,112 jobs with 0 stranded, wired into preship.
    - Apply each with `git apply --3way` onto codex/astra, run its focused tests, and ship.
    - `W227.patch`: OmniRoute auto-start plus health check in the autopilot. Before shipping, change it so a failed health check holds only passes whose next stage actually uses an OmniRoute route. Today it holds every pass, which is a false blocker.
    - `W226.patch`: shared reuse-identity helper plus a rule and a static guard. It invalidates existing stage, S12 checkpoint and cache identities (one-time recompute), so ship it only between episodes, never mid-episode.
    - `W228.patch`: streamed JSON read, write and hash with no 512 MB ceiling, and aliases stored once per slot (smaller candidates). Verified at 1.09 GB synthetic. Raise `maxCandidatesPerSlot` once it ships. It changes the batch format, so ship it between episodes.
    - `W229.patch`: duration budgets from real Video 1 timings, with best-effort journal timing writes. Low risk; integrate at the next ship.
    - `W231.patch`: metadata-only channel search cache. Ship it between episodes.
    - W230 (per-provider timing targets) was blocked: the S12 checkpoint is deleted after publish. Rerun it against the `providersAttempted` and timestamps in `assets/history/_review/candidates.json`, or persist the timing data at publish.
    - `W232.patch` (supersedes W227): OmniRoute auto-start; a failed health check holds only passes whose next stage uses an OmniRoute route.
    - `W233.patch`: per-provider rate limits from the Video 1 batch. S12 now records request timing and writes `s12_provider_timing.json` at publish. Historical latencies were unavailable.
    - W234 (npm audit): report only, in `plan/orders/W234/W234.report.md`. Compatible patch releases exist; decide on any upgrades between episodes.
35. **Quiet output for the protected suite runner** (`verify_project_hardening.mjs`) was reverted on 2026-10-02: `engine:release` builds the delegated re-pin evidence (`outputSha256`/`outputLineCount`) from the runner output. Redo it only by binding the evidence to structured results, not printed lines.
36. **Keep the S12 search checkpoint until S13 accepts the batch.** On 2026-10-02 the 10:15 batch was internally inconsistent; the checkpoint had been deleted at publish, so the fix needed a full ~1 h re-search via `history:invalidate`. Also: an engine fix that changes S12 output must change the S12 reuse identity (W226), so a release alone re-publishes.
37. **W221 shipped early (2026-10-02 15:20)**: the gate manifest hit 536.9 MB and adopt failed with "Invalid string length". Migrated on titanic-works (backup in %TEMP%/gate_manifest.pre-W221.json; delete after the next successful adopt). Remove W221 from the held list.
38. **W245 Modal probe harness (held, .tmp/held/W245.patch)**: before using, review its `cloud/modal_render/app.py` change: it replaced `render_chapter.mjs` with bare `hyperframes render ... --gpu`; the Modal function is CPU-only (cpu=2), so `--gpu` may fail there and the wrapper rule is bypassed. S16 command: `node plan/tools/modal_probe.mjs --channel ..\channels\titanic-works --chapter <id>`.
39. **Adopt leaves new build/gate_evidence/*.json uncommitted in the channel** (2026-10-02, release 207c843); the next ship preflight refused. Adopt must commit the evidence it writes, in the same commit as gate_manifest.json.
- 2026-10-03: Titanic Works tool_invocation_log reached 527 MB with 385 entries (~1.3 MB each). Find which tool logs huge outputSummary/args and cap entry size (lane).

## W361 provider qualification follow-up (2026-10-04)
After W360A only seven media providers qualify (commons-agency, nasa, nasa-svs, openverse, unsplash, usgs-3dep, wikimedia).
Live probe: "contract does not define a safe live probe request" for dpla, freesound, klipy, loc, logo-dev, nasa-3d,
noaa-photo, pexels, pixabay, smithsonian, usgs, youtube (several PASSED before W360A: pexels, smithsonian, freesound,
klipy, logo-dev); NO_COVERAGE nara, internet-archive; TECHNICAL_REJECT europeana, polyhaven; brandfetch key not loaded.
Fix each (never remove), re-run `node build/tools/provider_probe.mjs --live` on main, promote PASS routes, extend
hardEligible in test_w360_committed_provider_eligibility.mjs. LOC, NARA and Internet Archive matter most for history.

## Operator UI v2 — full media suite (user 2026-10-10, after EP001 + agent fully working)
User, verbatim: "why is it only read only? I should be able to run episodes from it and start new channels etc it should be
able to be the full media suite without me ever having to open claude but anyway that is secondary to the work we are doing
I want episode 1 and the agent fully working first".
- v2 actions through existing CLI entry points only: start/resume episode, retry stage, approve gates, create channel
  (channel launch playbook), voice selection by the user (never auto-picked), ship/release status, provider keys status.
- Design pass with the official frontend-design skill; third-party UI skills only after vetting (read source first).
- v1 nit: episode selector shows "EP001 · conflict" (production-mode-hint ambiguity) on titanic-works.

## fframes evaluated (user 2026-10-10) — not adopted
https://github.com/dmtrKovalenko/fframes (MIT, Rust + Skia/Vulkan + libav). Not adopted: videos are Rust/SVG code (our render
layer is HyperFrames HTML + render wrapper --gpu + QA gates), heavy Windows toolchain (LLVM, prebuilt FFmpeg, Skia build),
speed claim is vs its own CPU backend only. Adopt its idea instead: agent-facing render inspection on HyperFrames output —
contact strip, onion-skin motion overlay, single-frame probe, audio analysis JSON — feeding motion/editing QA with the W462
rubrics. Optional later: one-chapter benchmark fframes vs HyperFrames.

## HyperFrames full-capability wiring (user 2026-10-10; supersedes "fframes-style inspection tools")
HyperFrames 0.8.67 already ships the agent inspection tools; unused by the engine today: `keyframes` (onion-skin motion
diagnostics), `beats` (music beat map for cuts/SFX), `normalize-audio` (LUFS matching), `compare`/`grade-compare`
(labelled comparison sheets), `media-treatment`, `benchmark` (fps/quality/worker tuning on this machine). Wire them into
P10-P12 QA with the W462 motion/editing/sound rubrics. Remotion: not adopted (duplicate renderer; HyperFrames covers it).

## YouTube research providers (user 2026-10-11, approved, after EP001)
User verbatim: "approve Data API and Analytics, queue after EP001". Source: user-supplied deep-research report
(Downloads/deep-research-report.md, 2026-10-11).
- YouTube Data API v3 provider (official, API key; Node `fetch` adapter under the provider contract/registry, no client
  library): competitor channel snapshots (channels.list + playlistItems.list + videos.list, ~1 quota unit each; reserve
  search.list, 100/day, for discovery only), persisted immutable daily snapshots, view-velocity + channel-baseline outlier
  scores feeding packaging_patterns sourceVideos (metricSource = measured by the engine, replacing the one-off manual NexLev
  pass of 2026-09-24). Quota ledger; resets midnight Pacific. User adds YOUTUBE_API_KEY to .env (never edited by agents).
- YouTube Analytics API (OAuth, own channel only) once Titanic Works has uploads: impressions CTR, retention, traffic
  sources -> calibrate packaging/pacing; stored separately from public competitor data; refresh token never logged.
- Not adopted: transcript-api (yt-dlp subs exist), Ollama, Tube Archivist/TubeSync, YouTube.js, YouTube-operational-API,
  BERTopic, SerpApi/DataForSEO. Optional later (not approved yet): OpenCLIP thumbnail similarity, KeyBERT tags, Trends alpha.
- Change lands via ship; a packaging-evidence change needs the P12 packaging rebinding check (UPDATE 246 stale binding).

## DeepSeek V4.1 Flash as paid fallback visual reviewer (measured 2026-10-17; user: "however you decide")
- Measured on the production calibration set (46 director-labelled treatments, same prompt/schema/parser/vote rule, K=1):
  0 false accepts, false-reject rate 8.1% (gate <= 10%; production Gemini 3.5 flash-lite 2.7%), 4/46 split votes
  (Gemini 2/138), ~36 s per vote, $0.06 for 138 votes (~$0.0004/vote). Accepts images (`deepseek-flash`); V4-Pro is text-only.
- Subject grounding, 13 hand-labelled cases: DeepSeek 9/13 and unstable between runs (same box IoU 0.8 -> 0.0), hallucinated
  an absent bicycle; Robotics-ER (production locator) 13/13, 3.8-flash (check) 12/13. Never a grounding route.
- Effort (user asked 2026-10-17 whether low effort explained the misses): the runs above sent no effort parameter, so the API
  default applied = thinking ON, effort HIGH (api-docs.deepseek.com/guides/thinking_mode). Re-run at reasoning_effort max, same set:
  calibration 0 false accepts but false-reject rate 18.9% (high: 8.1%; gate <= 10%) -> FAILS the gate; self-agreement 0.87, 21 unsure
  runs; it over-reads framing margins (rejects good push-in/parallax shots for hair touching the top edge); 2002 s wall (4x), 2.3x
  tokens. Grounding 10/13 (high 9/13), still hallucinated the absent bicycle. High is DeepSeek's best setting; max is worse.
- Decision: not in production for EP001 (Gemini reviewer is better, free, already calibrated). After EP001, candidate PAID
  FALLBACK reviewer for when the free Gemini pools are exhausted: full K=3 calibration receipt (~$0.20), route + fingerprint,
  rule row; provider is currently `provider-deprecated` in provider_registry.json, so re-enabling is a registry change.

## W636 channel generality - deferred by director 2026-10-18 (design below; no EP001 effect)
- Source: W632 audit Part A.2. Twice blocked/re-scoped (plan/orders/W636/report.blocked1.md, DEFERRED.md).
- Novelty "not channel-filtered" is NOT a bug: receipts live under context.root = the channel's own project, and usage
  records are checked record.channelId===channelId (treatment_ranking.mjs:197). Dropped.
- media_role_policy.mjs:88,275 literals reach only autopilot_supervisor.mjs (S-era S15 widening) and reviewed_still_asset.mjs:
  first prove whether those paths are live in the P pipeline; dead -> delete wholesale (replace-not-edit), live -> vocabulary.
- p03_visual_plan.mjs:70-71 and p05_claude_judge.mjs:47-48 prompt examples -> domain_strategies runtimeVocabulary. HARD
  constraint: for titanic-works the assembled P03 SYSTEM/REPLAN texts and P05 judge/tiebreak texts stay BYTE-IDENTICAL (test pins
  the HEAD sha) so P03 plan and P05 judgement reuse identities do not change. Plumbing: p05_pair.mjs P05_JUDGE_ROUTE (module
  constant) becomes per-channel; visualPlanRequestKind needs the vocabulary (plan/tools/rehearse_ep001_downstream.mjs:386 caller).

## W638 paired-states binder (before/after, comparison, comparison-split) - director 2026-10-18 - PRE-EP001 (DECISIONS row 103; COMPLETION_PLAN row 15)
- Gap: no P10 binder exists for the paired-states treatments. Their params need two rights-bound media states (`items[]`
  label+media{file,sha256,rightsReceipt}, or `source`+states), but P07 allocates ONE candidate per shot and P10 binds data values only.
  2026-10-18: 34 EP001 literal shots were offered only these treatments and P10 failed every ranked option; 2a907a2 makes the shot keep
  its own media treatments, so P10 falls back to the same footage (correct, but no wipe ever renders).
- Design: P07 picks a second candidate for a paired-states shot from the same opportunity's inventory (era/state contrast: e.g. Lake Mead
  full vs the bathtub ring), P08 materializes and reviews both (rights, integrity, framing match - matching_angle), P10 binds
  `items`/`states` from the two materialized assets with their hashes + rights receipts; a pair that fails any check falls back as now.
- Tests: binder unit test, P07 two-candidate selection, P10 render-graph closure includes both assets, P12 review of the wipe.

## W639 P-engine derivations for premium treatments that P07 now gates out - director 2026-10-18 - PRE-EP001 (DECISIONS row 103; COMPLETION_PLAN row 14)
- 82472c1 makes P07 offer only treatments whose required params the engine binds (rule p07-offers-only-engine-bindable-treatments).
  Still NOT bindable (so never offered): 2.5D camera moves (parallax-zoom/unzoom, camera-rig-depth-stack, rack-focus, camera-dolly-zoom:
  depthMap + foregroundFile/Sha256 [+ focusPlanes, heroMoment]); annotations needing a subject `target` (hw-*, outline-draw, vox-annotate,
  marker-highlight, yt-circle-pointer, freeze-frame-dressing); pan-stations `stations`, scroll-camera-story `chapters`; paired states (W638);
  grade-split-reveal `states`; seam transitions (`seam`, P12 owns); atmosphere `seed`.
- Design: a P08 derivation step per selected still: depth estimation + verified cutout (legacy build/tools/cutout.mjs + a depth model;
  maskConfidence >= 0.9 per the renderer contract), hash-bound under the run media root; P06 subject grounding (already two-model for
  tracked-annotation) supplies normalized `target` rects; then extend lib/p10_param_binders.mjs (one place) so P07 offers them again.
- Tests: binder unit tests per family + the P07 gate flips to offered once the derivation exists.

## P04 equal-tier provider diversity (W658a facts, 2026-10-19)
Equal-tier providers tie-break by provider ID (p04_demand.mjs:224), so commons-agency's first page (24 candidates vs need 4) meets
most historical/maps requirements and wikimedia/nara tier-1 variants become not-needed. Decide after EP001 P05 accept rates: if
commons-only requirements show low accept or repetitive media, fan the first page out across all equal-tier providers (bounded by
rate limits) or tie-break by measured P05 yield instead of ID. Pin in test_p04_demand.mjs.

## Dead legacy branch in test_architecture_regressions.mjs (W659a facts, 2026-10-19)
The `else` branch after :216 (pipelineId !== "p00-p13-v1") never runs; it is S-era (most map-dependent asserts would fail against the
P00-P13 map). Replace-don't-edit: delete it, and port the still-meaningful source checks it holds (fetch_history_media concurrency /
fail-closed batch publication, motion treatment + snap-report ownership, engine-to-plan import ban, Claude bridge lean-call checks,
youtube_transformative automatedYouTubeAudiovisualDownload exception) onto the reached path. Safety caps already live in
audit_gate_security.mjs:122/125 and test_fair_use_fallback.mjs:48.

## P05 thumbnail-first review, original only after accept (W672a facts, 2026-10-19) - after EP001
Why: EP001 canary P05 pulled Wikimedia/Commons originals (2.96 MB) for every judged pair; the 960px thumburl is 0.20 MB. Most judged
pairs are rejected, so most original bytes are wasted and they triggered upload.wikimedia.org 429s. W671 fixes the failure (host
concurrency 2 + in-stage retry after Retry-After); this item removes the waste.
Constraint (W672a sections 1-3): the P05 materialized file IS the render source (P06 merge -> P08 selected-asset manifest -> P10 lock ->
P11, hash-bound via sourceHash; no re-fetch), and the Wikimedia contract says "imageinfo.thumburl is review-only"
(provider_contracts.json:130; directMediaMustBeResolvedBeforeReview true, :103-108). So a design must: judge on the review rendition,
then materialize + probe the original for accepted pairs only and bind that sourceHash; never let a thumbnail reach P08/P10/P11.
Also applies to DPLA (preview fallback while resolution is pending is what P05 fetches today, W672a section 4).

## test_p04_frontier_scale CPU-speedup flake under the parallel gate (2026-10-19)
W670 collect gate failed once: "cached-page replay needs at least 5x CPU speedup, got 4.16x" while 8 tests ran at once; alone it
measures 7.83x (main) and passes 2/2 in the W670 tree. Make the benchmark load-robust (best of 3 runs, or run it in the serial tier)
so a contention dip cannot fail a collect or a ship.

## W674 rehearsal harness from any source run (W674a facts, 2026-10-19)
rehearse_ep001_downstream.mjs is pinned to run prefix run-v1-ff3d1146 and its reopen_archive/1 P05 receipt; seedSyntheticP05 clones a
checked image AND a checked video candidate/materialization template from P05 (it cannot build from P04 alone; synthetic clips are bytes
only). A refreeze makes a new run with no archive. Generalise: W624_SOURCE_RUN (default: current pointer), templates from current
receipts, synthetic candidate/materialization rows when no video template exists. Not needed for EP001: the live canary runs P06-P12
on ship #9 directly (UPDATE 463).

## Learn archival provider limits from response headers at run time (2026-10-19)
Europeana returns `ratelimit-policy: "personal";q=50000;w=3600` + `ratelimit: ...;r=<remaining>;t=<reset s>`; api.data.gov
(Smithsonian, NASA) returns `x-ratelimit-limit` / `x-ratelimit-remaining`. Record them per key (like W662 learned Gemini limits) and
pace to min(configured, learned x 0.9), so a quota change (key tier upgrade or reduction) is picked up without a config edit. W675
set the configured values from the 2026-10-19 probes. User action pending: ask Catalog_API@nara.gov for the 150,000/month NARA tier.

## engine:release wall clock with full reuse (ship #9, 2026-10-19)
Ship #9 engine:release took 491 s vs a 93 s baseline although W677a (plan/orders/W677a/facts.md) shows it reused every preship
result (374 REUSED_TEST, critical/all RELEASE_SUITE_REUSED source=preship). The release report's reuseHitRates are lifetime
ledger totals, not per-release figures (misleading: report per-release counts too). Profile where the 491 s goes (reuse
verification of 374 input closures? qualification export 137/140 identities ran?) and cut it.

## A02 claim corroboration across pages (2026-10-21, director)

A02 verifies a claim only when two independent primary sources quote the same NORMALIZED claim text. Extraction runs per page,
so each page words its claim differently and new claims almost never group: EP001 shadow A02 produced 29 quote-backed
candidates, 0 verified (all "Fewer than two independent primary sources"). Design: after extraction, for each single-source
claim, ask the next relevant primary page(s) (ledger seeds + discovered) for an exact supporting quote of THAT claim (bounded
Gemini call with the claim in the prompt), then group by claim id, not text. Keep the verbatim-quote and independence checks.
Also: LOC JSON API is behind a Cloudflare challenge / documented 1 h block; NOAA and ScienceBase block at CDN level (never
bypass) - recheck LOC after cooldown; logo-dev qualification shape contract is stale (search returns a plain array).

## From EP001 P05 2026-10-23 (UPDATE 543)
- provider_clients.mjs pixabay adapter still reads the dropped `picture_id`; use `videos.<size>.thumbnail` and consider
  rejecting `isAiGenerated`/`isLowQuality` hits. Bundled for after EP001 because any provider_clients.mjs edit changes
  every provider's adapter fingerprint (whole-file hash in adapterFingerprintForSource) and forces a full P04 refetch.
  Class fix: bind each provider's fingerprint to its own client source + shared helpers, not the whole file.
- nasa-svs: 24 candidates use the video itself as preview (mp4/mov), so preview review cannot run; derive a poster
  (SVS media group thumbnail) in the adapter.

## W708 outside-repo review (2026-10-23; plan/orders/W708/assessment.md) - ranked, all after EP001
- Shorts repurposing stage: 2-3 vertical cuts per episode from the strongest beats (after the first retention pull), reusing
  rights-cleared media, own credits and Shorts-outlier packaging.
- On-screen text OCR (local ONNX, e.g. RapidOCR) on P05 judge keyframes: deterministic watermark/bug/burned-subtitle defence
  and newsreel title-card evidence (names, places, dates) for the W707 era gate.
- Technical shot quality per moment (Laplacian sharpness, blockiness, noise): pick the cleanest copy across hosts, rank
  moments inside a grade.
- Dissolve/fade-aware moment boundaries in p05_moment_index (archive films; ffmpeg scene score misses dissolves).
- OTIO/FCPXML export of the P10 locked timeline for human finishing in DaVinci Resolve.
- Explicit fake-engagement prohibition in platform_compliance_policy.json (YouTube answer/3399767) + guard test that no module
  automates views, likes, subscriptions or comments.
- Search-trend timing (seasonality, anniversaries, rising interest) in E0 topic selection and publish-date choice.
- IA collection-targeted query shape in P04; Save Page Now for cited research sources (citation durability).
- Decided NOT to do: MCP wrappers for media providers (W708 verdict), AI video generation as primary visuals, template hook
  libraries, API auto-upload, view bots of any kind.
- HIGH: "us-federal-work" rights basis for Internet Archive (W708 second follow-up): FedFlix 13,556 items, only 4,698 pass
  IA_ALLOWED_RIGHTS_QUERY; federal works (Signal Corps RG 111, Navy RG 428, presidential libraries, NTIS Bureau of
  Reclamation films) are excluded for lacking an IA licence tag. Admit only with authoritative evidence (NARA catalog
  useRestriction Unrestricted, or a federal-agency creator for gov.ntis.*); donated newsreels stay excluded.
- Provider candidates from FootageFlow (W708; proposal to the user first, keys by the user): DVIDS (HIGH, US military media
  API, ~1.8M assets, per-item rights, pairs with us-federal-work basis), ESA Multimedia (MEDIUM, space imagery), British
  Pathe (licensed route only), free stock Dareful/Mixkit/Coverr (LOW), GDELT + Met/AIC for research (LOW-MEDIUM).
  DVIDS approved 2026-10-23 (user added the key); adapter in progress (W709).

## W709 implementation-level review (2026-10-23; plan/orders/W709/assessment.md)
- MEDIUM: multilingual per-provider queries (FootageFlow method): each provider's query profile names its catalogue
  languages; P04 adds a translated query shape that keeps the English required concepts. Needed for non-English
  megaprojects (Panama, Channel Tunnel, Three Gorges, Suez) on Europeana, Trove and national archives.
- The W708 shot-quality item uses Metachlorian's measured recipe: 0.45 sharpness + 0.25 stability + 0.3 not-severe.
- Trial only: Gemini native-video window selection on the final accepted long clips, compared with the W510 moment index.

## Still-photo holds across beats (W710 part D v2; deferred 2026-10-23, director)
- v1 (f9134e996) holds moving footage only. A still cannot hold yet: build/treatments/still-motion.mjs gives every render node its
  own plate fade-in (intro) and its own sine.inOut move over that node's duration, so a still held over two beats would flash and
  restart its move at the boundary.
- Design: P10 passes holdPhase {offsetMs, totalMs, first} in the held nodes' treatment parameters (derived from
  lib/editorial_shots.mjs, never from the allocation); still-motion computes the whole move over totalMs and each node plays its
  sub-interval with ease "none" (the shot's first node keeps the fade-in, later nodes start at opacity 1); render_oracle and the P11
  still checks read the shot length, not the node length. Then add "image" to editorial_hold_policy.json holdableMediaTypes with
  its own cap (hold table: stills 3-6 s) and still-motion as the only continuous still treatment.
- Done when: test_editorial_shots covers a held still; a two-node held still renders without a fade or motion discontinuity
  (frame diff at the boundary below the per-frame motion delta).

## Editorial reuse-spacing optimisation (outside review 2026-10-23; after EP001's cut report)
- Today V10 (storyboard_variety.mjs) only validates reuse (exactAssetReuseMax 2, callbackMinSpacingSec 60 after distinct moments);
  nothing in P07 prefers fresh imagery or chooses the placement that maximises the gap between unavoidable reuses.
- Design: soft term in P07 allocation scoring - relevance + continuity + novelty - repetition, repetition decaying with time gap and
  stronger for overlapping source intervals than for different moments of one reel; explicit editorial callbacks allowed with a
  recorded reason; holds never count as reuse (W710 D). V10 stays the hard floor; accuracy beats spacing.
- P10/P12 check on the real timeline: cut report lists each repeat (asset, source interval overlap, gap ms, callback reason).
- Calibrate weights from EP001's actual repeat patterns first. Done when: cut report section exists; P07 test shows a fresh equal-
  relevance shot preferred over a repeat and the larger-gap placement chosen.

## Section-level shot-sequence choice in P07 (outside review 2026-10-23; after EP001 review)
- editorial_shots.mjs merges consecutive units that already chose the same footage; it does not compare whole arrangements of a
  section. Check first whether P07's allocation + independent review already reason over sequences; if not, P07 proposes 2-3
  complete section arrangements and the reviewer picks, scored on progression (wide -> detail -> human), variety and narration fit.

## Production metrics (outside review 2026-10-23; after EP001)
- Per episode: completed without developer intervention (y/n + count of code changes during the run), wall clock to finished
  video vs runtime/complexity, cost per finished minute, reuse hit rate on reruns, repair scope (units redone vs total), human
  acceptance (re-edit size). Written by the supervisor at P13; trended across episodes; used to decide which upgrades earn time.

## Portability proof (outside review 2026-10-23)
- After EP001: EP002 on titanic-works and one episode on a contrasting channel profile (e.g. contemporary finance pacing/mix) with no
  engine source edits and no manual state repair during the run.

## P06 per-beat count shares one still across beats (W713 measurement, 2026-10-23)
- 28 home beats (0.074 of EP001 narration) count real by sharing one accepted still with another beat of the same section; P07 can
  show it only once. P06's inventory projection should read the same beat-to-shot matching (section_borrow.mjs matchSectionShots)
  so the 0.55 gate measures placeable real coverage. Re-measure at EP001's next P06 first.

## Faceless-channel 2026 gap set (W719; user approved 2026-10-24, after EP001 delivery)
Order: plan/orders/W719/W719.opus.md. Items: (1) YPP bar doubling (verify; time-to-8,000 h in new-channel discovery),
(2) Shorts cut from our own episodes with inherited rights, (3) seasonality / trend / dated-hook term in A01, (4) mid-roll
suggestions at section boundaries in the Studio sheet, (5) outlier attribution topic-vs-packaging + explicit benchmark tiers +
age-adjusted near-in-time baseline outlier score for the native Data API provider, (6) owned revenue = PROPOSAL for the user
(email + lead magnet first; affiliates; digital product; Shopping only after YPP). Source: Tryahd X article (2026-10-09) and the
youtube-outliers-claude-code method (MIT); policy claims verified on the Help Center first.

## Script / writers-room learnings from user sources (W723; user 2026-10-24, after EP001 delivery)
Order: plan/orders/W723/W723.opus.md. Adopt A-K: outline novelty gate vs competitor transcripts, rising revelation order
(advisory), misconception-flip + evidence-credential hook archetypes, chapter framing line, emotional register variety, persona
drop-off panel (advisory), measured VO spectral tilt + final-MP4 loudness + no faded last word + duck level check, frame strips at
cuts + map north-up/coordinate check + no narration over a real person speaking, persistent open-loop motif (motion distill),
depth-parallax stills, Shorts spec. Lyria music and Sonniss SFX are provider candidates for the user to decide.
