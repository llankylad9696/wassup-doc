# W768a storage facts

Read-only inspection; no tests, providers, production actions, deletions, or source edits. The only intended write is this report. Channel paths below refer to the read-only `C:/Users/munya/Desktop/TQP hyper/channels/titanic-works` checkout.

## Live-state boundary

`build/runtime/pipeline/EP001/current.json` points at `run-v1-090ef25f989dbb5dcbe94c8b2386a40a13cacf87b8b879fc30d506db89c2fccd`. Its run directory has P00–P04 artifacts. `build/runtime/pipeline/EP001/receipts/` contains P00–P04 only; P05/P06/P07 receipts do not exist. The run's `checks/` folder contains candidate/check snapshots, but these are not current accepted/rejected/selected decisions without a P05 receipt and dependent P06/P07 receipts. This blocks the requested hash-joined disposition classification in Q2. The authoritative pointer and receipt inventory were read directly from the channel.

## 1. Candidate materialization and consumers

- P04 discovers candidates and ledgers; it does not itself copy each original into the run tree (`build/tools/p04_discovery.mjs:74,114`; P05 reads P04 candidate, query-ledger, candidate-ledger, and materialization outputs at `build/tools/p05_checks.mjs:131-144`). P04 provider frontier data is cached by provider/page/source helpers in `build/tools/lib/p_media_adapters.mjs:201-245`.
- P-stage transfer/materialization is `materialize()` in `build/tools/lib/p_production_media_services.mjs:107-194`. It writes under `videos/<episode>/_work/<runId>/`, uses a provider/item/content-derived filename, tries current run copy then episode CAS by content hash then source-recipe CAS then owned file/provider download, probes and hashes the result, and adds non-derivative originals to the episode CAS. `materializePProviderTransfer()` applies contract and size limits (`build/tools/lib/p_provider_transfer.mjs:50-179`). Its default ceiling is 100 MiB and default transfer timeout 120 seconds (`:53-57`); provider-specific callers may supply different limits. Oversized remote video becomes a bounded excerpt and oversized remote image a JPEG rendition under contract policy (`:130-161`, `build/tools/lib/remote_media.mjs:69-80`). These outputs are explicitly derivatives and retain separate hashes.
- No single requested master/preview size applies to every provider. The contract supplies `sourceKind`, limits, and oversized-transfer policy. Normal image transfer stores the source rendition returned by the provider; review preview may be a derivative. IIIF is not a global transfer parameter in this adapter: candidate `directUrl` is passed through provider transfer and image rendition is capped by configured `imageMaxEdge`; IIIF sizing is only available when the provider adapter/URL itself supplies an IIIF image endpoint/size. The order’s sampled candidate files include JPG/PNG/GIF/TIF; no global request size can be inferred from extension.
- P05 materializes/checks candidate pairs and emits `source-materializations` with its checks (`build/tools/p05_checks.mjs:144,571-584`; `build/tools/lib/p_production_media_services.mjs:107-194`). Candidate technical checks can be `preview only; media not transferred` (observed in the current run’s `checks/checks.json`); when materialized, technical probe uses the stored source file.
- Gemini review reads bytes from the resolved review artifact, not a metadata-only URL: `build/tools/llm_review_media.mjs:1446-1456,2173-2180,2451`. For remote long videos, temporal candidate review can use sampled frames or a bounded preview/excerpt; preview construction is `build/tools/lib/p_candidate_evidence.mjs:43-72`. P-stage source/preview hashes stay distinct there.
- P06 consumes P05 checked candidates/materializations and emits candidate/check/materialization artifacts (`build/tools/p06_inventory_gate.mjs:141`); P07 allocation checks files for selected assets (`build/tools/p07_allocate.mjs:40` and selected-manifest checks); P10 reads P06 candidates/checks and fingerprints selected assets (`build/tools/p10_lock_compile.mjs:226-242`); P11 renders compiled graph assets (render entry and asset reads at `build/tools/p11_render_chapters.mjs:101,248`). P06/P07/P10/P11 are downstream selected-materialization consumers; they are not independent consumers of every rejected original.

## 2. Live-run file inventory and disposition gap

Measured on the channel with PowerShell `Get-ChildItem -LiteralPath <runDir> -File`, grouped by extension and `Measure-Object Length -Sum` (direct flat files; subdirectories excluded): **10,309 files, 24,240,191,960 bytes**. This differs from the 04:11 storage-guard snapshot in the order (10,322 files / ~23 GB), so the live tree changed after that snapshot. Extensions:

