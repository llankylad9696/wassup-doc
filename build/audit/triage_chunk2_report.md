# Triage chunk 2 report (40 files)

Same method as `triage_chunk1_report.md` / `triage_chunk3_report.md`: every DeepSeek and OpenCode
finding for each file was re-verified against the **current** source before any edit. Findings that
described already-fixed code, intentional design, or no live defect are recorded as FALSE POSITIVE
with the reason. Every touched file passes `node --check`.

Run in four parallel groups (files 1-10, 11-20, 21-30, 31-41).

**Totals: 44 fixed / 82 false-positive / 30 skipped.**

---

## Group 1 (files 1-10) — 12 fixed / 20 FP / 8 skipped

### build/tools/final_acceptance.mjs
FIXED (highest-severity find of the whole sweep): the cleanup-plan validation only rejected an item
whose path exactly equalled the final MP4; it did not reject an item naming a **directory that
contains** the final (e.g. `videos/EP001`). Such a plan passed validation and the subsequent
no-archive reset would have permanently deleted the accepted final — the one irreversible operation
in the pipeline, with the only artifact it is required to preserve. Added containment checking.
FIXED: on a real (`terminalReset`) reset the stage tracker was never completed — `reset_episode.mjs`
has no code path that touches the stage journal — so the `final-acceptance-reset` stage was left
open forever after every successful reset. `final_acceptance.mjs` now completes the tracker itself.

### build/tools/audit_semantic_frames.mjs
FIXED: no duplicate-beat-id check — two beats sharing an id silently overwrote each other's
extracted frame, dropping the first beat's coverage while still reporting 100% coverage. A QA gate
misreporting its own completeness. Now fails closed on a duplicate id.
FIXED: beat ids from `final.json` were interpolated unsanitized into the frame output path; added a
containment check.
FALSE POSITIVE (x3, already fixed): `>10000`-means-ms timestamp heuristic (replaced with
format-based unit resolution), wrong-chapter fallback when a midpoint precedes chapter 1, and the
producer/reviewer independence bypass on a falsy `producerRunId`.

### build/tools/audit_visual.mjs
FIXED: crop-rect clamping clamped `left`/`top` but not `width`/`height`, so a card near the right or
bottom edge produced a crop extending past the 1920x1080 frame and threw inside `sharp.extract()` —
turning a valid card into a spurious "could not sample" failure.
FIXED: `data-card-id` interpolated unsanitized into the QA-frame temp path; added containment check.
FALSE POSITIVE: "unmapped card types only fail when ALL are unmapped" — already fixed; any unmapped
type present now fails.
SKIPPED: broll-caption contrast pushed to `fails` despite an in-code comment saying it should warn —
left strict per "never weaken a gate"; human call. Card-host fixed-attribute-order regex, and the
declared-but-unused `warns` array — real fragility / cosmetic, no live impact.

