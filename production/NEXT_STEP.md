# Next step

Current Build-1 work order: **B1-004 — real production proof**.

## Verified boundary

Repository-side qualification is green through the exact-head hardening evidence recorded in `BUILD1_STATE.json`. That evidence is not real production proof.

The first real-production boundary is **S02**:

- the explicit EP002 resume/refresh attempt failed closed because no production mode is declared;
- this Codespace checkout contains no real episode job, `FINAL_STATUS.json`, or production cursor to resume;
- no production mode, protected approval, episode identity, or completion may be inferred or manufactured.

After S02 is legitimately cleared, EP002 still requires a qualified independent image-semantic reviewer at S15. Release qualification then requires three complete real episodes across two contexts and real S30 evidence, with zero manual state/source edits, unbounded retries, or false completion.

## Required sequence

1. Preserve the real episode workspace and state wherever they currently live. Do not replace them with repository fixtures.
2. A user must deliberately select and approve one supported production mode for EP002:
   `node build/tools/production_mode.mjs <claude-only|codex-only|claude+codex> --episode EP002`
3. From the workspace that actually contains the canonical EP002 job/cursor, run `npm run resume -- --episode EP002` and follow the resolver's exact stop instruction.
4. Continue only through the persistent supervisor. At S15, use a qualified independent semantic-review route; do not substitute deterministic or same-model review.
5. Preserve exact-SHA evidence through real S30 and the three-episode/two-context readiness threshold.

Do not manually edit `job.json`, `episode_cursor.json`, `stage_journal.json`, production-mode evidence, or provider preflight stamps. Do not reuse the historical S12 repair instructions: they describe an older canary boundary and are no longer the current recovery packet.

Owner: user for production-mode selection/approval and access to the real EP002 workspace; canonical supervisor afterward.