| Extension | Files | Bytes |
|---|---:|---:|
| `.jpg` | 8,490 | 20,179,406,039 |
| `.tif` | 125 | 2,149,338,304 |
| `.mp4` | 61 | 1,219,826,469 |
| `.png` | 165 | 257,085,204 |
| `.jpeg` | 315 | 176,970,263 |
| `.bin` | 134 | 122,021,677 |
| `.gif` | 975 | 106,060,656 |
| `.mov` | 1 | 20,233,351 |
| `.webp` | 14 | 9,248,190 |
| `.json` | 29 | 1,807 |

Top 20 direct files by size (PowerShell `Get-ChildItem ... -File | Sort-Object Length -Descending | Select-Object -First 20 Name,Length`):

| File | Bytes | Candidate disposition |
|---|---:|---|
| `5bfe3f52c6bcf63e28e661da67518bd5a4cd98a7.mp4` | 102,045,807 | Not classifiable from current receipts |
| `b93347d1d1c292f5ba124d674d9e2a22670d9e21.mp4` | 102,045,807 | Not classifiable from current receipts |
| `da909c6484d4c76f6418fc6a57261f1cea8fa6c1.mp4` | 101,399,885 | Not classifiable from current receipts |
| `5afc1b76e47152b5f9811301c3ab892579c135b1.mp4` | 101,399,885 | Not classifiable from current receipts |
| `ab25dd98d08f5980747781bde7abfe8364d3246d.mp4` | 87,048,914 | Not classifiable from current receipts |
| `85813d3f4be0db0199e3772c3f3ef212085993cd.mp4` | 87,048,914 | Not classifiable from current receipts |
| `03b5ac2fb06f46c41e3abf2619caecde2e5b5f07.tif` | 75,287,156 | Not classifiable from current receipts |
| `a8712e84eb6d88df8db53fe0f08a737025fbc859.tif` | 75,287,156 | Not classifiable from current receipts |
| `4be872cccd34e3667247397e975f992b5195a267.tif` | 75,287,156 | Not classifiable from current receipts |
| `621a303da99b6e7cf3e637c014cd74c4a4ec1e0f.jpg` | 65,014,431 | Not classifiable from current receipts |
| `772092c2ce53a1eb7e63cbc672571558d9ea1d9a.jpg` | 65,014,431 | Not classifiable from current receipts |
| `4edb43dd96c4c988b1665ac5e47a66615ba70958.jpg` | 65,014,431 | Not classifiable from current receipts |
| `a9a5e7eb73fc15c8349e36fe290eb1644e89cf6d.jpg` | 65,014,431 | Not classifiable from current receipts |
| `cea8c1c9c78521143ce021bd09659b1220534b4b.tif` | 58,346,730 | Not classifiable from current receipts |
| `a0cdb8e3a6653c133b73d103faf0559b89d89fef.tif` | 58,346,730 | Not classifiable from current receipts |
| `0001910f188c3d408149702fda2e529c90d2874b.tif` | 58,346,730 | Not classifiable from current receipts |
| `c11770e567a65c92bc70f5be31aa65c363a9a3cc.tif` | 58,346,730 | Not classifiable from current receipts |
| `cc177fdc1157acd759ef642a76bedf825ffed68e.tif` | 58,346,730 | Not classifiable from current receipts |
| `e683c6921fb238a3989010a75f562356cc6c828c.mp4` | 51,699,458 | Not classifiable from current receipts |
| `995ea539ae3c5c2524a4a6ba7ad7028124a74362.mp4` | 51,699,458 | Not classifiable from current receipts |

The current run has P04 candidate and ledger artifacts and local `checks/` JSON snapshots, but the channel-level P05 receipt and P06/P07 artifacts are absent. Therefore the requested counts/bytes for P05/P06 rejected, accepted, and P07 selected classes, and per-file status joins by content hash, are **not evidenced by the live current frontier**. Reusing an old check snapshot as current status would misstate it. No status has been inferred.

## 3. Purge paths and why data remains

