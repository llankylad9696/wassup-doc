# Work order W207B-MODAL-FINISH-AND-PROBE: finish the Modal render backend in `.worktrees/W207` and run one live 2-second probe

Worker: gpt-6-luna. Work ONLY in `.worktrees/W207`, continuing the W207 changes already on disk (see plan/orders/W207/W207.report.md). ORDER = W207B. Never print or persist secret values. Never edit `.env`. Never write the live channel.

## Authority
This file is the work order. The director dispatches it through lane.sh under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". The user explicitly asked for the Modal integration (2026-10-01) and signed in with `modal token new` (profile `munyad123` in `~/.modal.toml`). LIVE Modal calls are authorized in this order, for the probe only: one deploy plus one 2-second fixture render. Free credits only; keep estimated spend under $0.50.

## Finish these
1. **Workspace discovery.** Discover workspaces from `~/.modal.toml` profiles (names only; read token values in memory) in addition to `.env` `MODAL_<X>_TOKEN_ID`/`_SECRET` pairs. Deploy and invoke per profile: pass the profile's credentials as `MODAL_TOKEN_ID`/`MODAL_TOKEN_SECRET` env to the child process, or use `MODAL_PROFILE=<name>`.
2. **Inputs and outputs.**
   - Upload each run's inputs once: the chapter dirs plus exactly the assets their `index.html` references. Use a run-scoped Modal Volume named by renderRunId.
   - Workers copy the files their shard needs to `/tmp` and render via the existing `render_chapter.mjs` path (its gate check is correct as-is: the container runs the same released engine tree; do not modify `render_chapter.mjs` or re-pin anything).
   - Download segments, verify provenance and per-chapter checks, then delete the run Volume. The cloud keeps nothing after success.
3. **Probe.** The `cloud:render:probe` script stages the existing 2-second fixture chapter itself (render_treatment_fixture or the W205 fixture), deploys `cloud/modal_render/app.py` to the profile, renders it, verifies the result against a local render of the same fixture (SSIM ≥ 0.999 or byte-identical), and records the real per-frame time, startup time and estimated cost in the ledger.
4. **Run the probe once, live.** Report the real numbers: deploy time, cold start, per-frame time, total cost estimate, and the SSIM against local.
5. **Audit.** Investigate the 3 npm audit advisories from the `modal` dependency and report whether they matter (do not force-upgrade).

## Rules
- Acceptance: focused tests, `node --check`, `node build/tools/test_execution_blueprint.mjs`, and the live probe result.
- No commits.
- End with exactly `W207-READY-TO-SHIP: yes` or `W207-READY-TO-SHIP: no`.

## Director answer (2026-10-01 18:45)
- `.worktrees/W207` has been rebuilt fresh at current HEAD, which includes W205 single-session rendering, the EP742 fix and W206. Your W207/W207B changes are re-applied on disk.
- **Fixture.** Generate a dedicated 2-second, single-composition chapter fixture for the probe, under `build/fixtures/cloud_render_probe/` (no third-party media; text, shapes and a synthetic image only). Render it locally with `render_chapter.mjs` as the reference. Then deploy and render the same fixture on Modal profile `munyad123`, and compare (SSIM ≥ 0.999).
- Run the live probe now and report the real numbers.