### build/tools/audit_all.mjs
FIXED: the near-dupe gate's `thumb()` set `input = tmp` only *after* ffmpeg extraction succeeded, so
an extraction that threw mid-write skipped the `finally` cleanup and leaked `.neardupe.png` files.
FALSE POSITIVE (x5): a dynamic `await import('node:crypto')` that does not exist in the file;
`hasSubstance`/`GENERIC_FILLER` dead code (neither identifier exists here); Windows-hardcoded
`FFPROBE_PATH` (Windows-only repo, and env-overridable); the RENDER-PLAN `e.rect` partial-rect check
(already handled); and `shell:true` (this file is one of three on
`test_architecture_regressions.mjs`'s audited `SHELL_TRUE_AUDITED` allow-list).
SKIPPED: `--strict` affects only a console message, never the exit code — cosmetic. Near-dupe
compares all asset refs rather than only scheduled full-frame ones — narrowing it risks weakening a
HARDCODED gate; human call.

### build/tools/episode_metrics.mjs
FIXED: when `media_plan.json` was missing/unreadable, `beatIds` was `null` and the episode-scoping
filter was skipped entirely, silently re-introducing the cross-episode contamination the scoping fix
exists to prevent. Now returns an explicit zero/`unscoped` result rather than a misleadingly precise
unfiltered total.
FALSE POSITIVE (x4, already fixed): run-dedup by `runId`, `TIER_BY_PROVIDER` loaded from the
registry, `sourcingBreakdown` scoped by `beatIds`, even-length median averaging.

### build/tools/audit_prose.mjs
FIXED: SVG path resolution stripped only a leading `../` run; an embedded `..` later in the path
still resolved outside ROOT after `path.join` normalisation. Added an explicit containment check.
FALSE POSITIVE: `collectFrom` storing the un-stripped string — already fixed.
SKIPPED: `chaptersDir` being a file crashes (a crash is not a silent pass, so no fail-closed
violation); brace-scanner not understanding regex literals — no live trigger.

### build/tools/audit_css_risk.mjs
FIXED: `height:auto` / `max-height:none` (CSS no-ops) were treated as real caps, suppressing the
bottom-anchor risk flag on elements that are not actually capped — same bug class as the
already-fixed `bottom:auto` case.
FALSE POSITIVE (x3): the `./lib/gate_integrity.mjs` import path (verified correct); `bottom:auto`
truthiness and the flex `0 0` regex (both already fixed 2026-08-05); overflow check flagging
`scroll`/`auto` (current code only matches absent-or-`visible`).
SKIPPED: single-quoted style attributes, `>` inside quoted values, script/style block text — all
documented limitations of an intentional "inline-style static analysis, not a cascade resolver"
gate; this pipeline's generator always emits well-formed double-quoted attributes.

### build/tools/cutout.mjs
FIXED: with `--keep-name` and no `--outdir` on a `.png` source, `out` resolved to the input path
itself, so `hyperframes remove-background` read and overwrote the same file in one step, risking the
source on a partial run. Now writes to a temp path and renames atomically on success only.
FALSE POSITIVE (x3): `--outdir` with no value and the empty-`files[]` crash (both already fixed);
the BFS enclosed-region claim — if the border genuinely has zero transparent pixels, an interior
transparent blob *is* topologically enclosed, so flagging it is mathematically correct.

### build/tools/chroma_key.mjs
FIXED: removed a dead `await img.metadata()` whose result was never used.
FALSE POSITIVE (x3, already fixed): atomic-replace ordering, despill `capR`/`capB` overflow, and
edge-alpha negative wraparound — all carry in-file 2026-08-05 fix comments.

### build/tools/author_stock_shortlist.mjs
FALSE POSITIVE: "triage rejection not enforced as a filter" — the file header documents this as
intentional: "Triage only narrows; it never overrides relevanceWarning-based exclusion."

---

## Group 2 (files 11-20) — 12 fixed / 22 FP / 9 skipped

### build/tools/lib/gate_integrity.mjs
FIXED: `autoRepin()` did a plain read-modify-write of `build/gate_manifest.json`. Two concurrent
gated tools detecting the same AUTO-tier drift could each write from a stale in-memory copy, the
second silently discarding the first's `autoApprovals` ledger entry — audit-trail loss in the exact
mechanism the trust model depends on, and the pipeline genuinely runs gated tools in parallel. Added
an mkdir-based exclusive lock with a fresh in-lock re-read, the same pattern already proven in
`lib/llm_client.mjs`'s spend ledger.
FIXED (byproduct): the merge now guards `fresh.files = fresh.files || {}`, closing OpenCode's
"crash on `man.files[rel]` when `files` is missing".
FALSE POSITIVE (x3): "writes manifest before `logInvocation`" (code does the opposite, with a
comment explaining why); `process.cwd()` root resolution (uniform repo convention — every gated tool
runs via the stage-runner wrapper from repo root); "non-atomic manifest write"
(`writeManifestAtomic()` already does temp+rename).
SKIPPED — **needs a user decision**: `gate_manifest.json` is unsigned and directly editable, so an
agent able to edit a gate file can also rewrite its hash and bypass reapproval. Flagged by both
models across three sweep runs. The file's own header documents git + human reapproval as the trust
mechanism rather than signing; adding signing is a security-architecture decision, not a code fix.
SKIPPED: `git update-index --assume-unchanged` can defeat `assertCommittedFiles` — outside this
mechanism's threat model (same access level as editing the manifest directly).

### build/tools/lib/census_integrity.mjs
FIXED: `census.plan` / `providerPreflight` / `registry` / `contracts` / `manifestBindings[].file`
were `path.resolve`d with no containment check — an absolute or `../` path escaped the project root
and was hashed and validated as though it were the real bound file, defeating this file's entire
verification purpose. Now routed through `assertInside()`.
FIXED: `sha(file)` threw `EISDIR`/`EACCES` on a directory or unreadable path instead of returning an
error, breaking `verifyCensusFresh`'s contract of always returning an error array. Now returns
`null`, already treated as a hash mismatch by every caller.

### build/tools/lib/face_check.mjs
FIXED: `anyHasFace()` treated a per-file detector failure (`row.error` set, with
`detect_faces.py`'s own `hasFace: false` fallback) identically to a genuine "no face" result — an
unreadable image silently passed as face-free. Now throws.
FIXED: the same fail-closed gap in `anyPresenterStyleFace()`, where an unreadable image's hardcoded
`maxFaceAreaFraction: 0.0` silently passed the presenter-face check.

### build/tools/guard_snap.mjs
FIXED: the announce-matching regex escaped only the first literal `.` (`String.replace` with a
string argument replaces one occurrence) and left every other metacharacter live, plus a trailing
`\b` that fails on announces ending in punctuation — genuine false-mismatch and false-match risk,
flagged independently by both sweeps. Added `escapeRegExp()` and relaxed the boundary to `(?:\b|$)`.
FIXED: after `snap_timestamps.mjs` auto-runs, the code re-validated `reportValid()` but never
re-checked `hasEstTags` against the freshly re-read `data.mjs`; a snap leaving `[EST]` tags behind
while still producing a self-consistent report passed silently. Now hard-fails on any remaining tag.
SKIPPED: `reportValid()` never detects a `data.mjs` item absent from the report (an item inserted
after snapping) — real gap, needs item-parsing logic this file doesn't have; human design call.
FALSE POSITIVE / SKIPPED: `EPISODE_ID` path traversal (trusted internal env var set by
stage_runner); unguarded final `readFileSync`; two-instance race — narrow concurrent-invocation
windows this single-process gate does not defend against by design.

### build/tools/lib/http.mjs
FIXED: in `download()`'s cleanup path, `stream.end(resolve)` ignored write-stream errors; if the
stream was already destroyed (e.g. after a mid-download `ENOSPC`), `end()` throwing there could mask
the real error propagating from the try block. Now wrapped so the original error always wins.
FALSE POSITIVE (x3): missing `'error'` listener (already present, with `streamError` checked twice);
"timeout aborts the body stream" (the `AbortController` timer is cleared in a `finally` as soon as
headers return, and never reaches the manual body-read loop); "body never cancelled on early exit"
(`reader.cancel()` in the `finally` does exactly this).
SKIPPED: unreachable `if (lastError) throw lastError`; `safeUrl` not redacting URL userinfo; the
case-sensitive `User-Agent` header merge — verified via grep that no call site can trigger either.

### build/tools/lib/provider_essentiality.mjs
FIXED: `loadDegradedProviderIds()`'s contract promises "missing/old-format/stale stamp → empty set",
but a stamp with no `expiresAt` at all fell through the `stamp.expiresAt && ...` check and was
treated as *not* stale, silently suppressing providers indefinitely from a malformed stamp. Now
fails closed to an empty set.
FALSE POSITIVE (x3): `reasons`/`safeBecause` dead code (both `continue` sites populate it);
`undefined` entering the id Set (`.map(d => d?.id).filter(Boolean)` already strips it); "both
required providers marked non-essential" — explicitly acknowledged and accepted in the function's
own header as the intended conservative heuristic.

### build/tools/lib/plan_binding.mjs
FALSE POSITIVE (x3): top-level `timelineStartSec`/`EndSec` not stripped from `planContentHash` (no
such plan-level fields exist; per-item ones are already deleted in `normalizeItem()`);
`supersessionCovers` throwing on a directory path (already guarded by `statSync().isFile()` plus a
fail-closed try/catch); `hop.fromSnapshot` path traversal (already guarded by the `rootWithSep`
prefix check — flagged three separate times across both sweeps against stale code).
SKIPPED: `TIMING_PREFIX` anchored to string start; plan file read without a single consistent
snapshot — both low-probability, pipeline-authored input.

### build/tools/generate_image_pollinations.mjs
FIXED: `value()` returned `undefined` for a flag present with no following value, so `--packet` with
no value threw a raw `TypeError` from `path.resolve(ROOT, undefined)` instead of the usage message.
FALSE POSITIVE (x2): unvalidated packet fields (internally produced artifacts, same trust model as
`generate_image_ai33.mjs`); unvalidated download result (`lib/http.mjs`'s `download()` is called
with `expectedKind: "image"` and already throws via `kindAllowed()`).

### build/tools/lib/sourcing_policy.mjs
FALSE POSITIVE: the 3-letter-subject validation bypass — already fixed via the length-1-term
fallback, with an inline comment describing this exact scenario.
SKIPPED — **needs a user decision**: `intentTerms` is built from `mustShow` + `visualIntent` +
`intendedUse` combined, so a query can satisfy literal-subject validation by matching
`visualIntent` words without ever naming the required product. Tightening it changes validation
behaviour in a HARDCODED-tier gate with production consequences.

### build/tools/lib/llm_limits.mjs
FALSE POSITIVE: the only finding (a `runWithConcurrency` cursor race) is self-retracted in its own
reasoning — "`cursor++` is synchronous before await... This is fine."

---

## Group 3 (files 21-30) — 9 fixed / 21 FP / 4 skipped

### build/tools/lib/transcript_cue.mjs
FIXED: `findCue` returned a bogus zero-length match (`{idx: fromIdx, endIdx: fromIdx - 1}`) whenever
`cueTokens` was empty (which `tokenize("")` produces for an empty/whitespace-only cue), silently
resolving to the **wrong timestamp** instead of failing closed — directly against this module's
documented "never a best-effort guess" contract, in the component that is the pipeline's timing
ground truth. Added an explicit empty-token guard.
FALSE POSITIVE (x3): `loadWords` throwing on a segment without word timestamps (documented
fail-closed design); `buildWarp([])` null-deref (it hard-throws at the top before any indexing);
"unit inconsistency, segments branch not divided by 1000" — `segments` (AssemblyAI, seconds) and
`transcription` (whisper.cpp, ms) are two distinct formats, not one handled inconsistently.

### build/tools/run_episode.mjs
FIXED: in `writeSummary`, the final-media freshness/hash check — which can flip `stoppedEarly` to
true when every step passed but the final MP4 evidence is missing or stale — ran *after* the
`STOPPED EARLY` banner and `## Failure classification` sections had already been written from the
original value. A run where all steps passed but final-media verification failed therefore produced
a summary with no stop marker and no failure classification: it read as a clean success. Restructured
to resolve the final-media outcome first, and attributed the failure as `producer=FINAL_MEDIA`
instead of `"unknown"`. Compounds the §5 diagnosability defect in `SYSTEM_AUDIT_2026-08.md`.
FIXED: `writeHandoffGrant`'s temp file was keyed only by `${HANDOFF_GRANT}.${process.pid}.tmp`.
Because this script is one long-lived process reusing the same pid for every `runStep()`, a crash
between write and rename left a temp file that the very next step in the same run collided with via
`{flag:"wx"}`, aborting the whole assembly. Added a random suffix.
FALSE POSITIVE (x4): `tailBuf` still capping the step log (the log and digest both use the uncapped
`fullBuf`; `tailBuf` is only the short on-screen excerpt); `npm.cmd` spawned with `shell:false`
(already fixed to resolve `npm-cli.js` and run it via `node`); `sizeMtimeMatch` trusting a
preserved mtime (documented, intentional P5 tradeoff that falls through to a real re-hash).

### build/tools/llm_triage_candidates.mjs
FIXED: `metaParsed.keep` was trusted as an array of string ids with no coercion — an LLM returning
numeric ids (`[1,2,3]`) matched no string-keyed candidate row, silently dropping that item's entire
candidate pool, against the file's own "narrowing must never drop an item" principle. Ids are now
coerced to strings and deduped.
FIXED: `fetchPreviewBase64`'s local-file `readFileSync` had no try/catch, so one unreadable preview
crashed the whole concurrent run instead of degrading to "no preview, kept by default" the way the
missing/oversized-URL paths already do.
FALSE POSITIVE (x3): `localPreview` path traversal and hardcoded `image/jpeg` MIME (both already
fixed via `insideReviewDir` and `detectImageMime` magic-byte sniffing); empty `keep: []` treated as
absent (this file's documented 2026-07-28 fail-open-by-design philosophy); the concurrent `flush()`
race (self-retracted: "not a real defect under single-thread JS").

### build/tools/media_library_census.mjs
FIXED: `walk()` skipped symlinks entirely — `entry.isDirectory()` and `isFile()` are both false for
a symlink dirent — silently omitting any symlinked media from the inventory. Added a symlink branch
that stats the real target and follows it, or skips cleanly on a broken link.
FALSE POSITIVE (x3, already fixed): symlink traversal in `inside` (realpath-based check), `arg()`
silently defaulting on a missing flag value, and the non-array `creditedAssets` crash.

### build/tools/register_generated_image.mjs
FIXED: the image was copied to `assets/generated/images/` **before** validating that the packet
carried the fields the manifest entry depends on (`episode`, `beatId`, `prompt`); a packet missing
`prompt` copied the file and then threw while computing `promptSha256`, leaving an orphaned,
unregistered image with no manifest record. Required-field check moved before the copy.
FALSE POSITIVE (x2): destination extension taken from the source path (already derives from the
sniffed `metadata.format`); `--file` with no value throwing before the usage message (`value()`
returns `""`, and the explicit `!value("--file")` check catches it).

### build/tools/refresh_episode_cursor.mjs
FIXED: `JSON.parse(readText("production/EXECUTION_MAP.json"))` crashed with an opaque
`SyntaxError: Unexpected end of JSON input` when the file was missing (`readText` returns `""`).
Now throws an explicit "missing production/EXECUTION_MAP.json" error.

### build/tools/llm_review_audio.mjs
FALSE POSITIVE (x2, already fixed): "consensus always picks sample[0]" (code selects `bestIdx` by
agreement count) and the `selections.json` circular reference (explicitly guarded) — both describe
an already-remediated prior state, each with an inline comment documenting the fix.

### build/tools/research_grocery_evidence.mjs
FALSE POSITIVE (x2, already fixed): API-key leakage via raw string-replace redaction (`redactApiKey`
now parses with `new URL()` and blanks the param via `URLSearchParams`), and `--input` with no value
crashing (explicit existence check fails closed with a usage message).

### build/tools/prepare_grocery_episode.mjs
FALSE POSITIVE: shared `assets/TH_Converted.mp3` destination causing cross-episode overwrite — this
is the pipeline-wide single-active-episode-workspace path used identically by `lib/episode_mode.mjs`,
`slice_episode.mjs` and `gen.mjs`, matching the one-episode-at-a-time architecture already accepted
for `generate_sfx_ai33.mjs` in chunk 1.
SKIPPED: `value()` not checking that the next token isn't another flag — confusing error message
only.

### build/tools/preflight_media_sources.mjs
FALSE POSITIVE (x2): the stamp-deletion race (deleting before re-probing is the correct fail-closed
state — absence forces re-validation); and OpenCode's own `planSha256` null-comparison finding,
self-retracted as "spurious miss, not spurious hit".
SKIPPED: redaction regex missing header-echoed keys (every probe here leaks only via query string,
already redacted); `sha()` re-reading already-parsed files (reviewer calls it negligible).

---

## Group 4 (files 31-41) — 11 fixed / 19 FP / 9 skipped

### build/tools/verify_library_review.mjs
FIXED: the manifest merge only ever replaced entries matching this run's newly-selected assets, so
an item flipping from `owned-selected` to `documented-miss` (or otherwise no longer selected) left
its stale "selected" manifest entry in place permanently, poisoning the census chain. Now computes
`noLongerSelectedNames` from the current plan and strips those entries, and triggers the manifest
write whenever that cleanup has work to do (previously the write only fired when there were new
selections). Confirmed independently by both sweeps.
FIXED: added a same-run collision guard on the sanitized evidence filename — two distinct plan item
names ("My Item" / "My-Item") could sanitize to the same `library_miss_*.json` path and silently
overwrite one item's review evidence with another's.
FALSE POSITIVE: `--plan` swallowing the next flag (the `value()` helper already returns `""` when the
next token starts with `--`).
SKIPPED: same-pid temp-file `EEXIST` — repo-wide pattern, consistent with prior chunks.

### build/tools/verify_narration_review.mjs
FIXED: added a path-containment guard (`inside()`, matching `verify_generated_media.mjs`) before
hashing `manifest.file`, closing a path-traversal gap where a corrupted or malicious producer
manifest could point the reviewer at an arbitrary file outside the project root.

### build/tools/validate_media_plan.mjs
FIXED: item numbers referenced in the plan but absent from `build/data.mjs`'s `ITEMS[]` were silently
`continue`d past instead of failing the b-roll floor pre-check; now raises an explicit
plan/`data.mjs` mismatch error.
FIXED: added a `Number.isFinite` guard on the item's window-end/announce before computing
`rawWindow`, so an item missing both `exit` and `end` fails clearly instead of producing `NaN` — which
made every downstream floor comparison vacuously pass.
FALSE POSITIVE: missing `ITEMS` export silently disabling the check — already fixed; current code
throws explicitly.
SKIPPED: fail-open when `data.mjs` doesn't exist at all (intentional — this pre-check runs before
`data.mjs` necessarily exists, and `audit_layout.mjs`'s render-time ITEM B-ROLL FLOOR gate is the
always-enforced backstop); 2-digit `itemPrefix` padding assumption; key-order-sensitive
`JSON.stringify` drift check — no live instance of either.

### build/tools/storyboard_advisor.mjs
FIXED: `THCEILING` was a hardcoded 0.40 with no override path; now reads `build/audit_rules.json`'s
`thCeiling`, mirroring `audit_layout.mjs`'s actually-enforced ceiling instead of silently drifting
from it — a live instance of this repo's most-repeated failure class. (DeepSeek misattributed the
override mechanism to `style_profiles/*.json`; the real one is `audit_rules.json`.)
FIXED: `contentWords()` filtered words shorter than 3 characters, making 2-letter `OBJECT_WORDS`
entries (e.g. "tv") permanently unreachable via the literal-match path. Lowered to 2; STOPWORDS
already strips short filler.
FALSE POSITIVE (x2): `THEME_LEXICON` multi-word phrases never matching (already fixed — `scoreTheme`
has an explicit `joined` phrase branch); dead `cutsMin` destructuring (already removed).
SKIPPED: the zone-collision heuristic is structurally unreachable because beat windows are built
contiguously (`start === previous end`) — confirmed by two separate DeepSeek passes, but a fix needs
absolute placement data this advisory tool doesn't have; the real gate is post-render
`audit_layout.mjs`.

### build/tools/tts_ai33.mjs
FIXED: dialogue synthesis dereferenced `profile.dialogue.defaultDelayMs` with no check that
`profile.dialogue` exists; now throws a clear error when neither `dialogue.delayMs` nor
`profile.dialogue.defaultDelayMs` is available.
SKIPPED — **needs a user decision**: dialogue text isn't chunked the way narration is; a correct fix
needs speaker-turn-aware chunking, not the narration sentence-splitter. Also skipped: only `urls[0]`
downloaded from a multi-URL AI33 task (no observed case).
FALSE POSITIVE: `--episode` with no value yielding an empty filename — `value("--episode") ||
"narration"` already covers both the missing and empty cases.

### build/tools/wm_login.mjs
FIXED: `--refresh` called `fs.readFileSync(envPath)` with no existence check, crashing with an
unhandled `ENOENT` if `.env` didn't exist yet. Now exits with a clear message directing the user to
run a full login first.
FALSE POSITIVE (x6, all already fixed): tokens not validated before write (login path checks both);
refresh not validating `access_token`; missing `WIKIMEDIA_USERNAME` check; unhandled JSON parse;
regex-metacharacter corruption of `.env` values (`$` already escaped); missing trailing newline.
SKIPPED: password visible in the process list — real, but inherent to this deliberately simple
user-run-only CLI whose header states "the agent never handles the password", and the tool already
emits its own rotation warning; a proper fix (stdin/interactive prompt) is a design change.

### build/tools/stage_status.mjs
FIXED: added an explicit line for the case where `build/gate_manifest.json` doesn't exist yet —
previously the tool was entirely silent about AGENTS.md gate-pin status before mode declaration.
FALSE POSITIVE (x2): "drifted is true for a never-pinned AGENTS.md" and the "both null" misreport —
`production_mode.mjs`'s `hashFiles()` unconditionally pins every `GATE_FILES` entry at
manifest-creation time, so the assumed "manifest exists but this key was never pinned" state cannot
occur under this repo's single-bootstrap design.

### build/tools/sync_library_miss_binding.mjs
FALSE POSITIVE (x3): "stale verdict laundering via candidateIds-only comparison" —
`media_library_census.mjs` computes `row.id = hash({file, fileSha256})`, so a candidate's id already
changes whenever its content changes, making the finding's premise impossible; case-sensitivity in
the id comparison (ids are lowercase sha256 hex); repeated in-loop file hashing (already hoisted
above the loop).
SKIPPED: a redundant `JSON.stringify` comparison in the `candidateCount === 0` branch — confirmed
no-op by the finding's own reasoning.

### build/tools/snap_timestamps.mjs
FALSE POSITIVE: "multi-line objects silently unmodified" — real `data.mjs` authors every item and
chapter as a single-line object, and `guard_snap.mjs`'s independent `reportValid()` postcondition
regexes each reported announce verbatim against `data.mjs` and dies on mismatch, so a failed
line-patch fails closed rather than being silently accepted.

### build/tools/test_execution_blueprint.mjs
SKIPPED: the `stage_runner` regex captures a flag instead of the runner name if a script ever places
a flag first — all 91 current `package.json` invocations follow the plain
`stage_runner.mjs <name>` convention, so there is no live instance.

### build/tools/verify_final_media.mjs
FALSE POSITIVE (x2, already fixed): fail-open on missing `totalExpectedSeconds` and on missing
`createdAtMs` — current code has explicit `Number.isFinite` throws before either value is used.

---

## Summary

| | Count |
|---|---|
| Real bugs fixed | **44** |
| False positives dismissed | **82** |
| Skipped (low severity / out of scope / human call) | **30** |
| Files triaged | 41 |

### Highest-impact fixes
1. **`final_acceptance.mjs`** — the no-archive reset could delete the accepted final MP4 (the only
   artifact it is required to preserve) when a cleanup plan named an ancestor directory.
2. **`lib/gate_integrity.mjs`** — concurrent `autoRepin()` writes silently dropped `autoApprovals`
   ledger entries, losing audit trail in the core trust mechanism.
3. **`lib/transcript_cue.mjs`** — an empty cue resolved to a wrong timestamp instead of failing
   closed, in the pipeline's timing ground truth.
4. **`lib/census_integrity.mjs`** — census paths escaped the project root and were validated as if
   correctly bound, defeating the file's verification purpose.
5. **`run_episode.mjs`** — a failed final-media check rendered as a clean success in `RUN_SUMMARY.md`.
6. **`verify_library_review.mjs`** — stale "selected" manifest entries persisted forever.
7. **`audit_semantic_frames.mjs`** — duplicate beat ids overwrote frames while reporting full coverage.

### False-positive analysis
82 of 156 findings (53%) were false positives, and the dominant category by a wide margin was a
sweep re-reporting a defect **already fixed hours earlier** — the findings documents are append-only,
so a fixed file's old findings persist indefinitely. `build/tools/triage_findings.mjs` was added to
address this: it cross-references each findings block against the sweep state's recorded `sha256`
and `lastReviewedAt` *and* the file's live on-disk hash, surfacing only findings that describe bytes
that still exist. Measured on the current tree: **35 current blocks vs 206 superseded + 14
edited-since-review** — an 86% noise rate that future triage passes no longer need to re-read.

### Escalations requiring a user decision
1. **`gate_manifest.json` is unsigned and directly editable** — an agent able to edit a gate file can
   also rewrite its hash and bypass reapproval. Flagged by both models across three sweep runs.
   Security-architecture decision.
2. **`lib/sourcing_policy.mjs` `intentTerms` looseness** — a query can pass literal-subject
   validation without naming the required product. Behaviour change in a HARDCODED validator.
3. **`guard_snap.mjs`** — an item added to `data.mjs` after snapping is never detected.
4. **`tts_ai33.mjs`** — dialogue needs speaker-turn-aware chunking.
5. **`audit_visual.mjs`** — broll-caption contrast is a hard fail although the in-code comment says
   it should warn; left strict rather than weakening a gate.

### Gate-tier note
Several fixes above touch HARDCODED-tier files (`lib/gate_integrity.mjs`, `final_acceptance.mjs`,
`run_episode.mjs`, `verify_*`, `validate_*`, `audit_*`). That is expected and permitted — the rule is
that an agent must never run `npm run mode -- --reapprove-gates` itself. All of these are pending a
single user reapproval, together with the chunk 1 and chunk 3 fixes.