- P13 `purgeP13RunMedia()` removes an explicit, receipt-bound list of current-run transient files and resumes safely from its durable purge receipt (`build/tools/lib/episode_media_retention.mjs:360-398`; called from `build/tools/p13_finalize.mjs:58`). P-stage collection includes the current run directory, current stage run, chapter media, and all media extensions under `videos/<EP>/_work/cas` (`build/tools/lib/p_delivery_adapters.mjs:455-480`). It runs at P13 after delivery verification, not mid-episode.
- `purgeSupersededRunMedia()` is the mid-episode path: stale-state sweeps call it at `build/tools/lib/stale_state.mjs:657+`; it is eligible only with valid current pointer and current P05 receipt (`build/tools/lib/episode_media_retention.mjs:400-418`). It preserves older-run files still named in episode records unless identical bytes exist in the current run; it removes superseded run files, not CAS objects.
- `purgeTerminalEpisodeMedia()` is called by the stale-state sweeper for completed/closed or seven-day-abandoned failed jobs (`build/tools/lib/episode_media_retention.mjs:212-245`; call at `build/tools/lib/stale_state.mjs:657`). It invokes episode-wide purge only when the user-clear authorization gate passes. The underlying `purgeEpisodeMedia()` removes unreferenced episode media while preserving final video, JSON/text evidence, declared owned roots, and small assets (`:151-209`). This is terminal/authorized clear, not routine mid-episode cleanup.
- S30 `purgeTransientEpisodeMedia()` is another historical final-close path requiring persisted delivery completion and exact final-media/watch-through evidence (`build/tools/lib/episode_media_retention.mjs:304-359`). It deletes the exact receipt-bound transient artifacts after completion.
- There is no separate CAS garbage collector in the engine code found by `rg -n "cas/|_work.*cas|casRoot|collect.*cas" build/tools -g '*.mjs' -g '!test*'`. CAS stores source objects by SHA-256 plus `sources/<recipe-key>.json`, previews, moment frames and remote-moment indexes (`build/tools/lib/episode_media_cas.mjs:8-70`; `build/tools/lib/p05_moment_index.mjs:3,38`; `build/tools/lib/remote_media.mjs:53-64`). Their IDs are content hashes, recipe/source keys, or remote-moment query hashes, not `run-v1-*` IDs. The 7.6 GB CAS remains because the current run has not reached P13, the superseded-run sweep does not collect CAS, and source records/caches are episode-scoped. Exact per-object live reference counts were not reconstructed in this read-only pass.
- The nine older `run-v1-*` folders are not covered by current P13's run-only target. The mid-episode cleanup can reclaim them only after current P05 has a committed receipt; this live channel has no P05 receipt, so the sweep gate is not satisfied. Some older-run files can also be retained while referenced by JSON/JSONL records unless a current identical copy serves them (`episode_media_retention.mjs:410-440`).

## 4. Run identity and reuse

`computeRunId()` hashes the canonicalized `runConfigIdentity(input)` and prefixes `run-v1-` (`build/tools/lib/stage_input_fingerprint.mjs:406-415`). Thus changes in any included RunConfig identity field (including frozen episode inputs, adopted engine identity, policy/provider contract/config identities) produce a new run ID; it is not simply a timestamp. The live pointer separately binds the run-config path and bytes hash (P00 publication at `build/tools/lib/p_stage_runtime.mjs:605`).

On a new run, media materialization checks current run path, then content-addressed CAS and source-recipe CAS before refetching (`build/tools/lib/p_production_media_services.mjs:132-153`). So a new run reuses bytes already present in CAS if the content hash or source recipe identity matches. It does not search arbitrary older `run-v1-*` folders for media; superseded-run cleanup only treats an identical file in the current run as a duplicate-serving copy (`episode_media_retention.mjs:431-438`).

## 5. Release evidence readers and size

Repository reader inventory was gathered with `rg -l "build/releases/|releases/tracesets|releaseFile|releaseEvidence" build/tools plan/tools -g '*.mjs' -g '*.sh'`. Runtime readers/consumers found:

| Reader | Files/lines | Need |
|---|---|---|
| Release construction and replay | `build/tools/engine_release.mjs:32-75,148,504,872-925,951,1180` | Reads trace-set blobs referenced by the release test plan; creates immutable release and trace-set files. |
| Protected evidence validation/adoption | `build/tools/protected_validation_evidence.mjs:34-48,80-105,429-441,494-501,534-597` | Reads a specifically pinned release and every referenced traceset; annotated release verification follows the evidence’s tag and digest identity. |
| Channel sync/adoption | `build/tools/channel_sync.mjs:57,159+` | Copies the exact engine-tree plus qualification-projection release record and referenced tracesets needed by that adoption, not a generic latest file. |
| Fast-path release | `build/tools/lib/ship_fast_path.mjs:43+` | Resolves exact dual-digest evidence for the requested engine tree/projection. |
| Production-mode/evidence validation | `build/tools/production_mode.mjs` (release-evidence resolution); `build/tools/lib/provider_qualification_release.mjs` | Validates provider qualification against its recorded release identity; specific identity/pin, not directory latest. |
| Deferred validation/operator snapshots/preflight | `build/tools/lib/engine_deferred_validation.mjs`, `build/tools/lib/operator_ui_snapshot.mjs`, `build/tools/run_preflight.mjs:74+`, `build/tools/lib/automatic_repair.mjs` | Resolve or validate the release paths explicitly carried by qualification, adoption, or preflight records. |
| Release tooling | `plan/tools/release_traceset_paths.mjs:2-25`, `plan/tools/ship_release.sh:335-359` | Enumerates tracesets referenced by one named evidence record/tag for shipment, not all records as “latest”. |

Exact record need is identity-bound (release tree hash and, in current dual-digest records, qualification projection digest) plus that record’s tracesets. Annotated tags pin the exact release evidence; adoption/channel records pin the exact selected release. No reader found that requires every old release JSON merely because it is in the folder. Older records may still be needed by extant annotated tags, channel pins, or qualification records; those references must be resolved before any retention change.

Measured checkout storage with PowerShell `Get-ChildItem build/releases -File | Measure-Object Length -Sum` and the same for `tracesets`: 272 release JSONs = **1,714,171,889 bytes**, 2,937 tracesets = **85,179,038 bytes**, total **1,799,350,927 bytes**. The top-level `CONTINUE_HERE.md` sample release file is 141,345 bytes (its bytes are mostly `releaseSteps` 40,965, `suites` 39,543 and `protectedFiles` 34,572). It is not representative of the largest evidence JSONs. `build/releases/*.json` exact per-key breakdown for the largest evidence file was not available from the existing HEAD-named sample; the suite and traces are the dominant fields, with trace bodies separately content-addressed in tracesets in current release format.

## 6. `.tmp/rehearsal` references and dates

The assigned worktree has no `.tmp/` directory. The referenced `.tmp/rehearsal` clones are under the engine-root path outside this checkout, so their directory names, sizes, and last-write dates were not inspected under this worktree-only order. Within this checkout, `rg` finds historical mentions (for example `plan/HANDOFF_CODEX_20261004.md:21-49,363-385` and old orders W364/W368/W375/W417), and the live order itself records five scratch clones dated 10-05 through 10-22. Those historical mentions are not evidence that a current active order, DECISIONS row, test, or tool references any of the five directories. No currently active order-specific path to a clone was found in the available checkout; exact live-root grep and last-modified dates remain unverified because they are outside scope.

## 7. Fresh worktree disk use

Measured this assigned checkout with a recursive PowerShell file-size inventory (reparse/link directory targets are not included):

| Top-level directory | Bytes |
|---|---:|
| `build/` | 1,866,762,173 |
| `node_modules/` | 1,408,518,363 |
| `plan/` | 101,062,637 |
| `assets/` | 26,819,077 |
| `archive/` | 5,062,318 |
| `research/` | 1,694,355 |
| all remaining top-level dirs | <1 MB each |

Within `build/`, releases are 1,799,350,927 bytes, leaving roughly **67.4 MB** for schemas, configs, stage/runtime code, state projections, and other build assets. `node_modules/` adds about **1.41 GB** in this checkout, and `plan/` about **101 MB**. Thus this checkout’s measured file bytes exceed 1.87 GB because the release set alone is about 1.8 GB; including `node_modules` brings these two largest trees to about 3.27 GB. Depending on what the 1.87 GB storage-guard figure counted (checkout vs Git working files vs shared/reparse-linked dependencies), it is not the full current on-disk file-byte total measured here.

## Completion and workspace state

- Report written: `plan/orders/W768a/report.md`.
- No source files changed; `git status --short` was clean before the report write. Final status should show only this untracked/changed report.
- Tests: not run (facts-only order).
- Evidence hash: not computed; report is plain markdown, and no requested hash procedure was specified.
- Blockers: Q2 status classification and exact `.tmp/rehearsal` clone timestamps/references cannot be established from the current P04-only channel frontier and worktree-only scope, respectively.
- Next permitted action: return this factual report to the director for disposition; no cleanup or engine change was authorized.
