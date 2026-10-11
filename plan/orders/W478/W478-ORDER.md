# W478 batch git object reads in release/sync/adopt (release-train test 1020 s; real ships pay the same cost)

Kind: implementation (exact scope; no design decisions)

START FROM: W463 (test-local git read memo in test_engine_release_train.mjs), W474 (validate-once; 53a9465), W477
(harness identity; 6e55450) — all merged on HEAD. The director already replaced the per-file `ls-files --error-unmatch`
loop in build/tools/lib/gate_integrity.mjs (do not touch that file). W474 step 5 ("release_train < 300 s") was never
done; this order does the production half of it.

Measured 2026-10-11 (spawn profiler over one test_engine_release_train run, 1020 s wall):
- 1085 `git show`, 492 `git ls-tree`, 374 `git cat-file`, 512 `git rev-parse`, 232 `git merge-base`, 338 `git status`
  in the test process alone (~250 s); each Windows git spawn costs ~80 ms.
- channel_sync.mjs per run: 28 show + 14 cat-file + 13 ls-tree; adoption per run: 54 show + 22 ls-tree + 18 cat-file.
- Per-object loops: build/tools/channel_sync.mjs:75 (`cat-file blob` per object) and :78 (`cat-file -s` per object);
  build/tools/engine_release.mjs:354 (`cat-file blob` per object in withComparisonTraceRoot);
  build/tools/protected_validation_evidence.mjs:97-100 (`show <commit>:<path>` per runtime-state file).

Do:
1. New build/tools/lib/git_batch.mjs exporting:
   - `readGitObjects(root, specs, {maxBuffer})`: ONE `spawnSync("git", ["cat-file", "--batch"], {input, shell: false,
     windowsHide: true, encoding: null})` for all specs (object ids or `<rev>:<path>`); parse the `<oid> <type> <size>\n
     <bytes>\n` / `<spec> missing\n` stream exactly by byte length; return Map spec -> {oid, type, size, bytes} | {missing: true}.
     Throw on non-zero exit or a malformed stream (fail closed). Never `shell: true`.
   - `readGitObjectSizes(root, specs)`: same with `--batch-check`.
2. Replace the four per-object loops above with one batch call each. Behaviour, errors and byte output must be identical
   (missing object => the same error the old code raised).
3. Register git_batch.mjs in build/tools/lib/gate_integrity.mjs tiers ONLY by adding it to the AUTO list (the director
   will review); if the test architecture requires a different tier, stop and report instead.
4. build/tools/test_git_batch.mjs (new): fixture repo with text, binary (NUL + CRLF bytes), empty and missing objects and a
   `<rev>:<path>` spec; asserts exact bytes/sizes, missing handling, one spawn per call (inject a counting spawn), and
   that a truncated stream throws.

Files: build/tools/lib/git_batch.mjs (new), build/tools/test_git_batch.mjs (new), build/tools/channel_sync.mjs,
build/tools/engine_release.mjs, build/tools/protected_validation_evidence.mjs, build/tools/lib/gate_integrity.mjs (AUTO
registration line only).

Acceptance (lanes get spawnSync git EPERM: if blocked, say so; the director runs these on the host):
- node --check on every changed file
- node build/tools/test_git_batch.mjs
- node build/tools/test_engine_release_comparison_reuse.mjs
- node build/tools/test_channel_sync.mjs (if present) and node build/tools/test_adopt_replay_reuse.mjs
- node build/tools/test_engine_release_train.mjs (director reports wall time; baseline 1020 s)

Report: per file, the loop replaced, and any behaviour you could not keep identical.
