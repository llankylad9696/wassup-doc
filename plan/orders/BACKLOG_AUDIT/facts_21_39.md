# Backlog items 21-39 + W361 + HyperFrames wiring: evidence facts

Scope: plan/POST_VIDEO1_BACKLOG.md lines 41-120. Evidence only, no decisions. No tests run, no files changed except this report.
Search caveat: greps were head-limited (3-25 lines per search). "none found" means no hit in the searched paths within the shown head, not a proof of absence. Rows marked "not checked" ran out of budget.

## Items 21-39

| # | short title | S-era only? (evidence) | P-system equivalent found (file:line or "none found") | key search terms used |
|---|---|---|---|---|
| 21 | Per-allocation closed loop (search, review, accept/deny, widen per allocation, coordinator) | yes. Text names S13-S17 barriers and S12 search. | partial: build/tools/p04_discovery.mjs:36-39 `resolveDeferredFrontier` / queryLedger status running/deferred. P07 per-chapter batch with independent review per part: build/tools/p07_allocate.mjs:94-122. No accept/deny/widen loop found in p04, p08, lib/p_gap_recovery.mjs (head-limited). | closed loop, widen, deny, denial, exhaust, accept, tier, runDiscoveryFrontier, resolveDeferredFrontier |
| 22 | Stream S12 sealed slices into S13/S14 unit work | yes. S12/S13/S14 ids. fetch_history_media.mjs is the S12 module. | partial: build/tools/p04_discovery.mjs:11 imports `adaptS12ProviderFrontier` (S12 output consumed by P04). No P-file import of lib/pool_slice_stream.mjs (seal consumer, CONSUMER_ORDER). "stream" hits in p08 are the word "downstream" (p08:386). | sealed, stream, pool_slice_stream, pool-harvest-sealed, adaptS12ProviderFrontier, CONSUMER_ORDER |
| 23 | Per-chapter S23 to S24 streaming; narrow GPU semaphore | yes by stage ids (S23/S24). | partial: build/tools/p11_render_chapters.mjs:129 and :141 `renderTail` promise chain serializes `gpu:true` renders (one at a time). No per-chapter streaming S23 to S24 found (P11 is the render stage). | semaphore, renderTail, gpu:true, S23, S24 |
| 24 | Supervisor ready-unit queue with leases, heartbeats, per-resource pools | yes in part. build/tools/lib/autopilot_supervisor.mjs has 155 "lease" hits; it is the S-era autopilot supervisor. | none found for a ready-unit queue in build/tools/lib/p_pipeline_supervisor.mjs (no lease/queue hits). Partial P analogue: per-mode limiter createP05Limiter (build/tools/p05_checks.mjs:42, modes materialize/judge). Heartbeat only for discovery budget (build/tools/p04_discovery.mjs:82, setInterval saveBudget). Capability lease in build/tools/preflight.mjs:22 (not a unit queue). | ready-unit, lease, heartbeat, concurrency pool, createP05Limiter, capability_lease |
| 25 | S12 should not wait for S11 | yes (S11/S12 ids). | not checked. P04 import list (p04_discovery.mjs:2-7) shows no S11 import; dependency edges not traced. | S11, S12, import list p04 |
| 26 | Audio in parallel (W212; side lane needs item 24) | yes. autopilot_side_stage.mjs:52 regex `^S\d{2}$` and side-stage lease (autopilot_side_stage.mjs:35-59). | partial: P audio modules exist: build/tools/lib/p_chapter_audio.mjs (16.1K), build/tools/lib/p_audio_sourcing.mjs (19.3K), build/tools/p09_audio_plan.mjs. No P-stage side lane found. Parallel execution with other stages not checked. | side-stage, autopilot_side_stage, S19, S20, p_chapter_audio, p09_audio_plan |
| 27 | S12 slice re-seal CPU-bound (~5 s/slice; O(n^2) rewrite; re-hash 72 MB) | yes (`pool-slices/*/stream.json`, S12). | none found: no P file imports pool_slice_stream.mjs or references "pool-harvest-sealed". lib/pool_slice_stream.mjs:116 holds the sealed-slice schema check (kind pool-harvest-sealed-slice.v1). Profiling/fix status not checked. | re-seal, reseal, stream.json, pool-slices, pool-harvest-sealed |
| 28 | Preship runs protected "all" hardening suite; astra_recovery_policy mapping missed | yes in origin (S18/S-era fetch_history_media change); the mapping is shared. | partial: build/config/affected_tests.json references astra_recovery_policy; build/tools/tests/astra_recovery_policy.test.mjs exists. affected_tests.mjs has preship logic (lines 39, 128, 272, 369). P-specific preship: none found. | preship, astra_recovery_policy, affected_tests |
| 29 | ship_release.sh adopt hides failures via `\| tail -1` | no (plan/tools/ship_release.sh is generic). | none found (not P-specific). Evidence in file: plan/tools/ship_release.sh:11 `set -euo pipefail` is present; line 357 still reads `if (cd "$rel" && node build/tools/channel_sync.mjs ... --release "$tag") \| tail -1; then` (the pipe pattern persists on the channel_sync release step). Lines 135-141 use a JS adopted-tree check. | pipefail, tail -1, adopt, channel_sync --release |
| 30 | Pre-existing failing test youtube_excerpt_pool_pipeline (S18 visual validator contract) | yes (message names S18). Backlog marks it RESOLVED 2026-10-02 (ba6b56b). | none found. Test file exists: engine/tests/youtube_excerpt_pool_pipeline.test.mjs. Pass/fail not run (no tests run per task). | youtube_excerpt_pool_pipeline, S18 visual validator, find engine/tests |
| 31 | W216 offline S12 job-plan dry run; cutover gate stamp rebinding | yes (S12 dry run, W103 gate). | none found for a job-plan dry run in P files. `cutoverGateSha256` appears in build/tools/lib/creative_reuse_identity.mjs, lib/media_flow_identity.mjs, lib/provider_essentiality.mjs, publish_media_flow_gate.mjs, test_provider_contracts.mjs. "stranded" appears in build/tools/lib/autopilot_supervisor.mjs, lib/terminal_assignment.mjs, lib/work_orders.mjs, reset_episode.mjs (none in P files). | job-plan, dry run, cutoverGateSha256, stranded, preflight stamp |
| 32 | Gate manifest is 465 MB; move evidence to content-addressed sidecar | no for the manifest itself (generic build/gate_manifest.json). | partial: build/tools/migrate_gate_evidence.mjs imports storeGateEvidence, resolveGateEvidence, writeGateManifestAtomic from build/tools/lib/gate_evidence.mjs. Content-addressing of the sidecar not verified. Observed size: build/gate_manifest.json = 9,863,726 bytes (mtime Sep 16) in this worktree, which does not match the 465 MB / 512 MB figures in the backlog (may be a different copy; not resolved). | gate_manifest.json, validationEvidence, content-addressed, sidecar, migrate_gate_evidence |
| 33 | Closed-loop per-slice review does not work (slice stage collision, S14 "candidate [object Object]", no early stop) | yes (S12/S14, fetch_history_media materializeStrips). | none found in P files. Stage id "pool-s12-slice-index" appears only in build/tools/author_media_shortlist.mjs and build/tools/test_pool_slice_stream.mjs (non-P). Fix status not checked. | pool-s12-slice-index, slice index, candidate [object Object], materializeStrips |
| 34 | Held lane patches W220-W234 in .tmp/held/ | not applicable (inventory item). | see per-patch rows below. | .tmp/held, W220..W234 |
| 35 | Quiet output for protected suite runner (verify_project_hardening) reverted | no (build/tools/verify_project_hardening.mjs, 30277 bytes, mtime Oct 16). | not checked whether quiet mode is present. Related: build/tools/affected_tests.mjs:837 `canonicalTestRecord` takes outputSha256. No outputSha256 hit in build/tools/engine_release.mjs. | verify_project_hardening, outputSha256, outputLineCount, quiet |
| 36 | Keep S12 search checkpoint until S13 accepts batch | yes (S12 search checkpoint). | partial: P07 keeps its checkpoint (build/tools/p07_allocate.mjs:94-95 `base.checkpoint.json` readCheckpoint). Delete on S12 publish: build/tools/fetch_history_media.mjs:1512-1513 `fs.rmSync(progressFile)` and `fs.rmSync(checkpointFile)` unconditionally after writing candidate_identity.json. history:invalidate referenced in build/tools/reset_episode.mjs and plan/tools/ship_release.sh. | checkpoint, rmSync, history:invalidate, base.checkpoint.json |
| 37 | W221 shipped early (manifest 536.9 MB; adopt failed); migrated on titanic-works | no (migration tool). | build/tools/migrate_gate_evidence.mjs and build/tools/test_gate_evidence.mjs exist. Live migration state on titanic-works not checked (not in this worktree). | migrate_gate_evidence, test_gate_evidence, W221 |
| 38 | W245 Modal probe harness; `--gpu` vs CPU-only Modal function | no. plan/tools/modal_probe.mjs (14.4K) exists in the repo (not only held). | cloud/modal_render/app.py:46 `cpu=2`. cloud/modal_render/app.py:85 builds the command `"hyperframes", "render", ...` and the argument list ends with `"--gpu"`. app.py:101 detects GPU via nvidia-smi. The wrapper (build/tools/render_chapter.mjs) use in this file not checked. W245 diff itself is in .tmp/held, which is absent (see below). | modal_probe, cloud/modal_render/app.py, hyperframes render, --gpu, nvidia-smi |
| 39 | Adopt leaves build/gate_evidence/*.json uncommitted | no. | none found in build/tools/engine_release.mjs or build/tools/channel_sync.mjs (no gate_evidence hits). gate_evidence references exist in build/tools/lib/build_delegation.mjs, lib/gate_evidence.mjs, lib/gate_file_tiers.mjs, lib/gate_integrity.mjs. Commit coupling not traced. | gate_evidence, adopt, engine_release, channel_sync |

## Item 34 detail: held patches (.tmp/held/)

- `.tmp/held/` does NOT exist in this worktree. `ls .tmp/held` returned "No such file or directory". `.tmp/` exists and holds `.lanes_since` and `.lanes_since10` (plus other entries not listed). `find . -maxdepth 4 -type d -name held` returned nothing.
- Per-patch repo evidence (code present on this checkout, not the patch itself):
  - W220 (closed-loop consumers, per-slice stage identity): not checked.
  - W221 (content-addressed gate manifest + migration): build/tools/migrate_gate_evidence.mjs, build/tools/lib/gate_evidence.mjs present.
  - W222 (offline S12 dry run, wired into preship): "stranded"/dry-run search found no P-file hit (see item 31).
  - W227 / W232 (OmniRoute auto-start in autopilot): build/tools/autopilot.mjs:24 imports `prepareOmniRouteRequest` from lib/omniroute_lifecycle.mjs; autopilot.mjs:347 `ensureOmniRouteForVideoRun`. Whether a failed health check holds all passes or only OmniRoute-route passes: not checked.
  - W226 (reuse-identity helper + guard): build/tools/lib/reuse_identity.mjs exists. build/config/rule_registry.json:3989-3997 has a W226-REUSE-IDENTITY-HELPER row naming file build/tools/lib/reuse_identity.mjs and symbol reuseIdentityGuard.
  - W228 (streamed JSON, no 512 MB ceiling; maxCandidatesPerSlot): build/tools/lib/pool_index.mjs:480 `maxCandidatesPerSlot`. build/tools/test_streaming_json.mjs exists. Streaming implementation not checked.
  - W229 (duration budgets), W231 (metadata-only search cache), W230 (per-provider timing targets), W234 (npm audit report): not checked.
  - W233 (per-provider rate limits; s12_provider_timing.json): build/tools/test_s12_provider_timing.mjs exists; build/tools/fetch_history_media.mjs references s12_provider_timing.
- Patch files themselves: not present in this worktree.

## W361 provider qualification follow-up (plan/POST_VIDEO1_BACKLOG.md lines 90-96)

| # | short title | S-era only? (evidence) | P-system equivalent found (file:line or "none found") | key search terms used |
|---|---|---|---|---|
| W361-a | Live probe "contract does not define a safe live probe request" for 12 providers (dpla, freesound, klipy, loc, logo-dev, nasa-3d, noaa-photo, pexels, pixabay, smithsonian, usgs, youtube) | no (provider layer). | build/tools/provider_probe.mjs (31.4K) contains the message text. Per-provider fixes not checked. | "safe live probe", provider_probe.mjs, --live |
| W361-b | NO_COVERAGE nara, internet-archive | no. | not checked for coverage state. Config references: build/config/documentary_sourcing_policy.json:6 historicalProviderPriority ["nara","loc","wikimedia","europeana"]; build/config/domain_strategies.json:300 lists internet-archive. Fixture paths build/tools/fixtures/provider-probes/internet-archive.json (affected_tests.json:3112). | nara, internet-archive, historicalProviderPriority |
| W361-c | TECHNICAL_REJECT europeana, polyhaven | no. | not checked. Fixture build/tools/fixtures/provider-probes/polyhaven.json referenced at build/config/affected_tests.json:3142. | europeana, polyhaven, TECHNICAL_REJECT |
| W361-d | brandfetch key not loaded | no. | not checked. "brandfetch" appears in build/config/provider_capabilities.json, designed_scene_kinds.json, legacy_data_contract.json. Key-load path not checked. | brandfetch |
| W361-e | Re-run `provider_probe.mjs --live` on main; promote PASS routes | no. | build/tools/provider_probe.mjs exists; `--live` flag path not traced. | --live, PASS routes |
| W361-f | Extend hardEligible in test_w360_committed_provider_eligibility.mjs | no. | build/tools/test_w360_committed_provider_eligibility.mjs exists (also test_w360_provider_probe_adapters.mjs, test_w360_provider_qualification.mjs). `hardEligible` has NO hits in build/ or plan/tools/. | hardEligible, test_w360 |

## HyperFrames full-capability wiring (plan/POST_VIDEO1_BACKLOG.md lines 114-118)

Stated: 0.8.67 ships `keyframes`, `beats`, `normalize-audio`, `compare`/`grade-compare`, `media-treatment`, `benchmark`; unused by engine; wire into P10-P12 QA with W462 rubrics.

| # | capability | S-era only? (evidence) | P-system equivalent found (file:line or "none found") | key search terms used |
|---|---|---|---|---|
| HF-1 | `keyframes` (onion-skin motion diagnostics) | no. | none found: no `keyframes` CLI call in build/tools/p10_lock_compile.mjs, p11_render_chapters.mjs, p12_delivery.mjs, p13_finalize.mjs, lib/p_render_adapters.mjs. | keyframes |
| HF-2 | `beats` (music beat map) | no. | none found as a CLI call. "beats" hits in P files are JSON keys (p10_lock_compile.mjs:49-84 `allocation.beats`; lib/p_retained_adapters.mjs:32, 167 `beats.json`). | beats, beats.json |
| HF-3 | `normalize-audio` (LUFS) | no. | none found (repo-wide grep for normalize-audio hit only non-P files, not individually read). | normalize-audio |
| HF-4 | `compare` / `grade-compare` | no. | none found in P10-P12 (grade-compare grep: no P-file hit). | compare, grade-compare |
| HF-5 | `media-treatment` | no. | not checked. | media-treatment |
| HF-6 | `benchmark` (fps/quality/worker tuning) | no. | not checked. | benchmark |
| HF-7 | HyperFrames invocation in P-stages | no. | build/tools/p11_render_chapters.mjs:18 imports lib/hyperframes_binaries.mjs; :22 imports startHyperFramesRenderSession and createNetworkIsolatedHyperFramesCli from lib/hyperframes_render*.mjs; :141 `session.render({... gpu:true ...})`; :212-213 hyperframesCheck and auditPChapterComposition. P10 and P12 contain no hyperframes CLI call (grep hit-free). | hyperframes, startHyperFramesRenderSession, gpu:true, hyperframesCheck |
| HF-8 | W462 motion/editing/sound rubrics | unknown. | none found: `W462` has no hits in build/tools or build/config. | W462 |

## Not checked (budget)
- Item 25 (S12 not waiting on S11) full dependency trace.
- Item 26 parallel audio execution timing.
- Item 30 test pass/fail (not run by rule).
- Item 33 fix status; item 35 quiet-mode presence; item 39 adopt commit path.
- W361-b through W361-e coverage and live probe state; HF-5, HF-6.
- All patch-level content checks for W220, W229, W230, W231, W234.
