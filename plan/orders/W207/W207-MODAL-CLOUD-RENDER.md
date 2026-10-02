# Work order W207-MODAL-CLOUD-RENDER: cloud render scheduler on Modal (free-tier credits), the same HyperFrames renderer, fail-closed provenance

Worker: gpt-6-luna. Work ONLY in `.worktrees/W207` (fresh at current HEAD). ORDER = W207. Network is allowed only for npm/pip installs and Modal docs. NO live Modal calls in this order (credentials are not yet present). Never print or persist secret values. Never write the live channel.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W206, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required; the packet runtime sidecar only tracks HEAD identity. The report format is plain markdown, as for every W-order.

## User decision (2026-10-01)
The user asked to integrate Modal for the render bottleneck. They hold several free-tier workspaces and gave an architecture: a Node scheduler, a small Python Modal wrapper, the same renderer image in every workspace, shards, provenance verification and a workspace ledger.

## Director design (implement this)
1. **Python wrapper.** Add `cloud/modal_render/app.py`: a small Python Modal app named `wassup-render-worker`. It holds one Function, `render_shard(manifest)`. Its image contains Node 22+, Chromium deps, fonts, FFmpeg and the pinned HyperFrames. Inside the container it runs the existing `build/tools/render_chapter.mjs` path for a chapter shard, keeping the W205 single-session behaviour and `--gpu` where supported. If the container has no GPU, record `gpu: unavailable` in provenance and document it. Never drop the flag locally. CPU and memory are configurable (benchmark 1/2 cores, 2/4 GiB). Idle containers: 0.
2. **Node scheduler.** Add `build/tools/cloud_render_scheduler.mjs` plus `lib/render_providers/` with a `RenderProvider` abstraction: `local` (current) and `modal:<workspace>`.
   - Workspaces are discovered from `.env` keys `MODAL_<X>_TOKEN_ID` / `MODAL_<X>_TOKEN_SECRET`, using ModalClient with explicit tokenId/tokenSecret (npm package `modal`).
   - W205 and render_chapter callers ask the scheduler to "render these shards"; they never see credentials.
3. **Sharding.** Shard by chapter first; each chapter is already independent and fingerprinted. Frame-range sharding goes behind a flag, enabled only if a test proves HyperFrames renders an exact frame range byte- or SSIM-identically to the full render.
4. **Provenance and fail-closed assembly.** Every shard result carries: videoId, renderRunId, shardId, frame range, frameCount, workspaceId, rendererGitSha, renderContractSha, assetManifestSha, segmentSha256, renderMs. Assembly verifies there are no missing, duplicate or overlapping ranges and that all shards share the same renderer, contract and asset hashes, then runs the existing per-chapter verification before concat.
5. **Retry.** On failure, retry the shard on another container, then on another workspace. After that, fall back to local. Never retry blindly: classify the error first.
6. **Free credits only.**
   - Keep a workspace ledger (`build/runtime/render_workspace_ledger.json`): estimated spend per workspace per billing cycle.
   - Use Modal billing reports when available; otherwise estimate from CPU-s and GiB-s at the published Starter Function rates ($0.0000131 per core-s, $0.00000222 per GiB-s).
   - Hard ceiling per workspace per cycle: default $25, configurable, never above $30. A job whose estimated cost would cross the ceiling is not sent there.
   - Scheduler policy: weighted least-used.
   - Modes: NORMAL (1 workspace, 32-48 containers), FAST (1 workspace, up to 100), TURBO (several workspaces).
7. **Inputs.** Upload each render run's inputs to a Modal Volume (or a mounted bucket) once. Workers copy the files their shard needs to local `/tmp` before rendering. Delete run inputs and outputs from the cloud after successful download (no-local/no-remote media library rule).
8. **Config.** `build/config/render_backends.json`: backend enabled flag (default local until a live probe passes), mode, ceilings, CPU/memory.
9. **Tests.** Mocked ModalClient and wrapper: scheduler distribution, ledger ceiling refusal, retry/failover, provenance verification refusals (gap, overlap, hash mismatch), credentials never logged. Add a `cloud:render:probe` package script that, once keys exist, deploys the app and renders a 2-second fixture chapter (the director runs it live later).

## Rules
- Focused tests plus `node --check`.
- No commits.
- `.env` is never edited by you.
- Report the setup steps the director must run (`pip install modal`, `modal deploy` per workspace using the token env vars).
- End with exactly `W207-READY-TO-SHIP: yes` or `W207-READY-TO-SHIP: no`.
