- Legacy S14 restored `strip_progress.entries` with unrestricted `Object.assign(candidate, saved)`. A fixture replay confirmed it can overwrite hashed fields such as `query` and `downloadUrl`. The current Video 1 file’s exact changed fields and candidate IDs cannot be recovered from its hash alone; its S12 preimage and old progress file are missing. Clearing the 607 `item is not defined` annotations leaves the hash at `7cc9213f…`, not `9dbe685e…`.
- S14 now uses a clone, allowlisted annotations, hash checks, and an atomic write; S13 and S15 also work on clones. Provider/content failures remain candidate skips; other materialization errors fail as `tool-crash` (the `engine-defect` class). See [S14 changes](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W147/build/tools/fetch_history_media.mjs:1639>) and [versioned recovery](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W147/build/tools/repair_candidate_batch_integrity.mjs:1>).
- The final copy proof refused repair and left all three copied files unchanged. A valid S12 preimage is required to identify and reverse Video 1’s candidate-field differences.
- `npm.cmd run test:affected -- --base HEAD`, focused tests, architecture, rule registry, execution blueprint, undefined scan, and `node --check` passed. Ledger and registry rows are added.

From the live channel root, after placing a validated S12 preimage at the named path:

```powershell
npm.cmd run history:repair-batch-integrity -- --expected-batch-hash 9dbe685e547feb7c15ffd27b0d19f8e7ecb5b194dcf0787ca991680b90111226 --s12-preimage build/runtime/video1_s12_preimage.json
```

Without that preimage, recovery safely refuses without changing `candidates.json`.