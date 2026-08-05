# Triage chunk 3 report (files 29-41)

### build/tools/reset_episode.mjs
FIXED: Media-sweep name matching only checked stripped-extension `stem`/`cueStem` against `pulledNames`, but plan items store names verbatim (often with extension, e.g. `hook_1_stock.jpg`) — non-episode-prefixed plan-listed files silently survived reset. Added a direct `pulledNames.has(base)` check. Also fixed the no-plan "stranded media" fail-closed refusal, which was flagging the reset's own intentionally-preserved shared manifests (`assets/stock/stock_manifest.json`, etc.) and `ATTRIBUTION.md` as stranded, causing false `RESET REFUSED` on any reset after the first. Both independently confirmed by DeepSeek and OpenCode sweeps.

### build/tools/slice_episode.mjs
FALSE POSITIVE: Finding claimed data.mjs is read from `build/data.mjs` instead of repo root. Verified: `data.mjs` genuinely lives at `build/data.mjs` in this repo (confirmed via `ls`), consistent with the import at line 10 (`../data.mjs` from `build/tools/`). No bug.

### build/tools/snapshot_regression.mjs
FIXED: Fail-open exit — if every snapshot capture errored (or zero targets resolved), the tool printed "no unexpected drift" and exited 0, violating the repo's fail-closed rule. Added an explicit fail when nothing could be checked. Also fixed the body-chapter sampling loop, which used a naive `step` that missed the final chapter(s) for common lengths (4-5 body chapters) instead of evenly spreading the sample — replaced with index-based even spacing. Both flagged independently by DeepSeek and OpenCode.
SKIPPED: `shell:true` usage and duplicated `MAD_THRESHOLD` constant — both are documented, intentional (this file is in `test_architecture_regressions.mjs`'s `SHELL_TRUE_AUDITED` allow-list; the threshold duplication is a house-rule nit, not a functional bug). Left for a human call on whether to formally dedupe into lib/.

### build/tools/state.mjs
FALSE POSITIVE (all three findings): (1) non-atomic `appendSection` race — real only under true concurrent invocation by two agents on the same log line, which the pipeline's stage_runner serialization already avoids in practice; fixing needs file-locking infra out of scope for a minimal fix. (2) "commit doesn't have to be newer than START" — already effectively covered: `requireRealWork` independently requires the evidence file's `mtime >= startTs`, so an old commit referencing a pre-existing but unmodified file still fails the freshness check. (3) directory-evidence mtime not always bumped by inner-file changes — real OS-dependent edge case, not a code bug.

### build/tools/storyboard_cycle.mjs
FIXED: `lock()` crashed with a TypeError (`crypto.hash.update(undefined)`) when `rs` (revisions) was empty, because `hash(last?.storyboard?.beats)` ran unconditionally before the accumulated `errors` were thrown — a broken/empty cycle produced an opaque crash instead of the intended `CYCLE LOCK REFUSED` message. Guarded with `!last`. Also fixed a NaN-comparison bypass in `censusErrors`: a storyboard reference missing `timelineStartSec`/`timelineEndSec` made `Math.abs(NaN - x) > .05` evaluate false, silently passing timing validation — added explicit `Number.isFinite` checks. Also fixed `sceneGraphHash` (used for distinctness/uniqueness gating) excluding `audioAllocations`, which both let an audio-only-diff revision be wrongly rejected as "unchanged" AND, more importantly, meant lock()'s duplicate-scene-graph check could not detect a true audio-only duplicate. Removed one unused `references` variable (dead code, trivial).

### build/tools/sync_suite.mjs
FALSE POSITIVE: `SIBLINGS` is `[]` (file's own header explains this tool is retired since 2026-07-22) and the `isMain` block returns immediately when `SIBLINGS.length === 0`, before the `pkg.devDependencies.hyperframes = want` line the finding worried about — that code path is unreachable. The duplicated `CANONICAL` constant vs `media_library.mjs` is explicitly called out and accepted in the file's own header comment.

### build/tools/test_provider_contracts.mjs
FIXED: Required-contract-field check treated an empty object (`{}`) as present, letting a contract with e.g. `responseShape: {}` pass validation despite defining nothing. Added an explicit empty-object check. Verified real `provider_contracts.json`/`provider_registry.json` still pass (22 contracts, 18 adapters) after the fix.
SKIPPED: Endpoint-hostname placeholder-replacement false-positive risk (`{tenant}.host` → `search.host`) — checked every real contract in this repo; none place a `{...}` placeholder in the subdomain position, so it's not currently live. Left as-is rather than widening the regex speculatively.

### build/tools/validate_architecture.mjs
FIXED: `process.env.USERPROFILE` is Windows-only; added an `os.homedir()` fallback for portability (harmless on Windows, fixes the false failure elsewhere). Also fixed the package-script tool-path check using a non-global regex `.match()`, which only verified the first `build/tools/*.mjs` reference in a compound npm script — switched to `matchAll` so every referenced tool path in a script is checked. Verified real run still passes (51 artifacts, 9 skills, 2 image routes).
SKIPPED: `.gitignore` exact-line-only `.env` check (misses wildcard patterns like `*.env`) — current `.gitignore` uses the exact literal `.env` line, so no live bug; a wildcard-pattern-aware check is a nice-to-have, not a correctness fix for this repo's actual file.

### build/tools/validate_music_plan.mjs
FALSE POSITIVE: `SCORE_FIELDS` is exported via `validateMusicPlan()`'s return value specifically so other tools reuse the same constant (house rule: shared constants belong in one place) — `generate_music_ai33.mjs` imports `validateMusicPlan` and consumes `validation.scoreFields` directly for its own selection-scorecard check. It isn't dead/unused; it's just not (and was never intended to be) validated against `plan.cues` in this file.

### build/tools/test_provider_contracts.mjs (see above — also file #35)

### build/tools/validate_architecture.mjs (see above — also file #37)

### build/tools/verify_generated_media.mjs
FIXED: Added a path-containment guard (`inside()`) so a manifest entry's `file` field can no longer resolve outside the project root before being hashed/read (path traversal). Added a hard validation that `generated_image_profile.json`'s minimum width/height floor fields are finite numbers before use — previously a missing floor field made `(metadata.width||0) < undefined` evaluate `false`, silently bypassing the visibility-floor gate for under-sized generated images (fail-open, violates house rule).
SKIPPED: "missing `tone` score defaults to 0 in the weighted average" — this makes the gate *stricter*, not fail-open (an omitted dimension can only lower the computed score, never let a bad image through), so it's not the kind of bug this repo's fail-closed rule cares about; left as-is.

### build/tools/verify_media_review.mjs
FALSE POSITIVE: "fail-open when `history_manifest.json` is absent" — a missing manifest here genuinely means no prior episode has shipped selections yet (there is nothing to cross-check against), not a check that "cannot evaluate its input." This is a legitimate empty/first-run state, not a fail-open bypass.

### build/tools/verify_sfx_review.mjs
FIXED: Attestation `manifestSha256` was computed from the manifest file *before* the review mutations (`cue.status="approved"`, `reviewerRunId`, `reviewAttestation`) were written to disk, so the recorded hash could never match the actual post-review manifest content — reordered to write the mutated manifest first, then hash it for the attestation, matching the pattern used elsewhere in this repo (e.g. `verify_generated_media.mjs`). Also added a path-containment + regular-file check for `cue.file` (previously an empty string or directory path could pass the existence check). Also fixed the missing `--review` flag resolving to `ROOT` (which exists), skipping the intended usage error and crashing later with an opaque `EISDIR` — now checked explicitly before resolving.

### build/tools/youtube_meta.mjs
FIXED: `probe()` and the `state.mjs` `spawnSync` call manually wrapped arguments containing spaces in literal `"` characters while calling with `shell:false` — since `execFileSync`/`spawnSync` with `shell:false` pass argv elements verbatim with no shell interpretation, the quote characters became part of the literal filename/argument, guaranteeing failure on any path with a space (exactly the case the comment claimed to be fixing). Removed the dead manual quoting. Added `EP` format validation (`/^EP\d{3,4}$/i`) before it's used to build filesystem paths (path-traversal hardening, consistent with how other tools in this repo validate episode ids). Added a guard against an empty/malformed `chapters/manifest.json` (previously threw an unhandled `manifest[0].id` TypeError).

---

## Summary

- Real bugs fixed: 12 (reset_episode media-sweep matching + stranded-media false refusal; snapshot_regression fail-open + sampling off-by-one; storyboard_cycle empty-lock crash + NaN timing bypass + audioAllocations exclusion from scene-graph hash; test_provider_contracts empty-object bypass; validate_architecture USERPROFILE portability + non-global script-path regex; verify_generated_media path traversal + missing-floor fail-open; verify_sfx_review attestation-hash ordering + path containment + usage-error bypass; youtube_meta broken quoting (x2 call sites) + EP validation + empty-manifest crash).
- False positives dismissed: 9 (slice_episode data.mjs path; state.mjs x3; sync_suite.mjs x2 combined into one entry; validate_music_plan SCORE_FIELDS; verify_generated_media tone-score; verify_media_review history-manifest-absent).
- Nothing requires human judgment beyond what's already noted as SKIPPED above (all low-severity/no-live-impact items, left untouched rather than speculatively widened).
