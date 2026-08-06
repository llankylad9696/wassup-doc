# DeepSeek Sweep Findings

Append-only. Each entry is a candidate for Claude/the user to verify and act on -- DeepSeek cannot read the live repo state beyond the file text it was given, so verify before trusting.

## build/tools/audit_crossref.mjs -- 2026-08-05T10:18:39.845Z

- **[high, line 24] path traversal**: The EP argument from command line is used unsanitized in path.join with ROOT, allowing reading arbitrary files via '../' sequences.
  - Why: User-supplied EP like '../etc' would result in path.join(ROOT, 'scripts', '../etc', 'script.md') resolving outside intended directory, potentially exposing sensitive files.
- **[medium, line 63] logic**: Stat values are not normalized before comparison, while extracted numbers are normalized by stripping commas. This can cause false negatives for formatted numbers like '1,600'.
  - Why: If data.mjs stores stat.value as a formatted string (e.g., '1,600'), String() yields '1,600', but extractNumbers normalizes it to '1600', so they won't match, falsely flagging valid stats.
- **[low, line 26] logic**: readdirSync may return directories, and the code does not filter them out, leading to readFileSync on a directory, causing a crash.
  - Why: If a directory name matches the regex (e.g., 'EP001_script_v1.md' could be a directory if someone created it), the code attempts to readFileSync on it, throwing an error.

## build/tools/audit_css_risk.mjs -- 2026-08-05T10:20:42.970Z

- **[high, line 17] import path**: Import path './lib/gate_integrity.mjs' likely points to a non-existent location; tool will fail at startup.
  - Why: The file is in build/tools/, but the import resolves to build/tools/lib/ which probably does not contain gate_integrity.mjs. The correct relative path should be '../lib/gate_integrity.mjs' or similar, based on the project structure described in the rules.
- **[medium, line 41] false positive**: The bottom-anchored check triggers on `bottom: auto`, which is not a true bottom anchor and does not represent a dangerous pattern.
  - Why: The condition `s.bottom` is truthy for any non-empty string, including 'auto'. An element with `position: absolute; bottom: auto` would be incorrectly flagged as a risk, causing a build failure for a benign style.
- **[low, line 44] false negative**: The flex regex does not match the two-value shorthand `flex:0 0` (without a trailing space and basis), missing a known overflow risk pattern.
  - Why: The regex `^0 0 ` requires a space and at least one more character after the second '0'. A flex shorthand like `flex:0 0` (meaning `0 0 0%`) with an explicit width but no min-width would not be caught, allowing a dangerous pattern to pass the gate.

## build/tools/audit_prose.mjs -- 2026-08-05T10:27:52.899Z

- **[medium, line 42] false-positive verbatim metadata detection**: collectFrom adds the un-stripped original string to productionStrings, causing false positives when visible text is a cue that appears inside a longer production string.
  - Why: If a cue has >=8 words and a rationale embeds that cue plus additional non-cue text (so stripped length >=8), the full rationale (with cue) is stored. Later, the visible cue text will match by substring inclusion and be incorrectly flagged as verbatim production text, failing the gate for valid episodes.

## build/tools/audit_readability.mjs -- 2026-08-05T10:29:44.873Z

- **[medium, line 23] duplication**: READ_CPS, READ_PAD, and READ_FLOOR are duplicated from build/gen.mjs; the comment on line 10 explicitly notes they must stay in sync. If gen.mjs updates these constants without updating this file, the audit will use incorrect thresholds, causing false positives or false negatives.
  - Why: The constants are defined locally on lines 23-25. A change in gen.mjs's readHold() values will not be reflected here, leading to dwell-time checks that no longer match the actual produced hold durations.
- **[high, line 54] silent data loss**: The card-parsing regex mandates a `style` attribute on the `card-host` div; cards lacking that attribute are silently dropped, causing the audit to miss them entirely.
  - Why: The lookahead `(?=[^>]*\bstyle="([^"]*)")` requires the presence of a style attribute. If any card-host element omits it (e.g., because no inline style is needed), the regex does not match, and the card never enters the readability checks, allowing unreadable overlaps or dwell violations to go undetected.
- **[medium, line 18] security/path traversal**: The `chaptersDir` argument is taken directly from user input without sanitization, enabling directory traversal (e.g., `../../etc`) that could expose arbitrary files to the script.
  - Why: `chaptersDir` is used in `fs.readdirSync(chaptersDir)` and `path.join(chaptersDir, ...)` on lines 68-70 without any validation that it resides within an allowed directory tree. An attacker controlling the command line could read and process files outside the intended build directory.

## build/tools/audit_render_signature.mjs -- 2026-08-05T10:31:44.748Z

- **[medium, line 94] silent false negative**: Accent counting relies on fragile regex patterns. If the generated GSAP calls change formatting or parameter order, the patterns will silently match nothing, causing the audit to report 0 accent firings and pass even when the budget is exceeded.
  - Why: For example, if gen.mjs changes the whip-pan easing string from 'power4.out' to 'power4.inOut' or adds a whitespace, the regex on line 97 no longer matches, counts.whippan stays 0, and the tool logs '0/2' and passes. A check that cannot evaluate its input should fail, not default to pass (fail-closed principle).
- **[medium, line 48] unhandled edge case**: durOf assumes r.timelineEndSec and r.timelineStartSec are present numbers, but if they are missing or non-numeric, subtraction yields NaN, which silently corrupts median calculation and may hide pacing violations.
  - Why: If the compiled storyboard contains a row where either field is undefined or a string, durOf returns NaN. The median function's sort with NaN produces undefined behaviour, and the resulting bodyMedian may be NaN or non-sensical. The comparison bodyMedian > CUT_PACING.bodyMedianMaxSec then yields false for NaN, so no failure is raised even if the true median exceeds the ceiling. This violates fail-closed expectations.

## build/tools/audit_visual.mjs -- 2026-08-05T10:45:42.292Z

- **[medium, line 123] false-positive logic**: Contrast check for broll-caption type is pushed to fails despite a code comment stating it should be a warning due to known sampling-box inaccuracy.
  - Why: The sampling rect for broll-caption is fixed and can miss the actual text box, causing a low contrast ratio that generates a FAIL. The comment explicitly says to treat it as a warning, but the code unconditionally adds it to the fails array, causing false build failures for correct renders.
- **[medium, line 65] fragile parsing**: The card-host HTML regex assumes a fixed attribute order (class, data-card-id, data-start, data-duration, style), which will silently break if the generation order changes.
  - Why: If the HTML production tool reorders attributes (e.g., after a formatting change), the regex will match zero cards, leading to a hollow pass (0 sampled) that hides undetected contrast issues.
- **[low, line 111] dead code**: The warns array is declared but never populated; the loop that prints it has no effect.
  - Why: All warnings are pushed to fails, so the warns output always remains empty. This is dead code that may obscure a missing warning classification for cases like broll-caption.
- **[low, line 115] inefficiency**: The chapter HTML is read twice (once in parseChapter and again explicitly for parseFullFrameUnknowns).
  - Why: Reading the file twice in quick succession is wasteful; the same content could be reused from the first read.

## build/tools/author_grocery_media_plan.mjs -- 2026-08-05T10:49:01.716Z

- **[low, line 73] unhandled edge case**: splitSection() assumes at least one shot will be created, but for sections with duration ≤ 0.05 s the loop never runs, rows is empty, and rows.at(-1).end throws.
  - Why: If resolved cue boundaries yield a section shorter than 0.05 seconds (e.g., two cues extremely close together), the while condition cursor < end - 0.05 is false initially, no rows are pushed, and accessing rows.at(-1) fails.
- **[low, line 103] dead code**: claimClass() returns a processAbstract boolean that is never used anywhere, and the PROCESS_ABSTRACT_CUES regex exists only to set this unused field.
  - Why: The comment suggests process/abstract beats should get special mustShow handling, but the current code uses a generic permissive phrase for all beats, leaving the processAbstract result and its producing regex dead.

## build/tools/author_library_review.mjs -- 2026-08-05T10:51:14.852Z

- **[low, line 29] duplicated constant**: Path string 'build/media_plan.json' is hardcoded; likely duplicated in other tools (e.g., author_media_plan.mjs) without importing from lib/.
  - Why: Changing the path would require updating multiple files, risking inconsistency and drift across the pipeline.
- **[low, line 30] duplicated constant**: Path string 'library_inventory.json' is hardcoded; verify_library_review.mjs (the gate tool) references the same file, forming a duplication across files.
  - Why: If the file location or name changes, both tools must be updated manually; a central constant in lib/ prevents silent mismatch.
- **[low, line 31] duplicated constant**: Path string 'library_review.json' is hardcoded; the verify tool also uses this filename, causing duplication risk.
  - Why: Without a shared constant, the two tools could refer to different actual files if one is mis-edited, compromising the review chain.

## build/tools/audit_sequence.mjs -- 2026-08-05T10:56:59.083Z

- **[high, line 79] logic**: Location and creator adjacency checks intended as warnings push errors to `errs`, turning warnings into hard failures.
  - Why: When adjacent beats share location keywords or stock creator without sufficient reason, the check pushes to `errs` instead of `warns`. This causes the tool to exit with code 1 for conditions meant to be only warnings, which may incorrectly block valid productions and contradicts the documented 'WARN' behavior.

## build/tools/compile_storyboard.mjs -- 2026-08-05T10:57:16.069Z

- **[medium, line 22] path traversal**: Lock file dependency paths are not sanitised; a crafted lock can cause arbitrary file reads via path traversal.
  - Why: The lock file fields (cycleFile, censusFile, policyFile) are used directly in path.resolve without validation. An attacker who can modify the lock file can set a field to an absolute path or include `../` to read any file on the system, leading to unauthorised file access or hash leakage.
- **[medium, line 17] error handling**: atomic write function lacks error handling; fs.writeFileSync failures crash the script with an uncaught exception.
  - Why: If the temporary file cannot be created (e.g., permission denied, disk full, or a stale temp file left from a previous run with the same PID exists and the wx flag fails), fs.writeFileSync throws an unhandled error, causing a hard crash without a clean error message or exit code.

## build/tools/audit_render_signature.mjs -- 2026-08-05T10:57:51.324Z

- **[high, line 77] path traversal**: Unsanitized user-provided chaptersDir allows reading arbitrary files via directory traversal.
  - Why: If a user passes a chaptersDir containing '..' sequences, the tool will read and process files outside the intended directory, leading to information disclosure or denial-of-service.
- **[medium, line 43] data validation**: durOf function does not reject negative durations, corrupting median shot length calculations.
  - Why: If a beat has timelineStartSec > timelineEndSec, the computed duration is negative, which skews the median downward and may cause pacing checks to incorrectly pass.
- **[medium, line 26] duplicate constants**: ACCENT_BUDGET constants duplicate values defined in gen.mjs, risking inconsistency.
  - Why: If the accent budget in gen.mjs changes, this audit tool will be out of sync, causing false failures or silently missing violations.
- **[medium, line 81] maintainability**: Glitch and whippan accent detection regexes are tightly coupled to gen.mjs output, silently failing if the output changes.
  - Why: If gen.mjs modifies the tween parameters, the regexes will no longer match, resulting in zero counts and allowing accent budget violations to go undetected.

## build/tools/audit_css_risk.mjs -- 2026-08-05T10:57:54.438Z

- **[medium, line 34] incomplete input detection**: Style attribute regex only matches double-quoted values, missing single-quoted attributes.
  - Why: If a chapter HTML uses single quotes for style attributes (valid HTML), the gate will not parse those styles, resulting in false negatives where risky patterns are missed.
- **[low, line 44] incorrect logic**: Overflow condition `s.overflow !== "hidden"` is too broad; intended check is for `overflow: visible` only.
  - Why: The gate flags elements with `overflow: scroll` or `overflow: auto` even though they do not cause the described overflow-visible defect, leading to false positives.

## build/tools/author_storyboard_draft.mjs -- 2026-08-05T10:58:05.116Z

- **[medium, line 188] invalid configuration handling**: heroMin can be undefined if storyboard_intelligence.json is missing heroMomentsPerFiveMinutes, causing NaN propagation and zero hero moments assigned.
  - Why: If the config file has shotRangesSec and densityAdjustment but lacks heroMomentsPerFiveMinutes, heroMin is undefined. Math.max(undefined, ...) yields NaN, which is passed to spreadPick, causing it to return an empty array. No beats receive heroMoment, and the tool silently produces a storyboard with no hero moments instead of throwing an explicit error.

## build/tools/audit_semantic_frames.mjs -- 2026-08-05T10:58:19.803Z

- **[high, line 136] incorrect timestamp normalization**: Timestamp normalization heuristic (w.start > 10000) incorrectly assumes any value >10000 is milliseconds; this can silently produce wrong time offsets for both short and long videos.
  - Why: If the transcript timestamps are actually in seconds, any start time >10000 (for videos >2.7h) will be wrongly divided by 1000, producing a tiny offset and incorrect frame extraction. If they are in milliseconds, any start time <=10000 (first ~10 seconds) will be treated as seconds, causing offsets 1000x too large and likely extraction errors or wrong frames. Either way, the extracted frames may not correspond to the intended beat windows, defeating the semantic QA.

## build/tools/audit_layout.mjs -- 2026-08-05T10:59:09.682Z

_DeepSeek response was not valid JSON for build/tools/audit_layout.mjs_


## build/tools/episode_metrics.mjs -- 2026-08-05T11:01:56.109Z

- **[medium, line 58] duplication**: TIER_BY_PROVIDER mapping duplicates provider_registry.json, risking stale tier assignments if the registry changes.
  - Why: The mapping is hardcoded to mirror provider_registry.json's fallbackOrder buckets. If that file is updated, this mapping will become inconsistent, causing incorrect sourcing breakdown metrics. Should instead load the mapping from the registry or a shared lib function.

## build/tools/briefing.mjs -- 2026-08-05T11:02:21.292Z

- **[medium, line 56] logic**: Regex for checking PENDING keys lacks end-of-line anchor, causing false matches for values like 'PENDING_SOMETHING'.
  - Why: If .env contains 'KEY=PENDING_REVIEW', the regex /^KEY=PENDING/m tests positive, incorrectly reporting the key as missing/optional even though it is set.
- **[medium, line 125] error handling**: briefing_ack.json write failure is silently ignored, which can cause downstream checks to incorrectly conclude briefing did not run.
  - Why: If writeFileSync fails (disk full, permission denied), the script exits successfully without the stamp file, so later verification stages that check for the file will see it missing and may fail or falsely flag an incomplete pipeline.

## build/tools/cutout.mjs -- 2026-08-05T11:02:28.896Z

- **[high, line 60] logic error**: BFS from border only seeds if border pixels are transparent; when subject touches all borders, no seeds are added and all transparent background is misclassified as enclosed.
  - Why: An image where the subject extends to all edges (e.g., a full-frame cutout with no transparent border) will have no transparent pixels on the border, so the BFS never starts. All transparent background pixels then count as 'enclosed', triggering a false FAIL for 'large enclosed transparent regions'. This will reject valid cutouts.
- **[medium, line 14] security**: Path traversal check uses path.resolve, which does not resolve symlinks; a symlink pointing outside the project root bypasses the containment check.
  - Why: If a directory inside the project contains a symlink to e.g. /etc, the resolved path starts with the project root and passes the check, but subsequent operations will follow the symlink and potentially overwrite files outside the project, leading to data loss or unauthorized access.
- **[medium, line 137] unhandled edge case**: Report file path construction uses files[0] without checking if files array is empty, causing a TypeError when no images match the input filters.
  - Why: If all input directories contain no .png/.webp/.jpg/.jpeg files (or only files with .cutout/.contact suffixes), the files array remains empty. Then path.dirname(files[0]) throws 'The "path" argument must be of type string. Received undefined', crashing the tool after processing.
- **[medium, line 18] logic error**: Missing value after --outdir silently assumes the next argument as the outdir, even if it is another flag like --keep-name.
  - Why: If the user runs cutout.mjs --outdir --keep-name input.png, outdir becomes the string '--keep-name', and inside() resolves it to a project‑relative directory named '--keep-name', causing all output to be written there and breaking report placement. This goes undetected and leads to confusing behaviour.
- **[low, line 35] edge case**: Slug function can return an empty string for filenames consisting solely of non-alphanumeric characters, resulting in hidden file names like .png and .contact.png.
  - Why: A file named '---' or '___' will be fully replaced and trimmed to '', leading to output filenames '.png' and '.contact.png'. On Unix, these become hidden files, risking information loss or accidental overwrite.

## build/tools/ec2_render.mjs -- 2026-08-05T11:02:50.710Z

- **[medium] incorrect command**: The userData script uses `npm ci` but the accompanying comment indicates `npm install` is the intended command due to lock file drift on the worker platform.
  - Why: If the lock file drifts (e.g., platform-specific optional dependencies), `npm ci` will fail, causing the render worker to report FAIL. The comment describes this exact scenario and states the fix is to use `npm install`, but the script still contains `npm ci`.

## build/tools/audit_content_dupe.mjs -- 2026-08-05T11:02:51.250Z

- **[high, line 14] import**: Import path './lib/gate_integrity.mjs' likely incorrect; gate_integrity.mjs is at repo root, causing MODULE_NOT_FOUND crash.
  - Why: The tool is at build/tools/audit_content_dupe.mjs. The relative path './lib/gate_integrity.mjs' resolves to build/tools/lib/gate_integrity.mjs, which does not exist. The correct path would be '../../lib/gate_integrity.mjs' or similar. This will cause the tool to fail to start.
- **[high, line 67] parsing**: hostRe regex requires HTML attributes in a fixed order and a style attribute; cards are silently skipped if order varies or style is absent.
  - Why: The regex demands data-card-id, data-start, data-duration, and style in that exact order. If the producer HTML changes attribute order (e.g., style before data-start) or omits the style attribute, no cards are parsed. The audit will report PASS even when duplicate content exists, defeating the tool's purpose.

## build/tools/analyze_reference_videos.mjs -- 2026-08-05T11:02:54.956Z

- **[high, line 63] data-loss**: Uncaught throw in audio fallback decode aborts entire batch and discards all previously processed metrics.
  - Why: When the full audio decode fails, the catch block attempts a 300-second fallback decode via run(). If that fallback also fails (e.g., due to a corrupt audio track), run() throws. This unhandled exception terminates the Node process before the final metrics file is written, losing all records that were computed for earlier videos.

## build/tools/chroma_key.mjs -- 2026-08-05T11:02:58.063Z

- **[medium, line 102] numeric overflow**: Alpha channel in edge-softening pass is not clamped to [0,255] before assignment to a Uint8Array, causing negative intermediate values to wrap into high opacity.
  - Why: When `chromaness > 1.25`, the expression `a * (1 - chromaness * 0.8)` becomes negative (with `a=255`). Assigning a negative number to `Uint8Array` converts it modulo 256, yielding an alpha typically >128. This makes edge pixels that should be semi-transparent nearly opaque, resulting in visible chroma halos around the subject.

## build/tools/fetch_entity_inventory.mjs -- 2026-08-05T11:03:06.078Z

- **[medium, line 105] logic error**: The optimized query strings returned by shortQuery() for entity.subject and entity.context are computed but never used in the main search ladder; only the raw entity.subject/entity.context strings are used, rendering the shortQuery calls wasted outside the YouTube review query.
  - Why: In buildEntity(), subject = shortQuery(...) and context = shortQuery(...) are defined, but the ladder array on line 105 uses entity.subject and entity.context directly. The searchEntityAtQuery() calls later pass the raw rungText, not the shortened versions. The YouTube review query on line 127 uses the shortened subject string, showing it was intended to be used. This leads to suboptimal search queries (e.g., overly long strings) and reduced search effectiveness.
- **[low, line 52] validation bypass**: Preflight expiration check (Date.now() >= Date.parse(preflight.expiresAt)) silently passes if expiresAt is an invalid date string because Date.parse returns NaN and the comparison is always false.
  - Why: If the preflight file contains a malformed expiresAt field (e.g., 'not-a-date'), Date.parse returns NaN, and Date.now() >= NaN evaluates to false, so the check does not throw. This allows a potentially stale preflight to be accepted, violating the fail-closed principle.

## build/tools/audit_all.mjs -- 2026-08-05T11:03:08.300Z

- **[low, line 30] dead code**: The `hasSubstance` function and the `GENERIC_FILLER` Set are defined but never called within this file.
  - Why: They are duplicated from storyboard.mjs but have no usage in audit_all.mjs; this constitutes dead code that consumes memory and adds maintenance burden without purpose.

## build/tools/briefing.mjs -- 2026-08-05T11:06:12.420Z

- **[high, line 36] gate validation**: Production-mode gate verifies only that build/production_mode.json exists and parses, not that it contains a valid mode/episode; a malformed object like {} passes and the pipeline continues.
  - Why: If the file is {} or {"mode":null}, the briefing prints 'PRODUCTION MODE: undefined' and proceeds, defeating the hard stop that mode must be declared before storyboarding (fail-closed violated).
- **[medium, line 16] silent truncation**: list() slices results to max (default 60) with no truncation indicator, while the tool promises the FULL live arsenal.
  - Why: Any asset library (assets/library etc.) containing more than 60 matching files will silently omit the rest in arbitrary readdir order; the storyboard agent won't know those assets exist and may re-fetch or under-use them.
- **[low, line 155] silent failure**: Failure to write build/briefing_ack.json is swallowed by an empty catch, so the run still reports success without creating the S08+ checkable stamp.
  - Why: If build/ is read-only or the write fails, the agent sees '✔ Briefing complete' but later audits find no briefing_ack.json; the missing evidence should be surfaced rather than silently ignored.

## build/tools/author_library_review.mjs -- 2026-08-05T11:06:15.662Z

- **[high, line 67] silent data loss**: The tool unconditionally overwrites library_review.json with a fresh document built only from the current plan/inventory, without reading or merging any existing file.
  - Why: After an agent manually adds verdicts for items that have real local candidates or missing inventory records, a later rerun of this tool (e.g., to auto-fill a newly added zero-candidate item) replaces the entire file, silently discarding the manual reviews; verify_library_review.mjs will then be missing those entries and the manual work must be redone.

## build/tools/credentials_status.mjs -- 2026-08-05T11:06:33.984Z

- **[medium, line 17] status logic**: PENDING is chosen whenever any disabled provider lists a missing key, even if an enabled provider also requires that key; it should be MISSING in that case.
  - Why: If provider A is enabled with key SHARED_KEY and provider B is disabled with the same key, and SHARED_KEY is absent from .env, the ternary prints PENDING SHARED_KEY instead of MISSING, falsely implying the key is only needed for a disabled provider.
- **[medium, line 10] missing credential status**: WIKIMEDIA_ACCESS_TOKEN is omitted from the hardcoded fallback name list, so the special INVALID branch at line 15 can only run if provider_registry.json happens to declare that key.
  - Why: With the usual registry entry listing only WIKIMEDIA_CLIENT_ID, WIKIMEDIA_CLIENT_SECRET, and WIKIMEDIA_REFRESH_TOKEN, an invalid or present access token will not appear in the per-credential status table; the user only sees the final error message, and a valid stored token is never shown as READY.
- **[low, line 10] duplicated constants**: The hardcoded credential name list duplicates provider key names that are already merged from provider_registry.json, creating two sources of truth.
  - Why: If a key is renamed or removed in provider_registry.json, the stale hardcoded name will still be listed, producing phantom MISSING lines or hiding the rename until this list is manually updated.

## build/tools/audit_sequence.mjs -- 2026-08-05T11:06:40.444Z

- **[high, line 90] warn/hard misclassification**: The same-location and same-creator adjacency checks are documented as WARNs but push violations into errs, so warns is never populated and the warning path is dead; these conditions hard-fail the lock instead of printing warnings.
  - Why: A storyboard with adjacent beats sharing a location keyword but no >=30-char sequenceContinuity.reason triggers process.exit(1) at line 104, refusing the lock, even though the file's header promises this is only a WARN.
- **[medium, line 64] interval comparison**: The identical-file adjacency exemption only treats clip intervals as distinct when both clipIn values are non-null and different; it ignores clipOut and default in-points.
  - Why: Two adjacent segments reusing the same file with clipIn 0 but different clipOut (e.g. 0-3s vs 0-6s) are visibly distinct yet are hard-failed as an identical media.file repeat.
- **[medium, line 46] fail-open manifest**: Missing creator manifests are silently skipped with continue, so same-creator adjacency cannot be evaluated for assets from that source and is treated as pass.
  - Why: If final.json references an openmedia/archive/stock asset but the corresponding manifest is absent, creatorOf returns null and a same-creator run is missed, violating the deliberate fail-closed doctrine.
- **[low, line 84] substring location match**: LOCATION_WORDS matching uses substring includes() without word boundaries, so unrelated words can match.
  - Why: A visual_intent mentioning 'parking garage' matches the location keyword 'park', producing a spurious location-adjacency failure/warning.

## build/tools/lib/episode_mode.mjs -- 2026-08-05T11:07:10.956Z

- **[medium, line 29] unhandled edge case / fail-open fallback**: sliceBasename maps every mode other than "vo-only" to "input-video.mp4", so the "missing" mode (and any unexpected mode) silently falls back to the talking-head slice name instead of failing closed or returning null.
  - Why: If a consumer calls sliceBasename(resolveEpisodeMode(root).mode) when neither TH.mp4 nor TH_Converted.mp3 exists, the result is "input-video.mp4" even though the episode has no source; downstream code will then attempt to use a nonexistent/non-sensical slice file and hide the true missing-source condition, contrary to the file's own fail-closed intent.

## build/tools/generate_sfx_ai33.mjs -- 2026-08-05T11:07:35.919Z

- **[high] silent data loss via filename collision**: Cue files are named solely by `safeName(cue.name)` with no uniqueness check, so duplicate or sanitized-colliding cue names in a plan silently overwrite previously generated audio and task JSON.
  - Why: If plan.cues contains two entries with the same name (e.g., 'door slam' at two beats), the second `client.download` overwrites the first `.mp3` and `writeJson` overwrites the first `.task.json`, while the manifest keeps two entries referencing the same file. The first cue's audio is permanently lost.
- **[medium] global output collision across runs**: The output directory and manifest are fixed global paths (`assets/audio/sfx/generated_sfx_manifest.json`) without episode or runId in the path, so running for a different episode overwrites previous manifest entries and any same-named audio.
  - Why: After generating SFX for episode A, running the tool for episode B overwrites the same manifest file, discarding episode A's records; if a cue with the same name exists, its audio file is also replaced. The manifest's `episode` field does not prevent path collisions.
- **[low] unvalidated numeric fields**: `durationSeconds` and `promptInfluence` are passed through `Number` without validation, so non-numeric values become NaN and are sent to the API.
  - Why: If the plan contains `durationSeconds: "fast"`, `Math.max(1, Math.min(22, NaN))` evaluates to NaN, so `postJson` receives `duration_seconds: NaN`, causing an API error or undefined behavior. The script should validate and clamp these fields.

## build/tools/lib/gate_integrity.mjs -- 2026-08-05T11:08:05.410Z

- **[high, line 217] silent data loss / audit bypass**: autoRepin writes the updated manifest before logInvocation succeeds; if the ledger write fails, the auto-approval is already persisted and a later run will see no drift, silently accepting an unlogged gate change.
  - Why: When an AUTO-tier file drifts and logInvocation throws (e.g., ledger I/O error), the process exits after fs.writeFileSync, but the manifest has already been rewritten to match the live hash. The next tool invocation sees no drift, so the unlogged auto-repin becomes permanent without the intended fail-loud protection.
- **[high, line 199] manifest tampering / security**: build/gate_manifest.json is the sole trust anchor but is neither signed nor protected from direct modification; any process with write access to the file can replace hashes to match malicious gate code.
  - Why: An agent can edit a HARDCODED gate file, then directly rewrite build/gate_manifest.json to set that file's hash to the malicious content. verifyGateIntegrity compares live hashes against the attacker-controlled manifest and sees no drift, so the user reapproval gate is bypassed with no ledger entry.
- **[medium, line 110] path resolution / wrong cwd**: MANIFEST, MODE_FILE, and hashGateFiles all use process.cwd() as the repo root instead of discovering the repo root (e.g., via gitWorktreeRoot), so running any gated tool from a subdirectory looks for build/gate_manifest.json under the subdirectory and hashes wrong paths.
  - Why: If a gate entrypoint is invoked as `cd build/tools && node validate_media_plan.mjs`, MANIFEST() becomes build/tools/build/gate_manifest.json, which does not exist, causing either a spurious hard failure or, if a stale file existed, a false pass against the wrong baseline.
- **[medium, line 176] git assume-unchanged bypass**: assertCommittedFiles relies on `git status --porcelain` to prove a clean commit, but git's assume-unchanged bit makes status omit local modifications, so an uncommitted AUTO-tier change can be auto-repinned as if it were committed.
  - Why: An agent can modify an AUTO-tier file and run `git update-index --assume-unchanged <file>`; git status then reports the path as clean, assertCommittedFiles passes, and autoRepin pins the modified working-tree hash despite the change never being committed, violating the 'real clean commit' attestation.

## build/tools/lib/env.mjs -- 2026-08-05T11:08:15.347Z

- **[medium, line 13] env parsing**: loadEnv does not strip inline comments from .env values, so values like `SECRET=abc # comment` are parsed as `abc # comment`.
  - Why: If .env contains `WIKIMEDIA_CLIENT_ID=abc123 # production`, the client ID becomes `abc123 # production`, causing an audience mismatch and auth failure.
- **[medium, line 45] unhandled exception**: validateWikimediaAccessToken assumes the JWT payload is an object; a JSON payload of `null` causes a TypeError on `claims.aud`.
  - Why: A malformed token whose base64url-decoded payload is `null` passes JSON.parse and then crashes at `Array.isArray(claims.aud)`, throwing instead of returning {ok:false}.
- **[medium, line 49] fail-closed violation**: The issuer check only validates `claims.iss` when it is present, so a token with no issuer passes, contradicting the fail-closed rule.
  - Why: A token missing the `iss` claim is accepted if audience and timestamps check out, weakening validation; the check cannot evaluate the missing issuer but defaults to pass.
- **[low, line 8] env parsing**: loadEnv splits on newlines and cannot parse multi-line quoted values (e.g. PEM credentials), silently dropping or truncating them.
  - Why: A .env entry like `PRIVATE_KEY="-----BEGIN...\n..."` stores only the first unruly line and ignores the rest, resulting in a missing credential that triggers a later auth failure.

## build/tools/gemini_key_status.mjs -- 2026-08-05T11:08:17.980Z

- **[medium, line 55] logic error**: The RPD flag logic tests `rpdPct >= 90` before `rpdPct >= 100`, making the `** OVER RPD` branch unreachable.
  - Why: Any usage at or above 100% also satisfies the >=90 branch, so an over-limit key is only labeled 'near RPD ceiling' instead of over RPD, misleading the operator.
- **[medium, line 31] unstable key index**: Usage is looked up by numeric `keyIndex` into the current sorted/filtered key list, but the persisted ledger stores combos by the index at write time.
  - Why: If a key is removed from env or its credential becomes empty, all later key indexes shift, so historical usage is silently attributed to the wrong API key and cooldown/RPM/RPD stats are wrong.
- **[medium, line 52] stack overflow / inefficiency**: `Math.max(...ts)` spreads the entire per-combo timestamp array into arguments.
  - Why: The ledger accumulates every request without pruning; once a combo has on the order of 125k entries, spread throws RangeError and the whole status tool crashes instead of producing a report.
- **[low, line 28] duplicated constant**: RPM/RPD window constants are hardcoded here instead of imported from lib/ or llm_routing.json.
  - Why: If llm_rate_tracker.mjs or routing config changes the window lengths, this report can disagree with the actual rate windows and display false usage counts.
- **[low, line 44] incomplete cooldown scan**: `mostRecentPerKey` is only updated inside the loop over `models` (keys of `geminiModelLimits`), yet the output claims 'most recent use on ANY model'.
  - Why: A key used recently on a Gemini model that is not rate-limited in llm_routing.json is ignored, so the cooldown summary can report it as idle instead of still cooling.

## build/tools/fetch_entity_inventory.mjs -- 2026-08-05T11:08:20.168Z

- **[high, line 135] wrong provider scope**: The YouTube-only "review" query is run through searchEntityAtQuery, which executes against every relevant/configured provider, not just YouTube.
  - Why: At the literal-subject rung, searchEntityAtQuery(entity, "video", `${subject} review`, "youtube-brand-review") sends a brand-review query to all video providers (Pexels, Getty, etc.) and tags those results as youtube-brand-review, polluting the video inventory and wasting provider quota.
- **[low, line 26] dead code**: Unused import `crypto` from node:crypto.
  - Why: The imported `crypto` module is never referenced anywhere in the file.
- **[low, line 112] dead code**: Unused local variable `context` computed via shortQuery.
  - Why: `const context = shortQuery(entity.context, 8)` is never used; the returned object uses `entity.context` directly.

## build/tools/lib/grocery_topics.mjs -- 2026-08-05T11:08:42.574Z

- **[medium, line 16] content error**: The cue for item03 says 'Arrow Wheat Whole Wheat' but the subject and exact use 'Oroweat Whole Wheat' (domain oroweat.com).
  - Why: If this cue is rendered as a caption/subtitle or used for any display/search, it will present the nonexistent or misspelled brand 'Arrow Wheat' instead of the actual 'Oroweat' brand, corrupting this segment.
- **[medium, line 8] domain mismatch**: The hook entry's domain is 'flowersfoods.com' but its exact query lists brands from multiple producers including Pepperidge Farm and Thomas' (Bimbo).
  - Why: If fetch_entity_inventory.mjs restricts the search to the given domain, it will never fetch the non-Flowers brands in the hook, silently dropping half the intended subject matter.
- **[medium, line 14] domain mismatch**: The item05 entry's domain is only 'bimbobakeriesusa.com' but the subject is 'Bimbo Bakeries and Flowers Foods ownership' — a two-company topic with no Flowers Foods domain/evidence source.
  - Why: A domain-restricted inventory fetch will only retrieve Bimbo-owned brand ownership evidence and will miss the Flowers Foods side of the ownership comparison, causing incomplete sourcing.
- **[low, line 11] content error**: The cue for item08 says 'Sara Lee Soft Smooth', omitting the 'and' from the product name ('Soft and Smooth' as used in subject/exact).
  - Why: Captions or search terms derived from this cue will not match the official product name 'Sara Lee Soft & Smooth', potentially causing failed lookups and visible transcription errors.

## build/tools/guard_snap.mjs -- 2026-08-05T11:08:43.286Z

- **[high, line 50] incomplete verification**: reportValid only checks that each snap_report item's announce appears in data.mjs; it never verifies that every data.mjs item is present in snap_report, so a new item added to data.mjs after snapping is not detected.
  - Why: After a valid snap, an agent inserts `{ n: 99, announce: 'New scene', ... }` into build/data.mjs. All original snap items still match and transcriptHash is unchanged, so reportValid returns null and gen runs on the new item's unverified timing.
- **[high, line 46] regex construction**: The announce match is built from snap_report data without escaping regex metacharacters (only the first '.' is escaped) and is not anchored to the full value, so it can both fail on legitimate announces and accept modified ones.
  - Why: An announce like 'It costs $5' produces a regex where `$` is an end-of-input anchor, so it never matches and the guard hard-aborts a valid episode. Conversely, snap announce 'The cat' matches data.mjs announce 'The cat sat' because `\bThe cat\b` matches as a prefix, letting desynced data pass.
- **[low, line 30] path traversal**: EPISODE_ID from the environment is used unvalidated in a filesystem path and passed as an argument to snap_timestamps.mjs, so a value containing `../` or absolute path components escapes the videos directory.
  - Why: If EPISODE_ID=`../../secrets`, transcriptPath resolves outside `videos`, and the guard may read/hash an arbitrary file or invoke snap_timestamps with a path-traversal argument, depending on how that tool handles it.

## build/tools/episode_metrics.mjs -- 2026-08-05T11:08:45.133Z

- **[high, line 65] episode-scope-bug**: sourcingBreakdown() reads every asset from history_manifest.json with no filter for the resolved episode, so the per-episode mediaSourcing record can include assets from all previous episodes.
  - Why: After more than one episode, history_manifest.json contains applied assets from EP001, EP002, etc.; this code attributes all of them to the current `episode`, making totalAssets, tier percentages, and realBrandFootageShare wrong and the episode-to-episode comparison meaningless.
- **[medium, line 21] duplicate-run-count**: runs spreads journal.history and also appends journal.lastCompleted without checking whether that object is already the final entry of history, so the last completed stage run is counted twice.
  - Why: If stage_journal.json stores every run in history and keeps lastCompleted as a pointer to the last completed run (the usual layout), attempts, completedCount, retryCount, and medianDurationSec for that stage are all inflated by one duplicate run.
- **[medium, line 51] duplicated-config**: TIER_BY_PROVIDER manually re-encodes provider_registry.json's fallbackOrder buckets instead of importing them, so the tier mapping can silently drift from the registry.
  - Why: When provider_registry.json is updated (new provider added or moved between fallbackOrder buckets), this local map is not updated, causing sourcingBreakdown() to report incorrect tiers and percentages without any error.
- **[medium, line 101] misleading-percentage**: realBrandFootageShare() excludes assets with no productionClass from the denominator, yet the RUN_SUMMARY line presents the result as '% of applied assets'.
  - Why: If any applied asset has a beatId not present in the current media_plan.json (stale beat, plan change, or unmatched fallback asset), countedAssets is smaller than total applied assets, so the reported realBrandFootageSharePct is inflated and misleading for drift analysis.
- **[low, line 43] wrong-median**: For an even number of completed durations, the code uses the upper middle value instead of the average of the two middle values when computing medianDurationSec.
  - Why: With two completed runs of 1s and 10s, it reports 10s rather than 5.5s, skewing the stage duration metric in a real two-attempt scenario.

## build/tools/lib/freshness.mjs -- 2026-08-05T11:08:51.519Z

- **[medium, line 20] fail-closed violation**: Unreadable or unparseable stamp files are reported as "missing" rather than "fail", hiding the fact that the stamp exists but is invalid.
  - Why: If the stamp file is corrupted (e.g. from an interrupted write) or its date field is not a valid date, checkStampFreshness returns the same status as a nonexistent file. A caller that treats "missing" as a first-run state can silently accept an unverifiable stamp, and tooling cannot distinguish a missing stamp from a broken one.
- **[medium, line 21] unhandled exception**: The parsed stamp is assumed to be an object; if the file contains the valid JSON literal null, property access throws.
  - Why: When the stamp file content is `null`, JSON.parse succeeds and returns null, so checkStampFreshness crashes at `doc[dateField]` (line 21) and stampFreshness crashes at `doc[dateField] = ...` (line 34), instead of returning a status or safely handling the malformed file.
- **[low, line 36] race / silent data loss**: stampFreshness writes the stamp file in place via writeFileSync, which is not atomic.
  - Why: A concurrent process or a crash mid-write can leave a truncated/partial JSON file. The next checkStampFreshness then classifies that corrupt file as "missing" (line 20), losing the previously stored freshness date and any other stamp content.

## build/tools/lib/files.mjs -- 2026-08-05T11:08:56.727Z

- **[high, line 24] path traversal in safeName**: safeName preserves '.' and '..' because dots are allowed by the regex and not trimmed, so a name of '..' is returned unchanged.
  - Why: If a caller uses safeName() to construct a path, an asset name containing or equal to '..' escapes the intended directory, enabling writes to arbitrary locations.
- **[medium, line 47] symlink traversal in assertInside**: assertInside resolves the target lexically only and does not resolve symlinks, so a target path that passes through a symlink pointing outside root is accepted.
  - Why: A symlink such as root/link -> /etc makes assertInside(root, root/link/sensitive) succeed, and subsequent file operations can affect files outside the project root.
- **[low, line 47] root path boundary bug**: When root is the filesystem root ('/'), base + path.sep becomes '//', so resolved paths like '/tmp/x' do not start with it and assertInside incorrectly throws.
  - Why: Calling assertInside('/', '/tmp/file') rejects a valid path inside the root, breaking any tool configured with ROOT='/'.
- **[low, line 24] falsy value fallback**: safeName uses `value || "asset"`, so the numeric value 0 or boolean false is treated as absent and renamed to 'asset'.
  - Why: An asset identifier of 0 (e.g. episode 0 or index 0) is silently replaced by 'asset', causing wrong output names and potential collisions.

## build/tools/lib/handoff_guard.mjs -- 2026-08-05T11:09:03.701Z

- **[high, line 29] race condition**: The grant file is updated with a non-atomic read-modify-write to usedTools, so concurrent guarded invocations can overwrite each other's consumption records.
  - Why: If two tools run concurrently, both read the same grant with usedTools before either writes; both pass the !usedTools.includes check, and the second fs.renameSync overwrites the first's update. This loses a usedTools marker, letting a consumed tool run again or allowing duplicate consumption within the same run.
- **[medium, line 17] fail-closed violation**: A missing or non-array usedTools field is defaulted to [] instead of failing the guard, so the 'not already consumed' check passes without valid data.
  - Why: If the grant file is malformed (e.g. "usedTools": null or the field is absent), the guard treats it as no tools used and authorizes a tool. Per the repo's fail-closed policy, an unreadable or invalid usage record should throw/block, not default to an empty list.

## build/tools/lambda_render.mjs -- 2026-08-05T11:09:08.668Z

_DeepSeek response was not valid JSON for build/tools/lambda_render.mjs_


## build/tools/lib/census_integrity.mjs -- 2026-08-05T11:09:35.660Z

- **[high, line 20] path traversal**: File paths in census fields (plan, providerPreflight, registry, contracts, manifestBindings[].file) are resolved with path.resolve(root, ...) but never checked to remain under root, so absolute paths or .. segments escape the census directory.
  - Why: A malicious or buggy census can set e.g. contracts: '/etc/hostname' and contractsSha256 to the SHA-256 of that system file; the verifier will read and hash the external file, the check passes, and the census is accepted although the required file is not in the bundle.

## build/tools/lib/production_ready.mjs -- 2026-08-05T11:09:58.116Z

- **[medium, line 5] path resolution**: When `root` is a relative path other than ".", `args[0]` is a relative script path while the child process's `cwd` is set to the same relative `root`; Node resolves the script path against the child cwd, so the path is double-prefixed (e.g. `subdir/subdir/...`) and the preflight script is not found.
  - Why: Calling `requireProductionReady('subdir')` from `/repo` builds `subdir/build/tools/preflight_documentary.mjs` and spawns with cwd `/repo/subdir`; Node looks for `/repo/subdir/subdir/build/tools/preflight_documentary.mjs`, which does not exist, so the gate always throws even though the preflight script exists.

## build/tools/lib/llm_rate_tracker.mjs -- 2026-08-05T11:10:04.827Z

_DeepSeek response was not valid JSON for build/tools/lib/llm_rate_tracker.mjs_


## build/tools/lib/render_fingerprint.mjs -- 2026-08-05T11:11:03.595Z

- **[medium, line 15] false positive**: A reference whose entire value is a query string (e.g. href="?page=2") produces an empty `clean` after splitting on `?`, so `path.resolve` returns the chapter directory and the isFile() check throws a false missing-input error.
  - Why: Any HTML anchor with a query-only href (common in pagination/filter links) triggers this path. The tool fails to distinguish a query-only URL from a local file path.
- **[medium, line 11] html parsing**: The regex scans the raw HTML string, so src/href/url() occurrences inside HTML comments or script text are treated as real references and checked for existence.
  - Why: A commented-out `<img src="missing.png">` or an inline script string containing `src='foo.js'` will cause the tool to throw `references missing local render input` even though the reference is not an actual render input.
- **[medium, line 11] missing dependency**: srcset and imagesrcset attributes are not matched by the regex, so responsive image variants referenced only there are omitted from the fingerprint.
  - Why: Changing a srcset image file would not alter the computed hash, so downstream caching or invalidation would not see the update. This is a real gap for any chapter using responsive images.
- **[low, line 11] regex incompleteness**: The url() pattern does not allow whitespace between `url(` and the URL, so valid CSS like `url( "foo.png" )` is not matched.
  - Why: If any inline style uses spaces inside url(), that file is not added to refs, so the fingerprint is incomplete and a change to it would be missed.
- **[low, line 16] path traversal**: The `file.startsWith(root+path.sep)` check is lexical and does not resolve symlinks, so a symlink inside the chapter directory pointing outside the root is accepted as a local render input.
  - Why: If the HTML references a symlink that points to a file outside the project root, the tool reads and hashes that external file, bypassing the escape check. This can leak existence/timing or cause unexpected errors.

## build/tools/lib/provider_essentiality.mjs -- 2026-08-05T11:11:28.190Z

_DeepSeek response was not valid JSON for build/tools/lib/provider_essentiality.mjs_


## build/tools/llm_draft_text.mjs -- 2026-08-05T11:11:45.949Z

- **[medium, line 93] unhandled edge case**: Doc consolidation prompt always instructs a cut 'down to' targetChars, even when the source is already shorter than or equal to the target.
  - Why: With the default --targetChars 150000, a 20k-char input produces a prompt saying 'Consolidate ... from 20000 characters down to approximately 150000 characters (a real cut...)' -- the model may unnecessarily delete substantive content even though no reduction is required.
- **[medium, line 117] missing validation**: The consolidation loop accepts any output satisfying current.length <= targetChars * 1.15 without checking that it is non-empty or actually shorter than the source.
  - Why: If the model returns an empty string, 0 <= targetChars*1.15 is true, so an empty draft is written and reported as success; if the model returns 170k chars for a 160k source with a 150k target, 170k <= 172.5k also passes, so an expanded non-consolidation is treated as a successful consolidation.
- **[low, line 82] input validation**: --targetChars is parsed with Number() without validation, so a missing or non-numeric value yields NaN.
  - Why: Running with '--targetChars' (no value) or '--targetChars abc' makes targetChars NaN; the size comparisons in the loop become false, the prompts contain 'NaN characters', and the final log prints 'target NaN' after wasting all three passes.

## build/tools/refresh_provider_docs.mjs -- 2026-08-05T11:13:26.942Z

- **[high, line 27] self-locking refresh / circular dependency**: refresh_provider_docs runs preflight_media_sources.mjs before stamping reviewedAt, while the tool's own comments say preflight checks provider_docs_audit.json's staleness. When the audit is stale, preflight fails, so the refresh cannot ever update the timestamp it exists to refresh.
  - Why: A missed or failed weekly run leaves reviewedAt older than preflight's freshness gate; the next invocation fails in the preflight staleness check before reaching stampFreshness, permanently blocking recovery unless a human edits the audit file manually.
- **[medium, line 22] cwd-dependent paths**: ROOT is taken from process.cwd(), so DOCS_AUDIT and PROBE_SCRIPT resolve relative to the invocation directory rather than the repository root.
  - Why: Running e.g. `node /repo/build/tools/refresh_provider_docs.mjs` from any other working directory makes the two paths point to nonexistent files, causing the refresh to fail despite the script's direct-execution guard allowing absolute paths from any cwd.
- **[low, line 16] dead code**: `fs` is imported from node:fs but never used anywhere in this module.
  - Why: The import is unnecessary and should be removed; no functional impact.
- **[low, line 28] error diagnostics**: The failure branch only checks result.status and prints stdout/stderr, ignoring spawnSync's result.error field.
  - Why: If PROBE_SCRIPT is missing, the child is killed, or it times out, status is null and stdout/stderr are empty; the thrown error misleadingly blames a failing provider and hides the actual spawn error.
- **[low, line 27] maxBuffer risk**: spawnSync is called without a maxBuffer, so the default 1 MiB per stream cap can abort the refresh on large live-probe output.
  - Why: A preflight report larger than 1 MiB, possible when probing 22 providers, makes spawnSync set error ERR_CHILD_PROCESS_STDIO_MAXBUFFER, causing the refresh to fail even though all probes succeeded.

## build/tools/register_generated_media.mjs -- 2026-08-05T11:13:33.937Z

- **[high, line 19] correctness / silent data loss**: Manifest entry lookup matches by name OR file path, so a matching name with a different file causes the wrong artifact to be registered.
  - Why: Given a plan item with manifestName 'hero' and file 'output/hero.png' while the manifest row for 'hero' still has file 'output/hero_old.png', the find succeeds on name, and the tool hashes/registers hero_old.png and rewrites entry.file to hero_old.png, silently ignoring the planned hero.png.
- **[high, line 19] fail-open gate check**: Numeric policy checks silently pass when configuration values are non-numeric or absent because NaN/undefined comparisons evaluate false.
  - Why: With minimumPromptCharacters set to a non-numeric string such as '8O', Number('8O') is NaN and 'length < NaN' is false, so the prompt requirement is not enforced; similarly a missing minimumLandscapeWidth makes 'width < undefined' false, allowing undersized images to be registered.
- **[medium, line 19] security / prototype pollution**: Generation-route approval uses policy.routes?.[entry.generationRoute], which is true for inherited Object.prototype keys, so unapproved routes are accepted.
  - Why: A manifest entry with generationRoute set to 'toString' or 'constructor' makes the expression truthy without being listed in generated_image_profile.json, bypassing the approved-route requirement.
- **[low, line 11] security / path traversal via symlink**: The inside() guard resolves paths lexically but does not resolve symlinks, so a symlink inside ROOT can bypass the escape check.
  - Why: If assets/generated/link.png is a symlink to /etc/secret.png, path.resolve keeps it under ROOT and the subsequent fs.existsSync/sharp/readFileSync operations follow the link to read outside the project.

## build/tools/register_generated_image.mjs -- 2026-08-05T11:13:40.385Z

- **[medium, line 24] file-type mismatch**: The destination extension is taken from the input file's path rather than the validated image format, and the manifest entry does not record the actual format, so a renamed or mismatched image is registered with a misleading or non-image extension.
  - Why: If a user passes --file reconstruction.jpg for a file that is actually PNG (or a file named .bin containing PNG data), sharp accepts it as format png, but the copied dest gets .jpg/.bin; downstream tools that rely on the extension or the manifest to determine media type will misidentify or fail to process the asset, and the manifest lacks a format field to recover.
- **[low, line 13] argument validation**: The CLI argument values are resolved with path.resolve before checking that they were provided, so a missing value for a trailing flag throws a TypeError before the intended usage error is shown.
  - Why: Running the tool with --file but no value makes value('--file') return undefined, and path.resolve(ROOT, undefined) throws 'Path must be a string' rather than the Usage error at line 15.
- **[medium, line 30] race condition**: The generated_image_manifest.json is updated via a read-modify-write without any file locking or atomic guard, allowing concurrent registrations to lose entries.
  - Why: If two invocations run at the same time for different beats, both read the original manifest, each filters/pushes its own entry, and the second write overwrites the first, silently dropping one of the registered assets from the manifest.

## build/tools/stage_status.mjs -- 2026-08-05T11:14:16.305Z

- **[medium, line 22] fail-open gate status**: The gate-pin reporting block is fail-open: missing gate_manifest.json is skipped by the existsSync guard, and a malformed/unreadable manifest or unreadable AGENTS.md is swallowed by the empty catch, so the script exits 0 without printing any drift warning.
  - Why: If gate_manifest.json is truncated by an interrupted write, or AGENTS.md cannot be read, stage_status produces no gate-pin output at session start. The session can then read a stale/edited AGENTS.md into context with no visible indication, contrary to the tool's stated purpose and to the repo's fail-closed rule that a check which cannot evaluate its input must throw/fail rather than silently skip.

## build/tools/snapshot_regression.mjs -- 2026-08-05T11:14:17.811Z

- **[high, line 115] fail-open**: The script exits 0 when all beats are errors or when no targets are resolved; only DRIFT results trigger a non-zero exit code.
  - Why: If `hyperframes snapshot` fails for every beat, or `CHAPTERS_DIR` is missing/contains no body chapters, results hold only `error` entries or are empty, and the success branch prints 'no unexpected drift' and leaves exit code 0, so a regression check can pass without verifying any frame.
- **[medium, line 98] baseline auto-accept**: A normal comparison run without `--accept` silently writes a baseline for any beat whose baseline file is missing and counts it as checked.
  - Why: When a new body chapter appears or the baseline directory is empty, `!fs.existsSync(baselineFile)` causes the current frame to be written as the new baseline and `continue`, so the run does not compare that beat; the summary still reports it as 'checked' and the baseline is changed without explicit accept.
- **[medium, line 28] duplicated constant**: MAD_THRESHOLD is hardcoded to 6, duplicating audit_all.mjs's NEAR-DUPE threshold instead of importing it from a shared lib.
  - Why: Per house rule, constants duplicated across files are a real bug class: if one threshold is adjusted in the future, the other will silently diverge and the snapshot gate will no longer match the NEAR-DUPE gate it claims to mirror.
- **[low, line 58] sampling off-by-one**: The body-chapter sampling loop picks the first three chapters when there are 4 or 5 body chapters, not an evenly-spread sample.
  - Why: `Math.floor(body.length / MAX_TARGETS)` equals 1 for lengths 4 and 5, so the loop produces indices [0,1,2] and the final chapter(s) are never selected for regression checking, contradicting the 'evenly-spread' design and leaving drift in those chapters undetected.

## build/tools/sync_suite.mjs -- 2026-08-05T11:15:05.959Z

- **[medium, line 14] duplicated constant**: CANONICAL is hardcoded here and duplicated as CANONICAL_ROOT in build/tools/media_library.mjs (per the comment) instead of being imported from lib/.
  - Why: If the TQP hyper folder is renamed or moved, one copy can be updated while the other is missed, causing sync/preflight and the media library to point at different roots; cross-file constant drift is a known bug class in this repo.

## build/tools/verify_final_media.mjs -- 2026-08-05T11:16:25.808Z

- **[high, line 29] fail-open validation**: Duration check fails open when concat manifest lacks `totalExpectedSeconds`; `Number(undefined)` is `NaN` and `NaN > 0.75` is false, so no error is thrown.
  - Why: If `concat_manifest_${EP}.json` is malformed or an old manifest omits `totalExpectedSeconds`, the final media is accepted without comparing its duration to the locked timeline, allowing a wrong-length final to be marked valid.
- **[high, line 30] fail-open validation**: Staleness check fails open when manifest lacks `createdAtMs`; `manifest.createdAtMs || 0` defaults to 0, so any file with `mtimeMs >= 0` passes.
  - Why: If `createdAtMs` is absent from the concat manifest, a pre-existing final MP4 that predates the current concat run will pass the 'final predates this concat manifest' check, so a stale final can be verified for the current run.
- **[medium, line 31] inefficient file hashing**: `sha256()` reads the entire final MP4 into memory with `fs.readFileSync`; final videos can be multi-gigabyte and this can exhaust build-agent memory.
  - Why: When verifying a real episode's final media, the synchronous whole-file read buffers the complete video in Node's heap, causing high memory usage or an OOM crash before the pass file is written.

## build/tools/wm_login.mjs -- 2026-08-05T11:16:30.106Z

- **[high, line 41] secret leakage (command-line password)**: The password is accepted via the --pass command-line argument, exposing it in the process list and shell history.
  - Why: On a multi-user system, while the command runs, other local users can read /proc/<pid>/cmdline and capture the password; shell history also persists it. A hidden TTY prompt would avoid this exposure.
- **[medium, line 35] unvalidated API response**: The refresh path (and the login path at lines 52-56) writes j.access_token/j.refresh_token to .env without checking that the expected fields exist, so a malformed 200 response is stored as the literal string 'undefined' and success is reported.
  - Why: If the auth endpoint returns a 200 with an error/HTML/unexpected body, wm_login.mjs silently corrupts .env with WIKIMEDIA_ACCESS_TOKEN=undefined, breaking all subsequent authenticated tooling. Fail-closed behavior requires validating that the token fields are non-empty strings before writing.
- **[low, line 12] working-directory assumption**: ROOT and envPath are derived from process.cwd(), so the script reads/writes ./.env relative to the caller's current directory rather than the repository root.
  - Why: Running the tool from a subdirectory or via an absolute path (e.g., node /repo/build/tools/wm_login.mjs --refresh) targets the wrong .env or crashes with ENOENT, so the refreshed token is written where sync_suite will not consume it.
- **[low, line 25] unhandled missing file**: When --refresh is run before a .env exists, fs.readFileSync throws an uncaught ENOENT stack trace instead of the intended friendly 'no refresh token' message.
  - Why: A first-time user who runs the refresh command before logging in gets a confusing raw crash rather than the script's own guidance, making the failure mode unclear (though it does fail closed).

## build/tools/verify_transcript_sync.mjs -- 2026-08-05T11:16:40.725Z

- **[high, line 95] fail-open on missing storyboard beats**: If an ITEM has no matching beat group (or final.json has no beats), the storyboard cross-check silently continues instead of failing, so a missing/corrupt storyboard passes the gate.
  - Why: When build/storyboard/final.json exists but omits an item's beats or has an empty beats array, groups.get(it.n) is undefined/null; the continue at line 95 skips the check and the tool prints 'storyboard beats consistent' despite no verification.
- **[high, line 62] NaN comparison on missing announce/timeline**: Missing or non-numeric announce (or timelineStartSec at line 97) produces NaN from Math.abs(Number(...)-...), and since NaN > tolerance is false, the item is treated as in sync.
  - Why: If data.mjs has an ITEMS entry without announce, or final.json beat without timelineStartSec, drift becomes NaN and the check passes, allowing malformed producer output through a supposedly fail-closed gate.
- **[medium, line 79] hook beats never cross-checked**: The storyboard grouping only recognizes item and safe beat-id prefixes, never hook, despite the header saying item/hook/safe groups are checked.
  - Why: A hook beat whose timelineStartSec drifts from the transcript would not be added to groups, so the ITEMS loop cannot compare it; the gate reports ok while hook footage is desynced.
- **[low, line 40] dead code**: durationSec is destructured from loadWords but never used.
  - Why: Unused variable; no functional impact but dead code that should be removed.

## build/tools/verify_narration_review.mjs -- 2026-08-05T11:16:52.066Z

- **[high, line 1] review/manifest linkage missing**: The tool never verifies that review.json was written for the same producer run as the manifest; it only checks the manifest's producerRunId is different from the current STAGE_RUN_ID.
  - Why: If a stale or unrelated review.json (from another episode/run) is passed with the current manifest, all scorecard and notes checks can still pass and the wrong narration is approved, defeating the independent review gate.
- **[medium, line 1] attestation hash mismatch**: The attestation's manifestSha256 is computed before the manifest is rewritten with status/reviewAttestation/reviewerRunId, so the hash no longer matches the file on disk afterward.
  - Why: A downstream verifier recomputing sha256 of manifestFile will get a different value from manifestSha256, and the original reviewed manifest content has been overwritten, so the attestation cannot be verified from the filesystem.
- **[medium, line 1] path traversal**: manifest.file is used with path.resolve without a containment check, allowing absolute or ../ paths to reference files outside ROOT.
  - Why: A malicious or tampered manifest with file set to /etc/passwd or ../../secret will cause sha256File to read that arbitrary file and record its hash in the attestation, leaking existence/known-content info beyond the project tree.
- **[low, line 1] missing argument validation**: The usage check treats missing --manifest/--review as ROOT because value() returns '' and path.resolve(ROOT,'') is ROOT, which exists and passes the existsSync guard.
  - Why: Running with no value for a required flag (e.g., --manifest at the end of argv) skips the intended Usage error and then fails with a confusing EISDIR from readJson(ROOT) instead.

## build/tools/verify_sfx_review.mjs -- 2026-08-05T11:16:58.142Z

- **[high, line 1] attestation hash mismatch**: manifestSha256 is computed before the manifest is mutated and written, so the attestation stores a hash that does not correspond to the final manifest file.
  - Why: The script calls sha256File(manifestFile), writes the attestation, then sets cue.status/reviewAttestation/reviewerRunId and writeJson(manifestFile, manifest). Any verifier comparing the current manifest file's SHA-256 to attestation.manifestSha256 will fail even without tampering.
- **[medium, line 1] invalid cue file path accepted**: cue.file is only checked for existence after path.resolve(ROOT, cue.file), so empty strings (which resolve to ROOT), directories, and paths outside the allowed audio directory pass the existence check.
  - Why: A manifest with cue.file='' or '../../../../etc/passwd' passes if the resolved path exists. Downstream consumers that open the approved path would receive a directory or arbitrary file; the reviewer should require a non-empty, contained file path.
- **[low, line 1] missing --review not caught**: The required-file check fails to detect an omitted --review because path.resolve(ROOT, '') returns ROOT, which exists, so the script later attempts to JSON-parse the working directory.
  - Why: Running without --review (or with an empty value) does not produce the intended usage error; it throws an opaque EISDIR from readJson. Still fails, but with a cryptic message instead of a clear usage message.

## build/tools/credentials_status.mjs -- 2026-08-05T11:21:06.715Z

- **[medium, line 14] incorrect status logic**: pendingProvider is selected without checking whether the key is also required by an enabled provider, so a missing key that is needed by an enabled provider is reported as PENDING instead of MISSING.
  - Why: If a disabled provider lists key X and an enabled provider also lists X, and X is absent from the environment, the status shows PENDING because pendingProvider is truthy, even though the enabled provider requires the key. This misleads the user into thinking the key is not yet required when it is actually missing for an active provider.

## build/tools/audit_visual.mjs -- 2026-08-05T11:21:17.687Z

- **[high, line 90] fail-closed violation**: Card types missing from audit_contrast.json are skipped (unmapped.add(type); continue) and only cause a FAIL if ALL card types are missing; if any card type is mapped and checked, unmapped types are silently unchecked and the chapter can still PASS.
  - Why: If a chapter contains two card types, one with a CONTRAST entry and one without, the unmapped type is never sampled, 'sampled=N/total' shows the count, but the fails array has no entry for it. The gate then reports PASS for that chapter, violating the stated fail-closed principle that an unverifiable element must fail.
- **[medium, line 108] logic inconsistency**: For broll-caption, the comment says 'treat as a warning until the sampler tracks the real per-cue box', but the code pushes the message into 'fails' (making the gate FAIL) rather than 'warns'.
  - Why: A broll-caption whose fixed sampling rect misses the actual text box (overlapping raw B-roll) will produce a low ratio and trigger a hard failure, even though the reviewer's own comment indicates it should be a warning pending a better sampler. This causes false negatives in the QA pipeline.
- **[medium, line 117] path traversal**: The card id from data-card-id is used directly in path.join(chaptersDir, ch.id, `.qa-frame-${c.id}.png`) without sanitization, allowing a malicious id like '../../etc/passwd' to write/delete files outside the chapter directory.
  - Why: If the HTML input is attacker-controlled (e.g., a compromised producer), a crafted data-card-id can cause ffmpeg to write a PNG to an arbitrary path, or fs.unlinkSync to delete a arbitrary file (via the final path). Though this is a local QA tool, it still violates least privilege and could be exploited in a supply-chain attack.

## build/tools/audit_css_risk.mjs -- 2026-08-05T11:21:19.151Z

_DeepSeek response was not valid JSON for build/tools/audit_css_risk.mjs_


## build/tools/author_library_review.mjs -- 2026-08-05T11:21:25.358Z

- **[medium, line 56] exit code logic**: Tool exits 0 when some items need manual review but at least one item was auto-authored, so incomplete reviews are reported as success.
  - Why: If an episode has a mix of zero-candidate items (auto-authored) and items with real candidates or missing inventory (manual), the tool writes the auto items, prints a warning to stderr, but returns exit code 0. A CI step that only checks exit code would pass, but verify_library_review.mjs will later fail because the review is incomplete, causing a late and less clear failure.

## build/tools/briefing.mjs -- 2026-08-05T11:21:25.426Z

- **[medium, line 155] silent failure**: The write of the briefing acknowledgment file is wrapped in a try-catch that swallows all errors, so a failed write (e.g., read-only filesystem, missing build directory) goes undetected and the tool still exits successfully.
  - Why: If build/ is not writable or writeFileSync throws for any reason, briefing_ack.json is not created, yet the script prints a success message. Downstream stages (S08+) that rely on this stamp to verify the briefing ran will either falsely conclude it ran or report a confusing missing-evidence state without the actual cause.
- **[low, line 16] silent truncation**: The list() helper silently truncates directory listings to a fixed max (default 60, and 40 for skill specs) without any indication that items were omitted.
  - Why: If an inventory directory (e.g., assets/history) contains more than 60 matching files, the briefing output omits the tail of the list. The tool's stated purpose is to surface all reusable assets so nothing is under-utilized, so silently hiding entries can cause storyboarders to miss existing material and needlessly re-fetch or underuse it.

## build/tools/audit_crossref.mjs -- 2026-08-05T11:21:26.663Z

- **[high, line 63] normalization mismatch**: On-screen stat value is compared verbatim to the normalized source-number set, so a stat stored with thousands separators (e.g., '1,600') will fail even if the script/transcript contains '1,600' (which gets normalized to '1600').
  - Why: If data.mjs stores a stat as a formatted string like '1,600' while script/transcript have '1,600', the check will incorrectly flag it as unverified.
- **[medium, line 66] undefined index in error message**: The error message uses `it.n` which is not defined on the item object; the correct index is the loop variable. This produces `ITEMS[undefined]`, making the log unhelpful.
  - Why: When a stat fails, the user sees `ITEMS[undefined].stat.value` instead of `ITEMS[3]`, so they cannot quickly identify which item needs fixing.
- **[medium, line 55] silent pass on missing ITEMS**: If data.mjs does not export ITEMS, the destructuring default `= []` makes the loop skip all checks, so the tool reports success even though no stats were examined.
  - Why: A malformed build/data.mjs without an ITEMS array will not be caught; the audit will print 'All 0 on-screen stat(s) trace' and exit 0, hiding a data integrity problem.

## build/tools/audit_gate_security.mjs -- 2026-08-05T11:21:39.836Z

- **[high, line 101] audit bypass**: The targetPattern regex only captures the first token after node/python, missing interpreter flags or ./ prefixes, so untracked build targets can evade detection.
  - Why: A package.json script like "node --experimental-xyz build/foo.mjs" matches node but captures '--experimental-xyz' as target, which is skipped (not starting with build/), so build/foo.mjs is never checked.
- **[high, line 117] audit bypass**: The reset check's regex to extract buildTargets requires the literal 'const buildTargets=[' syntax; any variation bypasses the gate_manifest.json deletion check.
  - Why: If reset_episode.mjs declares the array as 'let buildTargets=[' or uses a different structure, the regex won't match and the deletion of gate_manifest.json will not be flagged.
- **[medium, line 114] audit bypass**: The production mode anti-pattern regex requires the exact reason string 'mode declaration'; changing the string evades detection of a direct pinGateManifest call.
  - Why: A mode declaration that calls pinGateManifest() with a different reason (e.g., 'update mode') does not match the regex, so the audit fails to flag a gate baseline replacement.

## build/tools/audit_sequence.mjs -- 2026-08-05T11:21:40.375Z

- **[high, line 78] warning-to-hard-error**: Same-location-keyword adjacency check pushes to `errs` instead of `warns`, causing an intended WARN to be treated as a hard failure.
  - Why: When adjacent beats share a location keyword and lack a substantive sequenceContinuity.reason, the script exits with code 1 and prints a SEQUENCE FAIL, blocking the pipeline lock unexpectedly. The design doc and the WARN comment state this should be a non-fatal warning.
- **[high, line 86] warning-to-hard-error**: Same-creator adjacency check pushes to `errs` instead of `warns`, causing an intended WARN to be treated as a hard failure.
  - Why: When adjacent clips come from the same stock creator and lack a substantive sequenceContinuity.reason, the script exits with code 1 and prints a SEQUENCE FAIL, blocking the pipeline lock unexpectedly. This also leaves the `warns` array permanently empty, so the warning-printing code never executes.

## build/tools/compile_storyboard.mjs -- 2026-08-05T11:21:43.339Z

- **[medium, line 13] race condition**: The atomic write uses a temp file name derived only from the target file and process PID, which can collide with a stale temp file left by a previous crashed run after PID reuse.
  - Why: If a prior run is killed after writeFileSync but before renameSync, the temp file (e.g., storyboard_compiled.json.1234.tmp) remains. On a later run, the OS may reuse the same PID, and writeFileSync with flag 'wx' will throw EEXIST because the temp file already exists. This causes the compiler to crash with an unhandled exception instead of failing cleanly, and the output is not produced.

## build/tools/audit_render_signature.mjs -- 2026-08-05T11:21:49.668Z

- **[medium, line 113] missing render detection**: The accent-budget section never verifies that at least one chapter HTML was found, so an empty chaptersDir silently passes the accent budget check.
  - Why: If chaptersDir exists but contains no subdirectories with index.html (e.g., a stale or wrong path), counts remain 0 and the check passes vacuously, masking a missing render and defeating the audit's purpose.
- **[low, line 53] invalid duration not checked**: durOf only rejects non-finite durations, not negative ones. A negative duration (timelineEndSec < timelineStartSec) is finite and thus passes, potentially allowing invalid storyboard data to satisfy the pacing ceilings.
  - Why: If a beat has timelineEndSec less than timelineStartSec, the computed duration is negative. It is not caught by the Number.isFinite check, and a negative median is below the body ceiling, so the violation silently passes instead of failing loud.

## build/tools/audit_readability.mjs -- 2026-08-05T11:22:00.481Z

- **[high, line 58] incorrect type extraction**: The type extraction regex matches an inner div with a generic class (e.g., 'content' or 'stats') instead of the type class on the outer 'card' div, causing readable card types to be misclassified as non-readable. Both audit gates then skip these cards, so text-dense or overlapping cards can silently pass.
  - Why: For a typical card structure like <div class="card statc"><div class="stats">...</div></div>, the regex captures 'stats' as the type. 'stats' is not in DEFAULT_READABLE (or the GEO override), so the card is excluded from the readable list and is never checked for dwell time or simultaneous overlap, allowing violations to go unreported.
- **[medium, line 23] logic duplication**: READ_CPS, READ_PAD, READ_FLOOR, and the readHold() function are duplicated from build/gen.mjs instead of being imported from lib/, creating a drift risk between the producer and this auditor.
  - Why: If the producer's readHold() is adjusted (e.g., to change reading speed or padding), this audit tool will still use the old constants, producing incorrect dwell-time results. The comment even states they 'must stay in sync' but duplicates them rather than sharing a single source of truth.

## build/tools/deepseek_sweep.mjs -- 2026-08-05T11:22:00.677Z

- **[high, line 196] Unhandled file read error**: reviewOneFile reads the file at line 196 outside the try block, so a filesystem error (permissions, deletion) aborts the entire sweep instead of skipping that file.
  - Why: If a file in build/tools is deleted or becomes unreadable between listing and reading, fs.readFileSync throws an uncaught exception that propagates through the worker and rejects the entire Promise.all, halting all remaining reviews. This can happen in practice if a file is removed by another process or has restrictive permissions.
- **[medium, line 248] Stale mirror file**: FINDINGS_JSON is written once at startup but never updated after each review, so it becomes stale and misleads any consumer expecting the current state.
  - Why: The script writes the initial state to FINDINGS_JSON (line 248) but only updates STATE_FILE afterward. Any tooling that reads FINDINGS_JSON will see the pre-sweep state indefinitely, losing all findings and cache info added during the run.
- **[low, line 148] null line becomes 0**: parseFindings converts missing/null line numbers to 0 via Number(null), so findings with no line are reported as line 0.
  - Why: When the model omits the line field (or sends null), Number(f.line) is 0, which passes Number.isFinite and becomes the reported line. This creates a false line number that could mislead reviewers into thinking the defect is at file start.

## build/tools/episode_metrics.mjs -- 2026-08-05T11:22:01.457Z

- **[high, line 21] Duplicate counting**: stageMetrics() combines journal.history and journal.lastCompleted without deduplication, so the same run may be counted twice.
  - Why: If lastCompleted is also present in history (common when journal.history holds all completed runs), attempts.length is inflated, retryCount becomes attempts.length-1, and completed/failed counts double-count that run, skewing every per-stage metric.
- **[high, line 65] Cross-episode contamination**: sourcingBreakdown() reads history_manifest.json as-is and never filters by episode, so metrics for the current episode include assets from all prior episodes.
  - Why: history_manifest.json is an append-only global history of applied assets. When episode_metrics runs for a later episode, totalAssets, byTier, byProvider, and realBrandFootageShare() all count assets from every earlier episode, making per-episode comparisons meaningless and inflating numbers.
- **[medium, line 41] Incorrect ordering**: lastStatus and lastAgent are taken from attempts[attempts.length-1], but the order of attempts is not guaranteed to be chronological.
  - Why: runs is built as history then lastCompleted then active (Object.values); if active entries are appended after history or if history is not time-sorted, the last element may be an older run, causing the reported 'last' status/agent to be misleading.

## build/tools/audit_content_dupe.mjs -- 2026-08-05T11:22:02.034Z

- **[high, line 78] JSON output pollution**: When --json is used, the tool still prints human-readable progress and summary lines to stdout, so the output is not valid JSON and breaks programmatic consumption.
  - Why: A consumer parsing stdout expects pure JSON; the extra lines before the JSON cause a parse error.
- **[medium, line 43] Incorrect card type extraction**: The type regex captures the first nested div's class inside the card container rather than the card's own class, so multi-class cards (e.g. 'card stepchip') yield the wrong type, breaking chrome filtering and misleading reports.
  - Why: A chrome element with a non-matching id but a type like 'bug' will be misclassified and can produce false duplicate clashes.
- **[low, line 11] Overlap epsilon vs very short cards**: Cards with duration < 0.02s are treated as non-overlapping even when coincident, so duplicate content on very short overlays is missed.
  - Why: If two cards have duration 0.01s and the same start time, the overlap condition becomes false, so they are not checked.

## build/tools/audit_text.mjs -- 2026-08-05T11:22:05.800Z

- **[high, line 39] HTML entity decoding**: visibleText() replaces all named HTML entities (e.g., &auml;) with a space, splitting words that use entities for accented letters, and leaves numeric entities untouched, causing false-positive spellcheck failures.
  - Why: A chapter containing &uuml;ber for 'über' becomes ' ber' after replacement; the tokenizer then sees 'ber' alone, which is unknown, so the tool fails on correct text.

## build/tools/gemini_key_status.mjs -- 2026-08-05T11:22:06.767Z

- **[medium, line 54] logic error**: Flag condition checks rpdPct >= 90 before rpdPct >= 100, so an over-limit key is reported as 'near RPD ceiling' instead of '** OVER RPD'.
  - Why: When withinDay.length / rpd > 1, rpdPct becomes >100; the first condition catches it and prints 'near RPD ceiling', so the '** OVER RPD' message is never reached.

## build/tools/cutout.mjs -- 2026-08-05T11:22:07.009Z

- **[high, line 145] crash on empty file list**: Script crashes if the processed `files` array is empty (e.g., an input directory contains no matching images).
  - Why: When all inputs are directories that yield no files matching the extension filter, `files` remains empty. Then `path.dirname(files[0])` throws a TypeError because `files[0]` is undefined, aborting the entire run instead of producing a report.
- **[medium, line 112] output filename collision / silent overwrite**: Output filenames derived via `slug` (or `--keep-name` with common names) are not checked for uniqueness, so different inputs can map to the same output path and overwrite each other.
  - Why: For example, `foo bar.png` and `foo-bar.png` both generate `foo_bar.png`. When processing multiple inputs, the later file silently overwrites the earlier cutout, losing work. Even with `--keep-name`, files with identical basenames from different directories copied into a shared `--outdir` collide. No collision detection or uniquification is performed.

## build/tools/audit_prose.mjs -- 2026-08-05T11:22:13.649Z

_DeepSeek response was not valid JSON for build/tools/audit_prose.mjs_


## build/tools/generate_image_ai33.mjs -- 2026-08-05T11:22:14.868Z

- **[high, line 31] incorrect model selection**: Model lookup uses .find() and returns the first regex match without checking for ambiguity, so if multiple GPT Image 2 models exist, the wrong one may be chosen.
  - Why: When the API returns multiple models matching the regex (e.g., gpt-image-2 and gpt-image-2-beta), the code silently picks the first, potentially generating images with an unintended model and no error.

## build/tools/fetch_entity_inventory.mjs -- 2026-08-05T11:22:15.311Z

- **[high, line 47] fail-open preflight expiry**: Preflight expiry check uses 'Date.now() >= Date.parse(preflight.expiresAt)' which fails open when expiresAt is missing or malformed (Date.parse returns NaN and the comparison is false), allowing an expired/invalid preflight to pass.
  - Why: If the preflight file is corrupted or hand-edited so expiresAt is absent or not a date string, Date.parse returns NaN, the condition evaluates to false, and the tool proceeds without a valid preflight stamp, defeating the required fail-closed behavior.
- **[low, line 15] dead import**: Unused import 'crypto' from 'node:crypto' remains in the file.
  - Why: The crypto module is never used; it is dead code that should be removed to avoid confusion and keep the module clean.

## build/tools/author_grocery_media_plan.mjs -- 2026-08-05T11:22:19.327Z

- **[high, line 76] crash on short section**: splitSection assumes the loop always runs, but a section shorter than 0.05 seconds produces zero rows, then rows.at(-1) throws TypeError.
  - Why: If two adjacent cues resolve to timestamps closer than 0.05s (e.g., a narrator speaks a single short word), the while condition cursor < end - 0.05 is false from the start, rows stays empty, and rows.at(-1) crashes the tool.
- **[low, line 142] dead code / missing feature**: The brand-logo mediaType branch in shotClass is unreachable—shotClass never returns that mediaType—so searchTerms and related brand-logo fields are dead code, and the plan never contains brand-logo items.
  - Why: Although the plan intro promises 'short brand identifiers', no shot is ever assigned mediaType 'brand-logo', so the entire brand-logo code path (including the domain/brandName fields) never executes, and the final plan has no brand-logo allocations.

## build/tools/audit_all.mjs -- 2026-08-05T11:22:19.736Z

- **[high, line 240] cross-platform bug**: FFPROBE_PATH is hardcoded to a Windows-specific path (node_modules/ffprobe-static/bin/win32/.../ffprobe.exe).
  - Why: On Linux/macOS, this path does not exist, so execFileSync throws, probe() returns null, and the LOOP-VISIBILITY gate fails every item, making the audit always fail on non-Windows platforms.
- **[medium, line 469] incomplete validation**: RENDER-PLAN off-canvas check only fires if e.rect exists, but does not verify that rect.x, rect.y, rect.w, rect.h are all present.
  - Why: An element with an incomplete rect (e.g., only x and y) will skip the bounds check silently, allowing off-canvas elements to pass the gate.
- **[medium, line 708] dead code / misleading behavior**: The --strict flag is never used except for a console.error line that claims it exits 1 on ANY FAIL, but the exit code is already determined by process.exit(ok ? 0 : 1).
  - Why: Operators relying on --strict to change exit behavior will be misled; the flag has no actual effect, and the line is dead code that implies behavior it does not implement.
- **[low, line 569] resource leak**: In the NEAR-DUPE gate, if sharp fails after ffmpeg creates a temporary frame file, the temp file is not cleaned up.
  - Why: Repeated failed probe attempts (e.g., malformed video) will leave accumulating .neardupe.png files on disk, wasting space and potentially causing errors in subsequent runs.

## build/tools/audit_semantic_frames.mjs -- 2026-08-05T11:22:22.160Z

- **[high, line 197] incorrect chapter selection**: When a beat's midpoint falls before the first chapter's start time, the code falls back to the last chapter instead of the first, extracting the frame from the wrong chapter's render.mp4.
  - Why: If the first chapter starts at a later time (e.g., 5s) and a beat window's midpoint is 2s, chapters.find returns undefined and the fallback picks chapters[chapters.length-1]. The ffmpeg invocation then uses that chapter's render.mp4 with a seek time (mid - ch.start) that may be negative or out of range, yielding a frame that does not correspond to the beat's intended moment. Since --verify only checks the frame file's existence and hash, a wrong frame can pass QA.
- **[high, line 86] producer/reviewer independence bypass**: The producerRunId/reviewerRunId independence check only fails when producerRunId is truthy and equal to reviewerRunId. If producerRunId is empty (e.g., extraction run without STAGE_RUN_ID), the check passes even if a different reviewerRunId is supplied, allowing a hand-authored pass to bypass the required separate stage-run enforcement.
  - Why: An operator can extract frames without setting STAGE_RUN_ID, producing a sheet with producerRunId="". Later, a reviewer provides any non-empty reviewerRunId in semantic_qa_pass.json; the condition `sheet.producerRunId && reviewerRunId === sheet.producerRunId` is false (since producerRunId is falsy), so no error is raised. This defeats the anti-rubber-stamp control meant to ensure the review runs in a different, independently launched stage.

## build/tools/audit_layout.mjs -- 2026-08-05T11:22:22.397Z

- **[high] dead code / unimplemented gate**: Asset utilization gate computes `unused` assets but never checks it, so declared assets are never required to appear in the timeline.
  - Why: The `unused` array is populated but never used to push a FAIL. An asset declared in data.mjs but absent from the HTML will silently pass, defeating the purpose of Gate 2C.
- **[high] dead code / unimplemented gate**: Full-frame/primary b-roll overlap gate collects overlaps into `brollOverlaps` but never checks it, so overlapping windows are never failed.
  - Why: The code pushes overlap messages into `brollOverlaps` but has no subsequent check to add a FAIL. The comment claims this is a hard fail, but it is never enforced, allowing the exact EP021 defect to slip through.
- **[low] inconsistent binary path**: Cutout check (Gate 2K) uses hardcoded 'ffprobe' and 'ffmpeg' instead of FFPROBE_PATH, inconsistent with the rest of the tool and potentially failing to run in custom environments.
  - Why: If FFPROBE_PATH is customized or ffprobe/ffmpeg are not on PATH, the cutout check will warn (not fail) and fail to verify alpha/transparency, silently degrading the gate.

## build/tools/analyze_reference_videos.mjs -- 2026-08-05T11:22:31.472Z

- **[high, line 56] Incorrect timestamps**: Scene cut timestamps are offset by adding window.start to the pts_time from ffmpeg's showinfo when -ss is used as an input option, but ffmpeg reports absolute PTS in that case.
  - Why: For a window starting at 30s, a real cut at 30.5s becomes 60.5s, so it is excluded from first60Cuts and misaligned with audio onsets, corrupting sampledCutTimestampsSeconds, hookCuts, syncedCuts and all derived edit metrics.
- **[medium, line 48] Redundant sampling for short videos**: For videos shorter than 60 seconds, the distributed sampling windows all collapse to start=0 because Math.max(0,Math.min(duration-60,duration*fraction)) becomes 0 for all fractions.
  - Why: A 30-second video gets five windows that all start at 0, each producing identical cut lists; cuts.length is inflated ~5x and sampledSeconds is inflated to about 210, leading to incorrect sampledCuts, estimatedCuts and shot length statistics.
- **[medium, line 82] Overview frame ordering**: Overview frame files are named using the count of successfully written frames instead of the frame index, so the tile contact sheet is assembled out of order when any frame extraction fails.
  - Why: If extraction for frameIndex=0 fails but frameIndex=1 succeeds, it is written as frame-000.jpg, and frameIndex=2 fails while frameIndex=3 succeeds as frame-001.jpg; the tile command then displays timestamps out of order, producing a misleading overview.

## build/tools/ec2_render.mjs -- 2026-08-05T11:22:34.849Z

- **[high, line 120] correctness**: UserData script runs `npm ci` despite the comment explicitly stating 'npm install, not npm ci' because lock file drift causes npm ci to fail on the Linux worker.
  - Why: If the lock file has platform-dependent optional dependencies (as documented), `npm ci` will fail with an error, the trap will write FAIL, and the render will be reported as failed, wasting a Spot instance and time.
- **[medium, line 146] correctness**: stageChapter only resolves assets directly referenced from index.html, not assets referenced from CSS/other files that the HTML points to.
  - Why: If a chapter's index.html loads a CSS file that uses url() to reference fonts/images (common in real chapters), those assets are not copied to the staging dir, so the tar is missing them and the EC2 render will fail or produce incorrect output.
- **[medium, line 86] race condition**: In the worker script, the `done` file is uploaded before the worker log, so the orchestrator can see `done` and attempt to fetch the log before it exists.
  - Why: On a FAIL, finishJob tries to download worker.log right after done appears; if the log upload hasn't completed in that instant, the log is silently lost, defeating the diagnostic purpose of saving the worker log.
- **[low, line 42] dead code**: The `doAll` variable is parsed but never used anywhere in the file.
  - Why: It's a leftover from a previous version; dead code can mislead maintenance and future developers.

## build/tools/author_storyboard_draft.mjs -- 2026-08-05T11:22:35.981Z

- **[medium] logic/override**: The hero-beat upgrade unconditionally overwrites an image beat's motionTreatment to detail-push, even when the beat was already correctly assigned contextual-evidence or collage-build per the selection policy.
  - Why: For a hero beat with a genuine literal label (contextual-evidence) or a qualifying collage mix, the upgrade discards that treatment, so the final storyboard loses the intended evidence/collage visual signal and substitutes a generic detail-push that may be inappropriate.

## build/tools/lib/env.mjs -- 2026-08-05T11:22:43.812Z

- **[high, line 13] data loss**: Trimming the value before removing quotes strips spaces inside quoted values.
  - Why: For a line like KEY="  foo  ", the value is trimmed to "foo" after quotes are removed, losing intentional leading/trailing whitespace in credentials or config values.
- **[medium, line 31] security**: The JWT signature is never verified; only the payload is decoded and checked.
  - Why: A token with a valid-looking payload (correct aud, exp, nbf) passes validation even if the signature is invalid or the token was tampered with. This allows a forged token to be accepted by the pipeline, defeating the purpose of validation.

## build/tools/lib/files.mjs -- 2026-08-05T11:22:49.947Z

- **[high, line 44] path traversal via symlink**: assertInside uses path.resolve without resolving symlinks, so a symlink inside root pointing outside bypasses the check.
  - Why: If an attacker creates a symlink 'root/link' pointing to '/etc/passwd', then assertInside(root, 'root/link') resolves to 'root/link' which passes the prefix check, but any file operation on the returned path will actually access '/etc/passwd'.
- **[high, line 23] path traversal via dot-strings**: safeName does not filter out '.' and '..' components, allowing path traversal when the result is used to construct file paths.
  - Why: If safeName is called with '.' or '..', it returns those values because they consist of dots which are allowed. Using the result in a path like path.join(directory, safeName('..')) can escape the intended directory and write to an arbitrary location.

## build/tools/generate_image_pollinations.mjs -- 2026-08-05T11:22:54.161Z

- **[medium, line 35] unhandled edge case: missing --packet value**: When --packet is passed without a value, value() returns undefined and path.resolve(ROOT, undefined) throws before the usage check runs.
  - Why: Running the script with `--packet` as the last argument (no value) crashes with a TypeError instead of the intended usage message.
- **[medium, line 47] unvalidated packet fields**: Script uses packet.prompt, packet.episode, and packet.beatId without validation, so a malformed packet triggers unhandled TypeError.
  - Why: If the packet JSON is missing the prompt, episode, or beatId field, the script throws a cryptic error (e.g., encodeURIComponent(undefined)) instead of a clear message.

## build/tools/lib/freshness.mjs -- 2026-08-05T11:22:56.050Z

- **[medium, line 20] fail-closed violation**: checkStampFreshness treats a corrupt or invalid timestamp file as 'missing' instead of throwing, violating the fail-closed rule.
  - Why: If the stamp file exists but is invalid JSON or the date field is unparseable, the function returns {status:'missing'}, causing callers to think there is no stamp and re-stamp, overwriting the corrupt file and losing its content instead of raising an error.
- **[low, line 34] date handling**: stampFreshness stores a date-only string (YYYY-MM-DD) but checkStampFreshness compares it to Date.now(), which includes time, causing an off-by-one-day discrepancy depending on timezone.
  - Why: new Date().toISOString().slice(0,10) gives a UTC midnight date; if the local timezone is ahead of UTC, the stored date can be one day ahead of the actual local date, making the stamp appear one day newer, so the freshness check warns/fails one day later than intended.

## build/tools/lib/census_integrity.mjs -- 2026-08-05T11:22:56.478Z

- **[medium, line 20] unhandled fs read error**: sha(file) can throw if the path exists but is a directory or unreadable, causing verifyCensusFresh to crash instead of returning an error.
  - Why: A malformed census that points providerPreflight, registry, contracts, or a manifest binding to a directory or unreadable file passes the existsSync check, then fs.readFileSync inside sha throws EISDIR or EACCES, propagating an exception and breaking the function's contract of returning an array of errors.

## build/tools/guard_snap.mjs -- 2026-08-05T11:22:57.714Z

- **[high, line 40] regex escaping**: The announce-matching regex fails to escape all regex metacharacters in `it.announce` (only the first dot is escaped) and uses a trailing `\b` that fails when announce ends with punctuation (e.g., `.`, `!`), causing false mismatches and spurious snapshot runs.
  - Why: If snap_report.json contains an announce string with characters like `(`, `*`, `?`, or ends with `.`/`!`, the regex either fails to match a valid data.mjs entry (false negative) or matches incorrectly, triggering an unnecessary snap_timestamps.mjs run that can overwrite hand-edited data.mjs or abort gen.

## build/tools/author_stock_shortlist.mjs -- 2026-08-05T11:22:57.829Z

- **[medium, line 27] triage rejection not enforced**: The triage file's recommendedOrder is only used for sorting, not for filtering out candidates that were rejected by triage, so off-topic candidates can still be shortlisted when the pool is short.
  - Why: If llm_triage_candidates.mjs has rejected some candidates (they are not in recommendedOrder), those candidates remain in the candidates array. When the list of unclaimed candidates is short, the code falls back to picking from all candidates (including rejected ones) and may include them in the shortlist, causing full review to waste time on off-topic items and potentially fail.

## build/tools/lib/face_check.mjs -- 2026-08-05T11:22:59.259Z

- **[medium, line 35] defensive / fail-closed violation**: anyHasFace silently treats a missing hasFace field as 'no face' instead of throwing, violating the repo's fail-closed rule.
  - Why: If the Python script fails to compute face detection for an image and omits the hasFace property, this function will never return true even though a face might exist, leading to a false rejection pass.
- **[medium, line 41] defensive / fail-closed violation**: anyPresenterStyleFace defaults a missing maxFaceAreaFraction to 0 (via || 0), so it cannot exceed the positive threshold, silently letting large faces pass.
  - Why: If the Python script fails to compute the face area fraction for an image and omits the field, the face is treated as having zero area and is never flagged as presenter-style, violating the intended strict check.

## build/tools/lib/plan_binding.mjs -- 2026-08-05T11:23:04.207Z

- **[high, line 48] incorrect normalization**: planContentHash does not remove top-level timelineStartSec/timelineEndSec, so timing-only changes to those fields alter the content hash and break the supersession allowance.
  - Why: If a plan has global timing fields (media_plan.json likely does, e.g., plan-level timeline start/end), a timing-only correction changes planContentHash, causing planBindingValid to fail for records that should still bind, forcing unnecessary re-sourcing/review.
- **[medium, line 78] unexpected crash**: supersessionCovers does not verify that fromSnapshot points to a regular file; an empty or directory path passes existsSync and causes sha256File to throw (readFileSync on a directory).
  - Why: If the ledger entry is malformed (fromSnapshot missing or a directory), planBindingValid throws instead of returning false, crashing the caller. This violates the fail-closed intent (should return false, not throw).
- **[low, line 40] incomplete timing-prose normalization**: TIMING_PREFIX is anchored to the start of the string; if the timing prose appears later in narrativeContext/intendedUse, it won't be replaced, so content hash differs for timing-only changes.
  - Why: A plan where the timing phrase is not at the very beginning (e.g., 'At 0-10 seconds, ...' but with leading text) would cause a false mismatch, defeating the allowance. Though unlikely, it's a real edge case.

## build/tools/lib/media_review_ledger.mjs -- 2026-08-05T11:23:07.367Z

- **[high, line 62] race condition**: Concurrent writes to the ledger file can lose entries.
  - Why: recordLedgerVerdict and markLedgerReused each read the whole JSON, mutate it in memory, then write back via a temp file and rename. If two processes (or beats) run concurrently, both read the same base doc, each adds/modifies different entries, and the last rename wins, silently discarding the other's updates. This can lose recorded verdicts, negating the time/quota savings and causing duplicate Gemini calls in future runs.

## build/tools/lib/ai33_client.mjs -- 2026-08-05T11:23:12.858Z

- **[high, line 46] retry logic**: The 503 status check uses strict equality (===), which fails if the error object's status property is a string (e.g., "503"), causing transient server_busy errors to be rethrown instead of retried.
  - Why: If the HTTP client returns error.status as a string, the condition error.status === 503 is false, so the catch block does not retry and throws the error, aborting polling on a temporary server capacity condition that the comment explicitly says should be retried.
- **[medium, line 52] fail-closed violation**: When a poll response lacks a status/state field (or all are undefined), status defaults to an empty string, which is not a terminal sentinel, so the client polls until timeout instead of throwing immediately.
  - Why: If the API returns a malformed or unexpected response without a status indicator, the loop will keep waiting and retrying until the 30-minute timeout, wasting time and resources instead of failing closed per the project's fail-closed principle.

## build/tools/lib/handoff_guard.mjs -- 2026-08-05T11:23:14.027Z

- **[high, line 28] race condition**: Check-then-act race on the handoff authorization file allows concurrent tools to both pass the one-time-use guard.
  - Why: Two processes invoking requireHandoffOrDeclare concurrently read the same grant file, both see scriptName unused, both pass validity, then both write updated usedTools; the second rename overwrites the first, so a tool may run twice or an unauthorized tool may run.
- **[medium, line 28] unhandled exception**: Stale temp file can crash the guard with an unhandled error instead of the intended fail-closed message.
  - Why: If a previous process crashed and left a temp file named handoff_authorization.json.<pid>.tmp, fs.writeFileSync with flag 'wx' throws EEXIST, crashing the tool before the intended process.exit(1) path.

## build/tools/lib/stage_context.mjs -- 2026-08-05T11:23:26.907Z

- **[high, line 13] invalid timestamp bypass**: If updatedAt or startedAt in the journal is present but not a parseable date string, Date.parse returns NaN, making age NaN, and the age check `age>120000` is false, so the heartbeat staleness check is bypassed.
  - Why: An attacker (or corrupted journal) can set updatedAt to a non-date string like 'garbage'; then age=NaN, the comparison NaN>120000 is false, so a stale or replayed capability passes the age check, defeating the heartbeat protection.

## build/tools/lib/invocation_log.mjs -- 2026-08-05T11:23:27.007Z

- **[high, line 5] security**: JWT regex in redact() does not match the full token when it contains characters outside [A-Za-z0-9._-] (e.g., '=' or '?'), leaving part of a secret unredacted.
  - Why: A JWT passed via args or outputSummary containing '=' (common in base64 padding) will only have the initial part redacted, exposing the signature/payload to the log.
- **[medium, line 46] file handling**: Temp file is written with flag 'wx' using process.pid as suffix; a stale temp file from a previous run with the same pid will cause EEXIST and break mutation.
  - Why: If a prior crash left `${file}.${pid}.tmp`, the next run (pid reuse) fails to write and the invocation is not logged, potentially aborting the ledger update.

## build/tools/lib/render_fingerprint.mjs -- 2026-08-05T11:23:29.170Z

- **[medium, line 14] Missing existence check for package.json**: The fingerprint unconditionally includes `package.json` without checking it exists, causing an exception when it is missing.
  - Why: If a chapter's project lacks a package.json at the root, the function throws at `sha256File` when processing the rows, failing the entire pipeline instead of falling back.
- **[high, line 19] Path traversal via symlink**: The `startsWith(root+path.sep)` check is lexical and does not resolve symlinks, so a symlink inside the project can point outside and escape the root.
  - Why: A malicious or malformed HTML can reference a symlink (e.g., `assets/link` -> `/etc/passwd`); the code validates the lexical path under root, then reads the target content, including external files into the fingerprint or leaking data.
- **[medium, line 17] Incomplete URI fragment handling**: The skip for percent-encoded `#` (`%23`) only matches if it is at the start of the reference, not when it appears later in the path.
  - Why: A reference like `images/icon%23x.png` (where `%23` is an encoded `#` fragment) is not split and is treated as a literal filename, causing a false missing-file error and breaking the fingerprint.

## build/tools/generate_music_ai33.mjs -- 2026-08-05T11:23:34.797Z

- **[high, line 99] Attestation validation incomplete**: The attestation check does not require `reviewerRunId` to be present and non-empty; an attestation with an undefined or empty `reviewerRunId` passes because it is not equal to `candidateManifest.producerRunId` or the current `runId`.
  - Why: A malformed or incomplete attestation file (e.g., missing `reviewerRunId`) is accepted, allowing selections to be applied without a truly independent review, violating the fail-closed principle.

## build/tools/llm_draft_storyboard.mjs -- 2026-08-05T11:23:35.737Z

- **[high, line 97] silent data loss / false pass**: Beat verdicts missing due to LLM omission or chunking gaps are silently filtered out, so a beat that was never evaluated is excluded from failCount; the draft then passes if no findings are raised.
  - Why: If a chunk's JSON lacks a beatVerdicts entry for a beat (model error, truncation, or chunk overlap bug), beatVerdictsById.get(b.id) returns undefined, the .filter(Boolean) drops it, and failCount stays 0. The verdict becomes 'pass' despite an unevaluated beat, violating fail-closed. The tool should detect missing verdicts and fail or throw instead of silently skipping.
- **[medium, line 39] unhandled empty input**: If the latest revision has no beats (empty storyboard), beatSummaries is empty, the chunk loop runs zero times, failCount and findings are 0, so the draft verdict is 'pass'.
  - Why: A revision with an empty beats array (malformed or accidentally truncated file) would yield a pass review with no evaluation. The tool should treat this as an error or force a fail, not pass. This is another fail-closed violation.

## build/tools/lib/llm_rate_tracker.mjs -- 2026-08-05T11:23:38.998Z

- **[high, line 80] race condition**: recordCall performs a read-modify-write on the shared usage file with no inter-process locking, so concurrent processes can lose updates and undercount calls.
  - Why: When two processes both call recordCall for different (model, key) combos at the same time, each reads the same persisted doc, appends its own entry, and writes back; the last writer overwrites the other's entry. This silently drops a recorded call, allowing the combined call count to exceed configured RPM/RPD/TPM limits and trigger real 429s (the very problem this file is meant to solve).
- **[high, line 34] fail-open**: readUsage silently swallows any file-read error and returns an empty doc (or stale cache) instead of throwing, so rate-limit checks can pass when the usage file is temporarily unreadable.
  - Why: If another process is mid-rename of the temp file, a read on the target path can throw ENOENT; readUsage's catch then returns a default doc with no recorded calls, making checkAvailability/reserveIfAvailable think the combo is clear and allowing calls that exceed the real limits. The repo's explicit fail-closed policy requires such unreadable state to throw, not default to pass.
- **[medium, line 114] incorrect retry timing**: checkAvailability computes retryAfterMs from the oldest call even when the number of calls exceeds the limit, underestimating the true wait time.
  - Why: If a combo has more than `limit.rpd` calls in the last 24h (e.g., 6 when limit is 5), the code waits only for the oldest to expire, but the caller still has 5 remaining and must wait for the 2nd-oldest to expire before the count drops below the limit. The same issue applies to the RPM window. This leads to premature retries that re-hit the rate limit and waste requests.

## build/tools/lib/stage_journal.mjs -- 2026-08-05T11:23:40.611Z

- **[high, line 19] incorrect liveness check**: isAlive() returns true for any error because it checks `error?.code !== "ESCR"` (typo for "ESRCH"). A dead process (code ESRCH) is treated as alive, defeating the liveness probe.
  - Why: When process.kill(pid,0) throws with code ESRCH, the condition `error?.code !== "ESCR"` is true (since "ESRCH" !== "ESCR"), so isAlive returns true. This causes beginStage to throw "already has a fresh active run" instead of recovering a dead run, and stageTrustworthy incorrectly trusts output from a dead run.

## build/tools/lib/llm_client.mjs -- 2026-08-05T11:23:44.304Z

- **[high] race condition / data loss**: appendSpendLedger performs a non-atomic read-modify-write on build/analytics/llm_spend.json. Concurrent tool processes can read the same original file, each push their entry to their own copy, and the second rename() clobbers the first, losing a spend record.
  - Why: When two or more tools run in parallel (e.g., parallel episode runs), both read the same leder file, each appends its own entry, and both write temp files then rename them to the same path. The last rename wins; the other process's entry is silently lost, causing spend totals to undercount and possibly bypassing the per-episode ceiling check.
- **[medium] cache key inconsistency**: cacheFile uses spec.maxTokens (defaulting to 0) as part of the cache key, but callDeepseek and callGemini default maxOutputTokens to 2000 when spec.maxTokens is undefined. A task with no maxTokens configured will cache responses under key maxTokens=0, while the actual request uses 2000, so a later change to the provider's default token ceiling won't invalidate the cache.
  - Why: If llm_routing.json omits maxTokens for a task, the cache key records maxTokens=0 but the actual API call receives maxTokens=2000. Bumping the default in code (e.g., 2000->4000) does not change the cache key, so previously generated (possibly truncated) responses are served forever instead of fresh ones, defeating the exact bug the maxTokens-in-key change was meant to fix.

## build/tools/final_acceptance.mjs -- 2026-08-05T11:23:45.374Z

- **[high, line 39] data loss / validation gap**: The cleanup plan validation only checks that the final file is not an exact item in plan.items; it does not verify that the final is not contained within any item's directory (e.g., the episode folder). It also does not restrict items to the episode workspace, so a plan that includes the episode directory or a parent of the final would pass and the reset would delete the accepted final.
  - Why: If the reset tool returns a plan with an item like 'videos/EP001' (the episode directory), the condition path.resolve(ROOT,item.path)===path.resolve(finalFile) is false, so the plan is accepted. The subsequent reset then deletes the entire directory, including the final MP4, causing permanent loss of the only artifact that was supposed to be preserved.
- **[medium, line 36] stage lifecycle**: In spawnReset, when terminalReset is true (the actual reset), the stage tracker is never completed; only the preview path calls tracker.complete. If reset_episode.mjs does not complete the stage using the provided STAGE_RUN_ID, the stage journal will contain an open entry, which can cause integrity checks or subsequent stages to misbehave.
  - Why: For the actual reset, the function starts a stage via beginStage but skips tracker.complete because terminalReset is true. The child process is expected to handle completion, but if it does not (or crashes after partial work), the stage remains pending forever, leaving the pipeline in a stuck state and potentially blocking later runs that check for open stages.

## build/tools/lib/provider_essentiality.mjs -- 2026-08-05T11:23:49.472Z

- **[medium, line 84] incorrect essentiality determination**: If an item has multiple required providers and no prior candidates that clear the floor, each provider is marked non-essential because it has a peer, even if all peers are also down. This allows the workflow to continue without any live provider fetching that item, causing silent data loss.
  - Why: When two required providers cover an item and no prior candidates exist, both get peers.length > 0, so neither is essential. If both providers are down, the preflight does not fail (since no essential provider is down), and the subsequent fetch step will skip both, leaving the item with no candidates.

## build/tools/lib/gate_integrity.mjs -- 2026-08-05T11:23:50.744Z

- **[high, line 134] race condition**: autoRepin writes the manifest without any locking or atomic write, so concurrent gate invocations can overwrite each other's auto-approval entries.
  - Why: If two gate tools run in parallel and both detect AUTO drift, they both read the same manifest, each constructs an updated object, and the last write wins. The losing process's autoApprovals entry (its tool, commit, and file hashes) is silently lost, corrupting the audit ledger.

## build/tools/lambda_render.mjs -- 2026-08-05T11:23:52.966Z

- **[high, line 42] cross-platform compatibility**: AWS CLI binary fallback is hardcoded to a Windows path, breaking on non-Windows systems when aws is not on PATH.
  - Why: On Linux/macOS with a fresh install, `aws` is not on PATH, so this code returns 'C:\Program Files\Amazon\AWSCLIV2\aws.exe', which doesn't exist; every subsequent `aws` invocation fails, causing the render to abort.
- **[high, line 96] video conversion**: Only top-level .mp4 files in the staging dir are converted to WebM, missing .mp4 files in subdirectories like assets/.
  - Why: If a chapter references a video from a subdirectory (e.g., `assets/clip.mp4`), it is copied to `stageDir/assets/clip.mp4` but never converted. Lambda's Chrome can't decode H.264, so the render hangs or fails; the HTML reference is also not patched, so the stale .mp4 is used.
- **[high, line 80] path traversal**: Asset reference resolution does not sanitize `..` sequences, allowing arbitrary file read and write outside the intended directories.
  - Why: An index.html can have `src="assets/../../secret"`; `path.join(ROOT, rel)` escapes the project root, and `path.join(stageDir, rel)` writes outside the staging directory, enabling an attacker to overwrite arbitrary files on the system.
- **[medium, line 76] attribute parsing**: The asset reference regex only matches double-quoted src/href, missing single-quoted attributes.
  - Why: If `index.html` uses `src='assets/foo'` (single quotes), the asset is not collected, not staged, and the later missing-asset check may not catch it; the render will fail because the file isn't uploaded, leading to an aborted cloud render.
- **[medium, line 108] regex escaping**: HTML patching regex only escapes dots in the original .mp4 filename, so filenames with other regex metacharacters are mis-replaced.
  - Why: If a video is named e.g. `video+1.mp4`, the replacement regex becomes `/video+1\.mp4/g` where `+` is a quantifier, so it fails to replace all occurrences; the HTML still points to the .mp4, causing the Lambda render to attempt an unsupported codec.

## build/tools/llm_review_frames.mjs -- 2026-08-05T11:23:55.881Z

- **[high, line 56] path traversal**: frame.frame from the review sheet is used in path.resolve(ROOT, frame.frame) without validation, allowing reads outside the build directory.
  - Why: A malicious or corrupted review sheet can set frame.frame to a path like '../../../../etc/passwd'; the tool reads that file, base64-encodes it, and sends it to the LLM as an 'image', exfiltrating arbitrary host files.

## build/tools/preflight_documentary.mjs -- 2026-08-05T11:24:01.677Z

- **[medium, line 18] unhandled edge case**: Missing existence/parse check for narration_profile.json causes a raw uncaught exception instead of a graceful failure message and failed counter increment.
  - Why: If build/config/narration_profile.json is absent or malformed, readJson throws, the script crashes with a stack trace, the intended 'FAIL Narration profile' message is not printed, and the final 'PREFLIGHT FAIL' error with failure count is never emitted.

## build/tools/lib/provider_clients.mjs -- 2026-08-05T11:24:02.145Z

- **[medium, line 189] missing media-type filter**: Europeana only filters candidates by media type for video requests, not for image or audio, so an image search can return audio or video items labeled as that kind.
  - Why: When mediaType is 'image' or 'audio', the code skips the type filtering, so items with type 'VIDEO' or 'SOUND' are accepted and returned with mediaType 'video' or 'audio' respectively, even though the search was for a different media type. This pollutes the candidate pool and can cause downstream stages to receive items of an unexpected medium.
- **[medium, line 285] missing document format in NARA filter**: NARA's direct URL filter only matches image extensions for all non-video media types, so it never selects PDF or other document formats even when mediaType is 'document'.
  - Why: When requesting 'document' mediaType from NARA, the predicate only checks for jpg/png/tiff; PDF files (which are common for digitized textual records) are ignored, so valid document candidates are silently dropped from results.
- **[low, line 87] missing media-type filter for map in Wikimedia**: Wikimedia's media-type filtering handles video, image, audio, and document, but not 'map', so a map request can accept non-image results.
  - Why: If mediaType is 'map', none of the existing if-conditions match, so candidates of any kind (video, audio, document) are returned. Map searches are expected to yield images or maps, but video/audio results may be included.

## build/tools/lib/http.mjs -- 2026-08-05T11:24:02.804Z

- **[high, line 180] unhandled stream error**: The write stream created in download() has no 'error' listener; if the stream emits an error (e.g., ENOSPC, EACCES), it will crash the entire Node process.
  - Why: In download(), fs.createWriteStream(dest) returns a stream that can emit 'error' on disk write failures. Since no error handler is attached, the error becomes an uncaught exception, terminating the process mid-download.
- **[high, line 177] timeout aborts entire download**: The timeoutMs passed to request() aborts the entire fetch, including the body stream, so large downloads that take longer than timeoutMs are prematurely aborted.
  - Why: download() calls request(url, {headers}, timeoutMs) with default timeoutMs=60000. For a 570MB video on a slow connection, the body stream can exceed 60s and the AbortController in request() will cancel it, causing a truncation error even though the transfer was healthy.
- **[medium, line 188] response body not cancelled on early exit**: When download() throws early (e.g., maxBytes exceeded), the response body is not cancelled, so it continues streaming in the background, wasting network and memory.
  - Why: If the server sends more than maxBytes, line 188 throws. The finally block only releases the reader lock and ends the write stream, but never calls response.body.cancel(). The underlying HTTP connection remains active until the server finishes, potentially exhausting resources.

## build/tools/lib/sourcing_policy.mjs -- 2026-08-05T11:24:14.799Z

- **[medium] logic error**: The literal-subject query validation in validateSearchPasses is skipped when the required product/subject consists only of words shorter than 4 characters, because meaningfulTerms() filters them out, making intentTerms an empty Set.
  - Why: For a product like 'dog' or 'cat' (3 letters), intentTerms is empty, so the condition `intentTerms.size && ...` is false and the check that the query names the required product is bypassed. A query like 'cute pet' would pass validation even though it omits the product entirely, allowing invalid queries to be sent to stock APIs and degrading search quality.

## build/tools/llm_review_audio.mjs -- 2026-08-05T11:24:16.385Z

- **[high, line 77] consensus logic**: The consensus check passes if at least one pair of samples agree, but the code always selects samples[0] as the final result, even if it is the odd sample that disagrees with the others.
  - Why: If sample[0] is a hallucinated description and samples[1] and samples[2] agree with each other, the tool will use the hallucinated description, defeating the purpose of the N-sample consensus mitigation.
- **[high, line 156] circular reference**: If selections.json exists but lacks a 'selections' property, the expression 'selectionDoc.selections || selectionDoc' makes 'selections' point to the entire document, and later the flush sets 'selectionDoc.selections = selections', creating a circular reference.
  - Why: On the first flush, JSON.stringify will throw a 'Converting circular structure to JSON' error, crashing the run and causing the loss of all reviewed music selections for that run.

## build/tools/llm_draft_text.mjs -- 2026-08-05T11:24:19.116Z

- **[high, line 64] data loss**: Consolidation loop accepts empty/mostly-empty LLM output as success, silently overwriting the input draft with an empty file
  - Why: If the LLM returns an empty or near-empty string on any pass, current.length becomes 0, which is within tolerance, so the loop breaks and the output file is written as effectively empty, destroying the documentation content. This can happen if the model fails or returns only whitespace, and the tool never validates that the output is non-empty or preserves essential information.

## build/tools/prepare_grocery_episode.mjs -- 2026-08-05T11:24:23.736Z

- **[high, line 68] data corruption**: audioDestination is a hardcoded constant 'assets/TH_Converted.mp3' not scoped to the episode, so preparing a second episode without --replace fails (existing file) and with --replace silently overwrites the audio that prior episodes' intake records point to.
  - Why: Running prepare for EP002 after EP001 with --replace overwrites the audio file, so EP001's record references a file that now contains EP002's audio, mixing up episode media and breaking the pipeline integrity.

## build/tools/prepare_gpt_image_prompt.mjs -- 2026-08-05T11:24:27.070Z

- **[medium, line 31] type validation**: The prompt builder assumes factualConstraints is an array (uses .join), but the required-key validation only checks for truthiness, so a non-empty string passes validation and later crashes.
  - Why: If the brief provides a string (e.g. "") for factualConstraints, the required check passes (truthy), but line 31 calls brief.factualConstraints.join("; ") which throws TypeError, halting the tool.
- **[low, line 12] error handling**: When --brief is passed without a value, path.resolve(ROOT, undefined) throws a raw TypeError before the intended usage check is reached.
  - Why: If the user runs the tool with '--brief' as the last argument, args[i+1] is undefined, so value('--brief') returns undefined. path.resolve(ROOT, undefined) throws TypeError, so the custom usage message ('Usage: ...') is never shown.

## build/tools/lib/transcript_cue.mjs -- 2026-08-05T11:24:33.458Z

- **[medium, line 33] unhandled edge case**: loadWords throws if any segment lacks word-level timestamps, even if other segments have valid words.
  - Why: A valid transcript may contain empty segments (e.g., silence), causing the entire load to fail and abort cue resolution.
- **[low, line 105] null dereference**: buildWarp assumes at least one anchor pair; with an empty array, warp(t) crashes on sorted[0][0].
  - Why: Calling buildWarp([]) and then invoking the returned warp function on any t will throw TypeError.

## build/tools/lib/review.mjs -- 2026-08-05T11:24:34.292Z

- **[high, line 14] reuse cap logic**: reuseAllowed returns true whenever the asset name is already present in owners, regardless of how many times it appears, so the MAX_ASSET_REUSE cap is never enforced for repeated uses.
  - Why: If an asset is already used MAX_ASSET_REUSE times, the list.some(...) check matches the name and returns true, allowing an additional use. The intended cap (max 3 uses) is bypassed and an asset can be reused indefinitely.
- **[high, line 30] spacing check logic**: spacingAllowed skips every owner that has the same name as the asset being checked (o?.name === name), so it never verifies that reuse positions are at least MIN_REUSE_GAP apart.
  - Why: If an asset already has a use at position 1 and a new use is at position 2 (gap 1 < 4), the every callback sees o.name === name, returns true immediately, and ignores the distance. Spacing between repeated uses is therefore never checked, allowing adjacent reuse.

## build/tools/refresh_capabilities.mjs -- 2026-08-05T11:24:34.668Z

- **[high, line 120] fail-closed bypass**: checkFreshness returns 'ok' when checkedAt is an invalid date because NaN comparisons are false
  - Why: If provider_capabilities.json has a checkedAt like 'not-a-date', new Date(doc.checkedAt).getTime() returns NaN, so ageDays is NaN, and NaN > (maxAgeFailDays) and NaN > (maxAgeWarnDays) are both false. The function falls through to the final return { status: 'ok', ageDays }, incorrectly marking a corrupted/unparseable timestamp as fresh. This violates the fail-closed policy and can allow stale capabilities to pass the freshness gate.

## build/tools/media_library.mjs -- 2026-08-05T11:24:36.303Z

- **[high, line 94] metadata not merged on duplicate registration**: When a file already exists in the library (same SHA-256), registerEntry returns early without updating subjectTags/mustShow etc., so reuse for a different subject is never indexed.
  - Why: If the same bytes are later applied to another beat with a different subject, the call returns the existing entry with the old tags. Future findMatches for the new subject will miss this file, silently losing a reuse opportunity.
- **[medium, line 70] path resolution uses cwd instead of CANONICAL_ROOT**: findMatches resolves entry.localFile with path.resolve() against the current working directory instead of CANONICAL_ROOT, so the existence check fails when the script runs from a different directory.
  - Why: Tools are often invoked from build/tools or elsewhere; path.resolve('build/media_library/media/abc.mp4') then points to a nonexistent path, causing valid entries to be skipped and their matches never offered.

## build/tools/media_library_census.mjs -- 2026-08-05T11:24:37.359Z

- **[high, line 29] path traversal / symlink**: The `inside` function uses `path.resolve` without `fs.realpath`, so a configured library root that is a symlink to an external directory passes the lexical check, and `walk` will follow it to scan files outside the project.
  - Why: If a root like `build/link` is a symlink to `/etc`, `inside` resolves it to a path inside ROOT, but `walk` reads the target directory, exposing arbitrary files and potentially causing infinite recursion if the symlink points to an ancestor.
- **[low, line 12] arg parsing**: The `value` helper returns `undefined` when a flag is given without a value, and `value(flag) || default` silently falls back to the default, masking a configuration error.
  - Why: If a user passes `--plan` with no path (e.g., `--plan` as the last argument), `value` returns `undefined` and the script uses `build/media_plan.json` instead of failing, which can lead to processing the wrong plan.
- **[low, line 55] data shape assumption**: `creditedAssets` is assumed to be an array, but the code only guards against a missing `assets` field with `|| []`. If `assets` is present but not an array (e.g., an object), the later `.find()` call throws a TypeError.
  - Why: A malformed manifest where `assets` is an object would crash the tool during inventory generation, instead of producing a clear error about the invalid manifest structure.

## build/tools/register_generated_image.mjs -- 2026-08-05T11:24:43.503Z

- **[medium, line 24] file extension mismatch**: Destination file extension is taken from the source filename, not the detected image format, so the copied file can have an extension that doesn't match its actual content.
  - Why: If the source file is mislabeled (e.g., a PNG saved as .jpg), the script passes the format check but writes dest with the .jpg extension, which will cause downstream readers to mishandle it.

## build/tools/prepare_concat.mjs -- 2026-08-05T11:24:46.385Z

- **[high, line 28] incorrect provenance file path for flat rendered output conv**: The provenance file path is hardcoded to chaptersRoot/<chapter.id>/render_provenance.json, but when the chosen candidate is the flat <id>_rendered.mp4 file, no such subdirectory exists, so the check always fails.
  - Why: For a chapter with render at chaptersRoot/EP001_rendered.mp4, the script throws 'render provenance missing' because it looks for chaptersRoot/EP001/render_provenance.json. This makes the flat naming convention unusable for valid chapters.

## build/tools/llm_triage_candidates.mjs -- 2026-08-05T11:24:51.287Z

- **[high, line 56] path traversal / arbitrary file read**: row.localPreview is resolved against ROOT without validating the resolved path stays inside the expected review directory, so an attacker-controlled candidates.json can point to any file on disk.
  - Why: If candidates.json contains a malicious localPreview like '../../../../etc/passwd', the tool reads that file, base64-encodes it, and sends it to the Gemini API, exfiltrating sensitive file contents.
- **[medium, line 123] incorrect MIME type**: Visual triage always sets mimeType to 'image/jpeg' regardless of the actual preview image format (e.g., PNG, GIF).
  - Why: A PNG localPreview or previewUrl will be sent as JPEG; the LLM API may reject the medium or process it incorrectly, causing the visual triage to fall back to 'kept by default' and weakening the narrowing pass.
- **[medium, line 105] unvalidated LLM output types**: metaParsed.keep is assumed to be an array of strings; if the LLM returns numeric ids or other non-string values, no rows will match and all candidates for that item are silently dropped.
  - Why: An LLM response like {"keep": [1,2,3]} sets keptIds to a Set of numbers which never match the string ids in rows, so survivors becomes empty and the item gets no visual triage entries, effectively losing all its candidates without any fallback.
- **[low, line 104] duplicate ids in keep list**: keptOrder is not deduplicated; if the LLM returns the same id more than once, orderedSurvivors will contain duplicate row objects, leading to duplicate visual triage calls and inflated output.
  - Why: An LLM response with repeated ids causes the same preview to be fetched and sent to the LLM multiple times, wasting API quota and creating duplicate entries in visualTriage and recommendedOrder.

## build/tools/reset_episode.mjs -- 2026-08-05T11:24:56.450Z

- **[high, line 75] incorrect deletion logic**: The reset script fails to delete media files whose names are listed in the plan files because it compares the stem (basename without extension) against pulledNames, but pulledNames contains full filenames with extensions. Thus, non-episode-prefixed files (e.g., assets/history/hook_1_stock.jpg) are never matched and survive the reset.
  - Why: If the plan item name is 'hook_1_stock.jpg', pulledNames contains 'hook_1_stock.jpg'. For the file 'hook_1_stock.jpg', base='hook_1_stock.jpg', stem='hook_1_stock', cueStem='hook_1_stock'. Neither stem nor cueStem matches the string in pulledNames (which has the extension), so the file is not removed unless it starts with the epKey prefix. This violates the fail-closed intent: with a plan file present, the sweep still misses the majority of episode media, contaminating the next episode.

## build/tools/preflight.mjs -- 2026-08-05T11:24:56.839Z

- **[high, line 45] incorrect version comparison**: The hyperframes installed version is compared to the package.json devDependency string with strict equality, which fails for valid semver ranges (e.g., '^0.8.0' vs installed '0.8.1').
  - Why: When package.json specifies a semver range (common in npm), the installed version will be a specific version that satisfies the range but is not equal to the range string. The preflight will incorrectly fail even though the package is correctly installed per the manifest.
- **[medium, line 27] cross-platform hardcoded paths**: The bundled ffmpeg/ffprobe fallback paths are hardcoded for Windows only (ffmpeg.exe, bin/win32/x64). On Linux/macOS these files do not exist, so the fallback never triggers and the check falsely reports ffmpeg/ffprobe unavailable even when the bundled binaries are present.
  - Why: On a non-Windows machine where ffmpeg is not on PATH but is installed via ffmpeg-static/ffprobe-static, the script checks for the .exe paths and fails to find them, causing the preflight to report a missing ffmpeg/ffprobe and block episode work.
- **[low, line 91] imprecise freshness stamp**: The skill freshness stamp records only the date (YYYY-MM-DD) without time, so the age calculation in checkStampFreshness can be off by up to ~24 hours, potentially causing a false failure when the stamp is exactly on the threshold boundary.
  - Why: If the skill check passes on Monday at 15:00 and the next preflight runs Tuesday at 09:00, the stamp date is Monday midnight, so the age appears as ~33 hours instead of 18, which could prematurely hit a 1- or 2-day warn/fail threshold (here 7/30 days, but still a source of off-by-one risk).

## build/tools/llm_review_media.mjs -- 2026-08-05T11:24:57.729Z

- **[high, line 330] data loss**: recordLedgerVerdict is called without await, so the verdict write may not complete before the process exits, losing the cached verdict and potentially causing unhandled promise rejections.
  - Why: In reviewCandidate, after a successful review, the code calls recordLedgerVerdict(...) but does not await it. If it is async and the process exits soon after (e.g., in --name mode or after --all), the ledger entry may never be persisted, defeating the cache and causing the same candidate to be re-reviewed on the next run. If the promise rejects, it becomes an unhandled rejection, which can crash the process in Node.
- **[medium, line 320] logic error**: rightsVerdict uses candidate.license instead of the recomputed normalizeLicense(rawRights) when normalizeLicense returns 'review-required', contradicting the stated goal of self-healing stale cached license data.
  - Why: The comment says the code recomputes from rawRights to fix cached license inconsistencies. But the ternary explicitly falls back to the stale candidate.license whenever normalizeLicense(rawRights) === 'review-required'. This means a fixed classifier or corrected rawRights won't update the rights verdict for any candidate that ends up in the review-required category, leaving the old (possibly wrong) license in the selection.
- **[low, line 450] reporting**: In --all mode, totalCostUsd only accumulates costs from successful items, so the final reported total undercounts actual API spend when some items fail after making LLM calls.
  - Why: In the run() function for --all, the line `totalCostUsd += result.costUsd || 0;` executes only for items with result.ok true. Items that fail (e.g., due to rate limits or JSON errors) may have spent LLM cost, but that cost is not added to the total shown in the summary, giving a misleadingly low total cost.

## build/tools/register_generated_media.mjs -- 2026-08-05T11:24:58.152Z

- **[high, line 11] path traversal via symlink**: inside() resolves paths with path.resolve but does not call fs.realpath, so a symlink inside ROOT pointing outside passes the containment check.
  - Why: If a manifest entry contains a file path that is a symlink to an external file (e.g., '../../outside.txt'), path.resolve yields a path inside ROOT, so the check passes. Later sharp(file) and sha(file) follow the symlink and read external content, potentially leaking secrets or validating unintended files.
- **[medium, line 24] race condition on manifest write**: The manifest is read, modified, and rewritten without locking, so concurrent invocations can lose updates.
  - Why: If two processes run this tool simultaneously, both read the same manifest, each modifies its own copy, and the last rename overwrites the other's changes. The temp file is unique per PID, but the read-modify-write cycle is not atomic, leading to lost manifest entries or stale data.

## build/tools/production_mode.mjs -- 2026-08-05T11:24:58.807Z

- **[medium, line 90] data loss**: Passing --switch when the mode is already current bypasses the idempotent early return and overwrites production_mode.json, dropping any originalDeclaredAt/switchedFrom metadata from a prior mode switch.
  - Why: If a prior declaration for the same episode has been switched from e.g. claude-only to codex-only (so originalDeclaredAt is set), and the user runs the tool again with the same mode and mistakenly adds --switch, the condition at line 90 is false (because --switch is present) and the script falls through to build a fresh doc object at line 71, losing the audit trail of the original declaration.
- **[low, line 58] dead code**: The warning at line 58 checking `if (agent !== "user")` is unreachable because line 47 already exits when agent is not "user".
  - Why: The guard at line 47 (`if (agent !== "user" || ...)`) makes it impossible to reach line 58 with agent !== "user", so the loud notice never executes, misleading future maintainers.

## build/tools/research_grocery_evidence.mjs -- 2026-08-05T11:24:59.658Z

- **[high, line 86] API key leakage**: The API key redaction in recordQuery uses `url.replace(key, ...)` but `key` is not percent-encoded, while the key in the URL is percent-encoded by `asUrl` (URLSearchParams). Also, `String.replace` with a string only replaces the first occurrence. This results in the full API key being written to the output file.
  - Why: When `DATA_GOV_API_KEY` contains characters that get URL-encoded (e.g., `+`, `=`, `&`), the raw key does not appear in the generated URL, so the replacement does not remove it. The generated `recordQuery` is stored in the output JSON and will contain the secret API key, leaking it to disk and potentially to version control.

## build/tools/register_credited_excerpt.mjs -- 2026-08-05T11:25:01.961Z

- **[high] fail-open policy validation**: The clip-length limit is enforced only via `Number(policy.maximumClipSeconds)` without checking that the policy field actually exists. If the policy JSON is missing `maximumClipSeconds`, `Number(undefined)` is `NaN`, and both the input duration check (`duration>NaN`) and the post-encode check (`actualDuration>NaN+0.25`) evaluate to `false`, so an arbitrarily long clip is accepted. This violates th
  - Why: A malformed or incomplete policy file (or a policy without a length cap) would allow users to register video clips far longer than the intended limit, bypassing a core editorial/legal constraint.
- **[medium] race condition on temp file**: The manifest is written to a temporary file using `flag:"wx"` and a PID in the name, but no cleanup or retry is performed. If a previous run crashed and left a temp file with the same PID (e.g., after PID reuse), the write fails with EEXIST and the script aborts without registering anything.
  - Why: A stale `.tmp` file from a prior crash can block all future registrations on the same machine, especially after a process ID is recycled, causing a silent failure and leaving the manifest unchanged.

## build/tools/stage_status.mjs -- 2026-08-05T11:25:09.011Z

- **[medium, line 11] silent failure**: Silently omits AGENTS.md gate status when the manifest is missing or unreadable, so the user gets no warning about drift.
  - Why: If the manifest is missing or malformed, the script prints nothing about AGENTS.md, so an operator starting a session sees no indication that the gate may be drifted; the misleading absence can cause them to proceed with a stale AGENTS.md, whereas the script's purpose is to make that impossible to miss.

## build/tools/slice_episode.mjs -- 2026-08-05T11:25:13.167Z

- **[high, line 19] Path resolution bug**: The script reads data.mjs from build/data.mjs instead of the repository root (ROOT/data.mjs), causing a crash if data.mjs is not present there.
  - Why: The tool computes ROOT correctly as ../.. from build/tools, but uses ../data.mjs for both the import and the readFileSync, which resolves to build/data.mjs. If data.mjs lives at the repo root (as other paths like videos/ and build/ imply), the import fails at load time and the script never runs.

## build/tools/sync_suite.mjs -- 2026-08-05T11:25:21.511Z

- **[medium, line 61] potential crash**: In the main sync block, the code assigns to pkg.devDependencies.hyperframes without ensuring devDependencies object exists; if a sibling's package.json lacks devDependencies, it will throw a TypeError.
  - Why: If a sibling project's package.json has no devDependencies field, the optional chaining check `pkg.devDependencies?.hyperframes !== want` evaluates true, but the subsequent assignment `pkg.devDependencies.hyperframes = want` crashes because devDependencies is undefined. This prevents the sync from completing and aborts the process without copying other files.

## build/tools/media_census.mjs -- 2026-08-05T11:25:27.471Z

- **[high] Incorrect conditional check**: Generated attestation independence check uses optional chaining on producerRunIds, so a missing producerRunIds array is treated as a pass, allowing a self-review to be accepted.
  - Why: If generated_review_attestation.json lacks producerRunIds (or it is null), generatedAttestation.producerRunIds?.includes(generatedAttestation.reviewerRunId) evaluates to undefined (falsy), so the if condition never fires and the attestation is accepted without ensuring the reviewer is distinct from all producers.
- **[medium] Path handling bug**: Generated attestation manifest check uses generatedAttestation.manifest||"" which masks a missing/empty manifest field, causing the existence check to pass (ROOT exists) and then attempts to sha256 the ROOT directory, producing an unhandled error.
  - Why: If generatedAttestation.manifest is undefined or an empty string, path.resolve(ROOT, '') becomes ROOT, which exists, so the fs.existsSync check passes. The subsequent sha(path.resolve(ROOT, '')) reads the ROOT directory as a file and throws EISDIR or similar, aborting the script with a confusing error instead of a clear validation failure.
- **[low] Error handling**: In the API selected branch, inside(selected.file||"") is called; if selected.file is missing, it resolves to ROOT and throws an 'unsafe path outside project' error, which is misleading for a missing file field.
  - Why: When a history asset lacks a file property, selected.file is undefined, so chosen file becomes ''. path.resolve(ROOT,'') returns ROOT, and inside() throws because p===ROOT, masking the real issue (missing file) with a path safety error.

## build/tools/resolve_review_gaps.mjs -- 2026-08-05T11:25:35.175Z

- **[medium, line 79] Unhandled crash**: Potential TypeError if record.outcome is 'selected' but record.candidates is missing/undefined: `${record.candidates.length}` throws.
  - Why: If a gap's record has outcome 'selected' but no candidates array (e.g., stale/partial data), the script crashes before writing any files, leaving the pipeline stuck.
- **[low, line 33] Argument parsing**: `--max` without a value yields NaN, so the threshold check never triggers: `reviewQualityGaps.length > NaN` is always false.
  - Why: A user running `--max` with no value (or a typo like `--max=5`) will silently bypass the small-gap limit and mass-convert all gaps to generated fallback instead of leaving systemic ones for a real search.
- **[low, line 19] Dead code / misleading CLI**: `--episode` is documented in usage but never read or used in the script.
  - Why: The argument is silently ignored, so a user passing `--episode EP042` expects it to scope the tool but it has no effect, which is confusing and violates the tool's documented interface.

## build/tools/validate_music_plan.mjs -- 2026-08-05T11:25:39.355Z

- **[medium, line 6] missing validation**: SCORE_FIELDS is defined and returned but never validated against the plan.
  - Why: A plan missing all score fields (e.g., narrativeFit) still passes validation, and the CLI prints 'complete ... score contracts verified' even though those fields are absent.

## build/tools/test_provider_contracts.mjs -- 2026-08-05T11:25:40.385Z

- **[high, line 19] incomplete validation**: Required contract fields are not checked for being empty objects, so an empty object (e.g., `{}`) passes the missing-field check.
  - Why: A provider contract with `responseShape: {}` or `auth: {}` is effectively missing those definitions but will not be flagged. This violates the fail-closed principle and allows invalid contracts to pass the test.
- **[medium, line 23] false positive host validation**: Endpoint hostname extraction naively replaces all `{...}` placeholders with 'search', which can mangle dynamic subdomains and cause false mismatches.
  - Why: If an endpoint is `https://{tenant}.example.com/api`, the replacement produces `https://search.example.com/api`, yielding hostname `search.example.com`. A registry with provider.host `example.com` will then be flagged as a mismatch even though the contract is valid.

## build/tools/render_chapter.mjs -- 2026-08-05T11:25:40.616Z

- **[high, line 126] platform compatibility**: fs.symlinkSync(src, link, "junction") uses the 'junction' type which is only supported on Windows; on Linux/macOS it throws an error, crashing the script.
  - Why: Any run on a non-Windows OS (e.g. CI on Linux) will fail at the first render attempt because Node.js's fs.symlinkSync does not accept 'junction' as a type on POSIX systems.
- **[high, line 234] ordering bug**: The mandatory QA gate (hyperframes check) runs before the assets/fonts/vendor junctions are created (which only happens inside renderOne at line 126), so the check runs without those shared resources.
  - Why: For each chapter, the check is invoked at line 234 before renderOne creates the junctions. If the chapter's index.html references assets/fonts/vendor via those junctions, the check will fail with missing resources or behave incorrectly, blocking valid renders or passing invalid ones.
- **[medium, line 144] unimplemented feature**: The RENDER_QUALITY environment variable documented in the comment is never read; the code always sets quality to autoQ and ignores any RENDER_QUALITY override.
  - Why: Users who set RENDER_QUALITY=high to force a quality tier (as the comment claims is possible) will still get auto-selected quality, contrary to documented behavior and potentially causing timeouts or lower quality than desired.
- **[low, line 71] command injection**: The npx shim path builds a single command string using quoteShellArg which only quotes arguments containing whitespace, leaving shell metacharacters such as ; | & unescaped.
  - Why: If a chapter directory name contains shell metacharacters (e.g. 'foo;rm -rf'), the spawnSync with shell:true will interpret them as shell commands, leading to arbitrary command execution. Although unlikely in practice, it is a real injection vector when paths are not strictly controlled.

## build/tools/stage_runner.mjs -- 2026-08-05T11:25:40.626Z

- **[high, line 88] double-failure on spawn error**: When the child process fails to spawn, the `error` handler calls `tracker.fail`, and then the `close` handler also fires with `code===null` and calls `tracker.fail` again, producing a duplicate failure entry in the journal.
  - Why: If the child command does not exist (e.g., a typo in the npm script), Node emits 'error' then 'close'. Both handlers run: the error handler calls `tracker.fail`, then the close handler sees code null and calls `tracker.fail` with 'command exited null', logging the stage as failed twice and corrupting the journal state.
- **[medium, line 40] incomplete child-command verification**: The `startsWith(childArgv, expectedChild)` check only requires that the child arguments begin with the approved prefix, allowing extra trailing arguments. This weakens the guarantee that only the exact approved command and its fixed arguments are executed.
  - Why: An attacker who can trigger an npm script could append arguments to an approved child command (e.g., `node myStage -- --some-program --harmful`). Since the prefix matches, the invocation passes the gate, and the child receives arguments the stage author did not intend, potentially enabling unintended behavior or security issues.
- **[low, line 11] arg parsing misreads missing flag values**: The `values` helper uses `flatMap` and picks the next token as the value even if it is another flag, so a missing value for `--evidence` or `--next` can cause that flag's token to be consumed as the value.
  - Why: If a user passes `--evidence` without a path and then `--next` later, `values("--evidence")` returns `["--next"]` if no path is given, and the `--next` value is then misinterpreted as the evidence path. This can cause the wrong evidence file to be recorded and the intended `--next` text to be lost.

## build/tools/slice_source.mjs -- 2026-08-05T11:25:41.609Z

- **[medium, line 44] silent data loss**: Existing destination file is unconditionally deleted at the start of attemptSlice before a new slice is successfully verified, so a failed slicing run destroys a previously valid output file without warning or backup.
  - Why: If the user points --dest at an existing file (e.g. from a prior run) and the source is corrupt or the interval is invalid, the first attemptSlice deletes that file, then all attempts fail, leaving the user with no output and the old data lost.
- **[low, line 75] race condition**: The manifest file is read and written without any locking or atomic replacement, so concurrent invocations can corrupt it or lose entries.
  - Why: If two slice_source.mjs processes run simultaneously (common in parallel build systems), both read the old manifest, push their entry, and write; one write overwrites the other, dropping an entry or producing invalid JSON.
- **[low, line 34] unhandled edge case**: The interval bounds check (inSec>=0 and outSec<=srcDuration+0.5) is skipped entirely when srcDuration is null (i.e. ffprobe fails to read the source duration).
  - Why: If ffprobe fails for any reason (e.g. permissions, unsupported format), a user can specify a negative inSec or an outSec far beyond the actual end. The script then attempts to slice, and only the ±0.5s duration comparison in verify() may catch it, but that check only applies to the output duration, so an outSec slightly beyond the real end could pass verification and yield a clip shorter than requested without any error.

## build/tools/snapshot_regression.mjs -- 2026-08-05T11:25:53.413Z

- **[high, line 81] fail-open**: If all snapshot captures fail (e.g., 'hyperframes' missing or times out), the tool prints '0 beat(s) checked, no unexpected drift' and exits with code 0, failing open.
  - Why: When every target returns an error, results.length - errors = 0, so the summary claims no drift and process.exitCode stays 0. This violates the fail-closed principle: a regression check that could not test anything should fail, not pass.
- **[medium, line 15] duplicated-constant**: MAD_THRESHOLD (=6) is hardcoded and duplicates audit_all.mjs's NEAR-DUPE threshold instead of importing from a shared lib.
  - Why: If the threshold is adjusted in one place but not the other, the two checks will disagree, causing false drift or missed drift. This is a known bug class in this repo.
- **[low, line 24] shell-true-usage**: Uses shell:true on Windows despite the house rule prohibiting shell:true anywhere in the tree.
  - Why: The comment justifies it as required for npx.cmd, but the repo test forbids shell:true. Even with quoting, shell:true increases attack surface and can break with unexpected characters in arguments. This is a violation that may be accepted only with explicit exemption.

## build/tools/transcribe_aai.mjs -- 2026-08-05T11:25:53.756Z

- **[high, line 147] unit mismatch**: In toSegments, the gap check compares w.start (seconds) with cur._lastEndMs (milliseconds), so the condition is always false after the first word.
  - Why: AssemblyAI returns timestamps in ms; the code divides by 1000 to get seconds but stores _lastEndMs as raw w.end (ms). For any subsequent word, w.start - _lastEndMs is a large negative number (e.g., 1.5 - 1500), always less than gapMs (700), so no segment split ever occurs — the entire transcript becomes one segment, breaking every downstream consumer expecting per-sentence segments.
- **[medium, line 34] argument parsing**: audioPath is set to the first argv element that does not start with '--', which picks up flag values when flags precede the positional argument.
  - Why: Running `npm run transcribe -- --language de audio.mp3` makes audioPath = 'de', causing '✘ audio file not found: de' and aborting the pipeline. The command contract permits options before the positional argument, and this is a common invocation style.
- **[low, line 102] memory inefficiency**: upload() reads the entire audio file into memory with fs.readFileSync.
  - Why: Episode audio files can be hundreds of MiB; this buffers the whole file in RAM, risking high memory usage or OOM on constrained CI runners. Streaming the file to the request body would be more robust.

## build/tools/run_episode.mjs -- 2026-08-05T11:25:54.169Z

- **[high, line 61] resource leak / crash**: Temp handoff grant file is never cleaned up on a crash; next run fails with EEXIST.
  - Why: If the process exits after line 60 (rmSync) but before fs.renameSync at line 62, the ${HANDOFF_GRANT}.${process.pid}.tmp file is left behind. On the next invocation, fs.writeFileSync(temp, ..., {flag:'wx'}) throws because the temp file already exists, aborting the whole script before any stage runs.
- **[high, line 158] data loss**: Step log and failure digest are truncated to the last 200 chunks, not the full output as intended.
  - Why: tailBuf is capped at 200 chunks (line 131). When a step produces more than 200 chunks (e.g. a long render or audit_all's 90s of passing output after early failures), the saved step log at buildDir/logs/... and the failDigest computed from fullOut (which is tailBuf.join("")) only contain the final chunk tail, so early failures (like audit_all's NEAR-DUPE FAILs) are missing from both the summary and the referenced full log, defeating the P0 diagnosability fix this code claims to implement.

## build/tools/storyboard_advisor.mjs -- 2026-08-05T11:26:03.726Z

- **[high, line 174] logic error**: TH budget check uses cumulative bare-TH fraction of elapsed time rather than projected fraction of total episode duration.
  - Why: If the first beat is bare-TH, projectedBareFrac is 1.0 (>0.40) and the tool suggests broll, even though the rest of the episode could be non-TH and the final fraction might be well under the ceiling. The early false positive misleads the author.
- **[medium, line 198] dead code / logic**: Zone feasibility check can never fire because beat windows are built sequentially (start = previous end), so no overlap is possible.
  - Why: Since elapsed is monotonically increasing and each window is [start, end] with start = previous end, no two windows overlap; the find call always returns undefined, so the suggestion never appears, making the heuristic ineffective.
- **[medium, line 40] constant duplication**: THCEILING is hardcoded and duplicated from audit_layout.mjs instead of imported, and it ignores any profile-specific thCeiling override.
  - Why: If audit_layout.mjs default changes or a style profile sets a different thCeiling, this tool gives inconsistent advice. The house rule flags duplicated constants across files as a bug class.
- **[medium, line 85] logic error**: THEME_LEXICON contains multi-word phrases (e.g. 'loved ones') that can never match because contentWords splits cues into single words.
  - Why: scoreTheme compares each word to kwSet; 'loved ones' never matches because 'loved' and 'ones' are separate tokens and neither is in the set. Thus relevant themes are missed and no contextual suggestion is produced.
- **[low, line 160] dead code**: Destructured `cutsMin` from prof.pacing.cutsPerMinute is never used.
  - Why: The variable is assigned but never referenced; it's harmless dead code that signals an incomplete feature.

## build/tools/storyboard.mjs -- 2026-08-05T11:26:08.733Z

- **[high, line 620] incomplete manifest map**: FETCHED_TIER_MANIFEST does not include entries for sources 'stock', 'openmedia', and 'archive' which are in FETCHED_TIER_SOURCES, so beats using these sources are skipped by the relevance cross-check entirely.
  - Why: The relevance gate is intended to apply to all fetched-tier media (pexels/pixabay/stock/openmedia/archive). Because these sources are absent from the map, `checkRelevance` returns early and never verifies that the media was visually confirmed, allowing unconfirmed media to pass the final lock.
- **[high, line 645] incomplete relevance validation**: The relevance check only verifies that the media.file exists in the manifest; it does not check for a relevance record with score >= 5 and substantive reason, as the comment mandates.
  - Why: A media file may be in the manifest simply because it was fetched, not because it passed visual relevance confirmation. This allows storyboards to lock with media that was never approved, defeating the purpose of the gate.
- **[medium, line 630] fail-open on missing manifest**: The loadManifest function defaults to an empty array when the manifest file is missing or unreadable, so the relevance check silently passes instead of failing closed.
  - Why: If the manifest is absent or malformed, the code treats the manifest as empty and no media will match, thus no error is raised. This violates the repo's fail-closed principle and could allow unvalidated media through the lock.

## build/tools/verify_narration_review.mjs -- 2026-08-05T11:26:10.239Z

- **[high, line 1] path traversal**: The tool reads the audio file path from the producer's manifest without validating that it stays inside the project root, enabling arbitrary file reads.
  - Why: If a malicious or corrupted manifest.json sets 'file' to an absolute path like '/etc/passwd', sha256File(path.resolve(ROOT, '/etc/passwd')) will hash that file, exfiltrating its existence via the attestation output and potentially causing errors that reveal sensitive paths. In a CI environment this can read secrets.

## build/tools/state.mjs -- 2026-08-05T11:26:12.606Z

- **[medium, line 30] race condition**: appendSection reads and writes the state file non-atomically across multiple processes.
  - Why: When two agents (or tools) invoke state.mjs concurrently, the read-modify-write in appendSection can lose one agent's log line, silently dropping pipeline state updates.
- **[medium, line 108] incomplete commit check**: The commit validity check only verifies that the commit touches the evidence file, not that the commit is newer than the step's START.
  - Why: An agent can start a step, modify an evidence file after the START, and then reference an old random commit that also touched that path—passing the gate despite zero new committed work.
- **[low, line 63] unhandled edge case**: Evidence path can be a directory but freshness check only uses its mtime, which may not change when contents are modified.
  - Why: If a step passes a directory as --evidence and modifies a file inside it, the directory mtime often stays unchanged, causing a false refusal of a legitimate 'done'.

## build/tools/test_execution_blueprint.mjs -- 2026-08-05T11:26:13.852Z

- **[medium, line 30] regex logic error**: The regex /stage_runner\.mjs\s+(\S+)/ captures the first non-whitespace token after the script path, assuming it is the stage-runner name. If the npm script passes an option/flag before the actual runner name (e.g. `stage_runner.mjs --stage S01`), the regex captures `--stage` and the comparison fails.
  - Why: A valid stage whose script is `node build/tools/stage_runner.mjs --stage S01` would be falsely flagged as a runner mismatch (reported as `stage runner is --stage, map declares S01`), causing the blueprint test to fail spuriously.

## build/tools/validate_architecture.mjs -- 2026-08-05T11:26:15.978Z

- **[high, line 25] portability**: Uses process.env.USERPROFILE to locate the Codex skill, which is Windows-only; on Unix-like systems USERPROFILE is unset and the path becomes /.codex/... causing a false 'missing' error.
  - Why: On Linux/macOS, process.env.USERPROFILE is undefined, so codexSkill becomes '/.codex/skills/.system/imagegen/SKILL.md', which almost never exists. The architecture validation will incorrectly fail even when the Codex skill is installed (e.g., under '/home/user/.codex/...').
- **[medium, line 34] unhandled edge case**: Reads package.json without try/catch or existence check, so a missing or malformed package.json throws an uncaught exception instead of being reported as an architecture failure.
  - Why: If package.json is absent or not valid JSON, readJson throws, and the error propagates out of validateArchitecture as an unexpected exception, bypassing the intended error collection and final ARCHITECTURE FAIL report. This is a real risk because package.json is not in the required list and its existence is not pre-checked.
- **[medium, line 41] logic error**: The .gitignore check only accepts exact lines '.env' or '/.env', so fallback patterns that also ignore .env (e.g., '*.env' or '.env.*') cause a false 'not ignored' error.
  - Why: Many projects ignore .env via a wildcard pattern. The current check will flag such a project as failing architecture validation despite .env being effectively git-ignored, leading to spurious failures and requiring manual override.

## build/tools/sync_library_miss_binding.mjs -- 2026-08-05T11:26:18.856Z

- **[high, line 56] stale verdict restamp**: The tool restamps miss verdicts based solely on candidateIds equality; it does not consider candidate content hashes, so if a library asset file is modified (same path/ID), the search result may change but the tool still restamps the old miss without re-review.
  - Why: A library asset file at candidate path X is edited, changing its content but not its path. library_inventory.json now has the same candidateIds for the item, so this tool updates the binding, preserving the stale owned-miss verdict even though a real re-review would have found the match. This silently corrupts the census.
- **[low, line 60] repeated file hashing**: The plan file is hashed (sha and planContentHashFile) inside the per-item loop, reading and hashing the whole plan repeatedly for every item.
  - Why: With ~188 items, the plan file is read and hashed hundreds of times, causing unnecessary I/O and CPU; these hashes should be computed once before the loop.

## build/tools/verify_handoff_authorization.mjs -- 2026-08-05T11:26:20.435Z

- **[medium, line 7] case sensitivity mismatch**: The comparison `grant.episode !== expected` is case-sensitive, but `expected` is uppercased while `grant.episode` is not normalized. If the grant stores the episode in lowercase (e.g., `ep001`), even a valid handoff will be rejected.
  - Why: If the handoff grant was created with a lowercase episode id (which is plausible since the input regex is case-insensitive), the strict inequality will be true and the tool will exit with a false BLOCKED error, blocking a legitimate build.

## build/tools/verify_final_media.mjs -- 2026-08-05T11:26:21.465Z

- **[high, line 26] fail-open validation**: Duration tolerance check silently passes when manifest.totalExpectedSeconds is missing or not a number.
  - Why: Number(undefined) yields NaN, and NaN > 0.75 is false, so a missing totalExpectedSeconds causes the check to pass and an invalid final media is accepted.
- **[high, line 27] fail-open validation**: mtime freshness check silently passes when manifest.createdAtMs is missing.
  - Why: The expression defaults createdAtMs to 0, making mtimeMs < 0 always false, so a stale final file would be accepted if the manifest lacks createdAtMs.

## build/tools/study_competitor.mjs -- 2026-08-05T11:26:21.613Z

- **[high, line 85] Overlapping sections**: Section boundaries can overlap for videos with duration between 120 and 180 seconds, causing the same time range to be counted in multiple sections.
  - Why: For a video with duration D=150, body is defined as [120, Math.max(120, D-60)] = [120,120] (empty), and final_60s is [Math.max(0, D-60), D] = [90,150]. The build_30_120s section is [30,120], so the interval [90,120] is counted in both build_30_120s and final_60s, skewing cutsPerMinute and shot length statistics for those sections.
- **[medium, line 82] Missing duration handling**: meta.duration is not checked for undefined, leading to NaN section boundaries and incorrect cut counts for videos without a duration (e.g., live streams).
  - Why: If meta.duration is undefined, D becomes undefined, and Math.max(120, D-60) and Math.max(0, D-60) produce NaN. Then the section filtering t >= a && t < b with NaN comparisons always returns false, so all section cut counts become 0, masking any actual cuts and producing invalid aggregate data.
- **[medium, line 113] Shot length field corrupted**: shotLength is conditionally set to undefined instead of null, which omits the key from the output JSON and prevents the agent from seeing it as a placeholder to fill.
  - Why: The expression agg.hook_0_30s.cutsPerMinute ? undefined : null sets shotLength to undefined whenever any cutsPerMinute data exists, causing the key to be absent in the serialized JSON. The template intends null placeholders for missing data; undefined silently removes the field, defeating the purpose and confusing the downstream agent.

## build/tools/verify_library_review.mjs -- 2026-08-05T11:26:29.682Z

_DeepSeek response was not valid JSON for build/tools/verify_library_review.mjs_


## build/tools/wm_login.mjs -- 2026-08-05T11:26:30.282Z

- **[high, line 53] silent data loss**: Login response tokens are not validated before writing to .env; if the API returns 200 without access_token or refresh_token, the script writes the strings 'undefined' into .env, corrupting credentials.
  - Why: If the login endpoint returns an error payload with a 200 status (or the API changes response shape), j.access_token and j.refresh_token will be undefined. setEnv stores the literal 'undefined', breaking all subsequent authenticated operations.
- **[medium, line 35] refresh token rotation**: The refresh flow only updates the access token and ignores a new refresh_token if the API rotates tokens, causing future refresh attempts to fail with an invalid/expired refresh token.
  - Why: OAuth refresh endpoints commonly rotate the refresh token. If the response includes a new refresh_token and the old one is invalidated after use, the .env file keeps the stale token. The next refresh will fail, requiring a full login.
- **[medium, line 21] missing error handling**: fs.writeFileSync is called without error handling; if the .env file is not writable (e.g., permission denied, disk full), the script crashes with an uncaught exception, leaving an inconsistent state.
  - Why: A write failure aborts the script without a helpful message, and any partially modified .env (e.g., only one token updated) is left in place, potentially breaking credentials. The script should catch and exit with a clear error.
- **[low, line 27] missing input validation**: The refresh path reads WIKIMEDIA_USERNAME but does not check if it exists; if missing, it sends 'undefined' as the username in the refresh request.
  - Why: If .env was created by an older version that didn't store the username, the refresh request will get a confusing API error. The script should check for its presence and error out with a clear message.
- **[low, line 34] unhandled JSON parse**: res.json() is not wrapped in a try/catch; if the response is not valid JSON (e.g., a gateway error page), the script throws an uncaught exception.
  - Why: The script expects the `token-refresh` endpoint to return JSON. In practice, proxies or network layers may return HTML/plain text with a 200 status. The crash obscures the real error and may leave tokens unchanged or partially updated.

## build/tools/validate_credited_excerpts.mjs -- 2026-08-05T11:26:35.393Z

- **[high, line 31] unhandled exception**: File existence check does not verify that the entry.file is a regular file; reading a directory throws EISDIR.
  - Why: If entry.file points to a directory, sha(file) on line 32 calls fs.readFileSync which throws EISDIR, crashing the tool with an unhandled exception instead of cleanly reporting a validation error.
- **[medium, line 26] type confusion**: manifest.assets is not validated as an array before iteration.
  - Why: If manifest.assets is an object or null (valid JSON but wrong shape), the for...of loop on line 26 throws a TypeError, aborting validation with a stack trace rather than a user-friendly error.
- **[medium, line 44] silent validation gap**: Duration drift check silently passes when entry.durationSec is missing.
  - Why: Number(undefined) is NaN, and NaN > 0.1 evaluates to false, so a missing durationSec never triggers the drift error, allowing an invalid entry to pass validation if durationSec is not a required field.
- **[medium, line 31] symlink escape**: Filesystem path check follows symlinks, allowing path traversal.
  - Why: The check file.startsWith(ROOT + sep) verifies only the resolved string path, not the real path. If entry.file is a symlink inside ROOT pointing outside, fs.readFileSync follows it and reads an external file, potentially leaking sensitive data or causing unexpected behavior.

## build/tools/storyboard_cycle.mjs -- 2026-08-05T11:26:40.046Z

- **[high, line 61] unhandled edge case**: lock() crashes with a TypeError when rs is empty because `hash(last?.storyboard?.beats)` tries to hash undefined.
  - Why: If the policy's minimumDistinctRevisions is 0 or no revisions exist, --lock invokes JSON.stringify(undefined) in hash(), throwing rather than reporting a controlled error about missing revisions.
- **[medium, line 24] logic error**: sceneGraphHash excludes audioAllocations, so a revision that changes only audio bindings is considered unchanged and refuses submission or fails the distinctness check in lock.
  - Why: A producer fixing audio allocation (e.g., changing an allocationId/file for a beat) without touching beats, durationSec, or pacingPlan gets `prior?.sceneGraphHash===graph` in submitRevision, or if it slips past, lock's `new Set(rs.map(...)).size!==rs.length` rejects the cycle because the hashes are identical.

## build/tools/tts_ai33.mjs -- 2026-08-05T11:26:41.124Z

- **[medium, line 29] sentence splitting**: The regex splits sentences at every period, including abbreviations like 'Dr.' or 'Mrs.', fragmenting long sentences and causing false 'Sentence exceeds chunkMaxChars' errors.
  - Why: A narration script with a common abbreviation inside a long sentence will be split; the trailing fragment after the abbreviation can exceed chunkMaxChars even though the original sentence fit, so the tool fails on valid input.
- **[low, line 31] unicode handling**: Sentence length is measured in UTF-16 code units, so emojis or other surrogate-pair characters artificially inflate the count.
  - Why: A sentence containing emojis may be considered longer than chunkMaxChars because each emoji counts as two code units, leading to spurious errors even though the visible character count is within the limit.

## build/tools/verify_transcript_sync.mjs -- 2026-08-05T11:26:42.885Z

- **[high, line 94] missing verification**: Hooks are never checked
  - Why: The tool claims to verify item/hook/safe boundaries but only regexes item and safe beats. A hook's timing drift against the transcript would go undetected, violating the gate's purpose.
- **[medium, line 44] path traversal**: EP from env not validated
  - Why: EPISODE_ID can be set to a malicious path like '../../etc'; path.join with ROOT then reads 'videos/<malicious>/build/transcript/...', allowing arbitrary file reads (e.g., /etc/passwd) if the file exists.
- **[medium, line 98] safe grouping collision**: Safe beats grouped under item numbers 100+ may collide
  - Why: If an item number equals 100+N, its group would also include safe beat N, causing the first beat to be from the safe (or combined) and potentially producing a false mismatch or masking a real one.
- **[medium, line 71] missing announce field**: Missing announce yields NaN drift which passes
  - Why: If an item lacks an announce field, Number(undefined) is NaN and NaN > TOLERANCE_SEC is false, so the check passes silently, allowing a desynced item to pass.

## build/tools/validate_media_plan.mjs -- 2026-08-05T11:26:45.165Z

- **[medium, line 116] silent skip**: B-roll adequacy check silently skips items not found in data.mjs's ITEMS map.
  - Why: If a media plan references an item number (e.g. 'item42') that is absent from build/data.mjs, the validator continues without checking that item's b-roll allocation count. This can allow an under-covered item to pass validation and fail later at audit_layout.mjs's ITEM B-ROLL FLOOR gate.
- **[medium, line 60] false positive risk**: Field-drift check uses JSON.stringify on objects, which is order-sensitive across keys.
  - Why: In a fallback chain, if two items have the same searchPasses/queryFamilies object but with different property insertion orders, JSON.stringify produces different strings and the validator reports a drift error even though the data is semantically identical. This can falsely reject valid plans or cause non-deterministic behavior based on key ordering in the plan file.
- **[low, line 104] missing export**: If data.mjs exists but does not export ITEMS, the b-roll adequacy check silently does nothing.
  - Why: The code uses `dataModule.ITEMS || []`, so when ITEMS is undefined, the list becomes empty and every plan item is skipped by the `continue` at line 116. The validation proceeds without enforcing the b-roll floor, allowing plans that should fail to pass. A missing export should throw rather than silently disable the check.

## build/tools/verify_sfx_review.mjs -- 2026-08-05T11:26:47.387Z

- **[medium, line 1] input validation**: The check for missing --review flag is ineffective because reviewFile is resolved to ROOT when the flag is absent, so it passes the existence check and later fails when trying to read the directory as JSON.
  - Why: If user runs without --review, reviewFile becomes path.resolve(ROOT, '') which equals ROOT (the current directory), which exists. Thus the `if(!file||!fs.existsSync(file))` guard does not throw the intended usage error. Then readJson(reviewFile) attempts to read the directory, causing a cryptic EISDIR error instead of the clear usage message.

## build/tools/verify_generated_media.mjs -- 2026-08-05T11:26:51.747Z

- **[medium, line 18] path traversal**: The manifest entry's `file` field is resolved without restricting to the project root, allowing absolute paths or `..` traversal.
  - Why: A malicious producer could set `entry.file` to an arbitrary absolute path (e.g., a sensitive image outside the project). If the hash matches and the image dimensions pass checks, the review would approve it, potentially approving unintended content.
- **[high, line 18] missing policy validation**: The policy's minimum dimension fields are not validated for existence, so missing fields cause the dimension floor checks to be silently skipped.
  - Why: If `policy.minimumLandscapeWidth` and related fields are undefined, the comparison `(metadata.width||0) < widthFloor` becomes false for any width, so images below the required visibility floor are approved.
- **[medium, line 18] unchecked missing tone score**: The weighted relevance calculation includes the `tone` dimension without requiring it to be present, so a missing tone score is treated as 0 and can push the total below the pass threshold.
  - Why: If a producer omits `tone` from the scorecard but provides all other scores at their minimums, the computed weighted relevance can be below 75 even though the explicitly checked dimensions all meet floors, causing a false rejection.

## build/tools/youtube_meta.mjs -- 2026-08-05T11:26:52.590Z

- **[high, line 25] incorrect quoting in execFileSync**: The probe() function wraps filenames containing spaces in double quotes, but since execFileSync is called with shell:false, those literal quote characters are passed as part of the argument, causing ffprobe to fail for any path with spaces.
  - Why: Any rendered chapter file whose path contains a space (e.g., an episode with a space in its directory name) will fail to probe, triggering the hard-fail exit and preventing YOUTUBE.md from being written.
- **[medium, line 38] unhandled empty manifest**: The script assumes manifest is a non-empty array and immediately accesses manifest[0].id, which throws a TypeError if the manifest is an empty array or missing.
  - Why: If videos/<EP>/chapters/manifest.json exists but is empty or malformed (e.g., []), the script crashes with an uncaught exception instead of printing a clear error, leaving the pipeline in an undefined state.

## build/tools/verify_music_review.mjs -- 2026-08-05T11:26:53.340Z

- **[high, line 1] logic error / type mismatch**: Candidate producerRunId is compared with strict equality to runId. If the producer writes the run ID as a number (e.g., 123) and the environment variable STAGE_RUN_ID is a string ("123"), the comparison is false, so a review generated by the same run is treated as independent.
  - Why: The condition `candidates.producerRunId===runId` fails to detect equality across types, violating the requirement that review must be separate from generation; a malicious or accidental producer could pass its own review.
- **[low, line 1] unhandled input error**: If the CLI is invoked with `--plan` as the last argument (no value), `value("--plan")` returns `undefined`, and `path.resolve(ROOT, undefined)` throws a TypeError with an unclear message.
  - Why: A user can pass `--plan` without a value, causing an unhandled exception instead of a helpful error; this is a robustness defect in argument parsing.

## build/tools/validate_script_package.mjs -- 2026-08-05T11:26:57.037Z

- **[high, line 16] crash on invalid input**: When sources.sources is not an array, the code attempts .map() on it, causing a TypeError.
  - Why: If sources.json has "sources" as an object or string, the validation pushes an error but then executes `(sources.sources||[]).map(...)`. Since the value is truthy and non-array, it lacks .map, so the script crashes with a stack trace instead of reporting the aggregated validation errors.
- **[high, line 18] crash on invalid input**: When beats.beats is not an iterable array, the for-of loop throws, aborting validation.
  - Why: If beats.json has "beats" as an object or number, the script pushes an error but then executes `for(const beat of beats.beats||[])`. Objects and numbers are not iterable, so the script crashes before printing the other validation errors.
- **[medium, line 7] cwd dependency**: ROOT is derived from process.cwd(), which fails if the tool is run from a different directory.
  - Why: The tool expects to be executed from the repository root. If invoked from elsewhere (e.g., scripts/EP001), the path `path.join(ROOT,'scripts',episode)` points to a non-existent directory, causing false 'missing file' errors. A robust implementation should derive the root from the module's location.

## build/tools/verify_media_review.mjs -- 2026-08-05T11:27:57.918Z

- **[high, line 45] fail-open check**: Cross-batch uniqueness enforcement silently skips if history_manifest.json is absent, allowing duplicate assets from earlier batches to pass.
  - Why: If assets/history/history_manifest.json does not exist, the maps are not seeded and the duplicate check is not performed, so a later batch can re-pick an earlier batch's asset without detection. This violates the repo's fail-closed rule.
- **[medium, line 35] duplicated constant**: SELECTED_SHORTLIST_MAX=7 is hardcoded here instead of imported from a shared constant, duplicating the producer's shortlist cap in author_stock_shortlist.mjs and risking drift.
  - Why: If the producer's cap changes, this value will silently go stale (as it already did once, per the comment), allowing shortlists to exceed the intended limit.
- **[medium, line 62] incorrect spacing evaluation**: spacingAllowed is called with priorOwners that may contain string labels (e.g., 'EP001 (earlier batch)') from the manifest, which lack a numeric position; spacingAllowed may ignore or mishandle these entries, allowing back-to-back reuse within the current batch to go undetected.
  - Why: In the manifest seeding loop, owners are stored as strings, while current-batch owners are objects with position. If spacingAllowed expects numeric positions, it may compute NaN or throw, causing the spacing constraint to be bypassed or the tool to fail.

## build/tools/author_library_review.mjs -- 2026-08-05T16:46:25.340Z

- **[high, line 104] manual work loss**: Auto-authored documented-miss entries overwrite existing human-authored entries for the same item when merging, discarding human-added details.
  - Why: If a human has already manually written a documented-miss verdict (with custom reason or extra fields) for an item, a later run with zero candidates will replace it with a generic reason, losing that manual work.

## build/tools/audit_visual.mjs -- 2026-08-05T16:46:46.433Z

- **[high, line 58] correctness / parsing**: The card-host regex requires attributes data-start, data-duration, and style to appear in a fixed order. If the generated HTML has attributes in a different order (a valid and common possibility), the regex will not match and the card will be silently skipped.
  - Why: The pattern `/data-card-id="([^"]*)"[^>]*data-start="([\d.]+)"[^>]*data-duration="([\d.]+)"[^>]*style="([^"]*)"/` expects those three attributes in that exact order. If the HTML generator emits, for example, style before data-duration, the match fails and the card is never audited, leading to false PASS coverage.
- **[medium, line 121] unhandled edge case**: The crop rectangle for contrast sampling is not clamped to the image dimensions. Left/top are clamped with Math.max(0, ...) but width/height are not adjusted, so a card near the right or bottom edge can yield a crop that extends beyond the frame and cause sharp.extract() to throw.
  - Why: For a card with l=1800, w=200, the computed left is 1830 and width is 140, so the crop extends to 1970, exceeding the 1920px frame width. This throws an exception, which is caught and reported as a sampling failure, but it also means the card is not contrast-checked at all, potentially hiding a real defect.
- **[low, line 82] dead code**: The `warns` array is declared and initialized but never used or populated, making it dead code.
  - Why: The code only pushes to `fails`; `warns` is never referenced after initialization, so it serves no purpose and could mislead future maintainers into thinking warnings are being collected.

## build/tools/audit_crossref.mjs -- 2026-08-05T16:46:56.796Z

- **[high, line 76] false positive**: valNormalized only removes commas, not currency/percent symbols as the extractNumbers comment claims; stat values like '$1,600' or '25%' will never match numbers extracted from script/transcript because extraction strips symbols but comparison does not.
  - Why: If a stat value includes a $ or % prefix/suffix, the tool will incorrectly report it as unverified, blocking render even though the number appears in the source.

## build/tools/generate_sfx_ai33.mjs -- 2026-08-05T16:46:56.938Z

- **[medium, line 1] unvalidated input range**: promptInfluence is only checked for finiteness, not clamped to the expected [0,1] range used by the AI API.
  - Why: If the plan provides a value >1 or negative (e.g. 1.5 or -0.2), the API call may reject it or behave unexpectedly, and the script does not guard against this, unlike durationSeconds which is clamped. This is a likely failure for out-of-range plan data.

## build/tools/generate_image_ai33.mjs -- 2026-08-05T16:47:02.119Z

- **[low, line 41] file extension handling**: Extension extracted from URL is truncated to 8 chars and defaults to .png when absent, risking incorrect file type.
  - Why: A URL like 'https://example.com/image.jpeg2000' yields ext '.jpeg2000' truncated to '.jpeg200', and a URL with no extension but JPEG content (e.g., '/image?format=jpeg') saves as .png, causing a format mismatch that downstream tools may misread.

## build/tools/deepseek_sweep.mjs -- 2026-08-05T16:47:02.917Z

- **[high, line 200] silent data loss**: State hash is computed over the full file content, but the model only receives the first 60,000 characters (truncated in reviewFile). This makes the state falsely represent a complete review of the file.
  - Why: For a file larger than 60k chars with a bug only in the tail, the hash changes when the tail is edited, triggering a re-review. The re-review still only sees the unchanged head, so the tail bug is never found, and the state is updated with the new full-content hash, making the file appear reviewed forever.
- **[medium, line 246] stale data**: FINDINGS_JSON is written only once at startup, never after each file review, so it does not mirror the state file after the sweep begins.
  - Why: A programmatic consumer reading build/audit/deepseek_sweep_findings.json during or after a sweep gets the pre-sweep state (hashes and findings counts from before any reviews), not the live ledger, defeating the purpose of the mirror.
- **[low, line 57] input parsing**: If --interval-min is provided without a value (e.g., as the last argument), intervalMin becomes NaN, and sleep(NaN) effectively becomes a zero-delay loop.
  - Why: A user typo like `node deepseek_sweep.mjs --loop --interval-min` causes NaN, which Node's setTimeout treats as a 0ms delay, making the loop spin without sleeping and hammering the DeepSeek API with back-to-back passes.

## build/tools/audit_css_risk.mjs -- 2026-08-05T16:47:09.804Z

- **[high, line 40] regex parsing**: The regex stops at the first '>' even when it's inside a quoted attribute value, so tags with a '>' in an earlier attribute and a later style attribute are missed.
  - Why: An element like <div title="a>b" style="color:red"> will not be matched because [^>]* ends at the '>' in the title value, skipping the style attribute and thus missing a potential risk.
- **[high, line 50] logic error**: The bottom-anchored check treats height:auto and max-height:none as caps, so elements that are actually uncapped are not flagged.
  - Why: An element with height:auto and max-height:none has !s.height false (because "auto" is truthy) and !s["max-height"] false (because "none" is truthy), so the risky pattern is missed and the overflow defect goes undetected.
- **[medium, line 58] incomplete detection**: The flex child check only fires when the element explicitly has a flex value starting with '0 0', missing flex children with default or non-zero shrink that still overflow due to min-width:auto.
  - Why: A flex item with width:200px, no min-width:0, and default flex (shrink:1) can overflow if content is wider, but this tool will not flag it because flex is absent or doesn't match the '0 0' pattern.
- **[low, line 40] quote handling**: The style attribute regex only matches double-quoted values, missing single-quoted ones.
  - Why: An element using style='color:red' is valid HTML but will not be matched, so its inline styles are not checked, causing false negatives.
- **[medium, line 40] context blindness**: The regex scans all HTML text without skipping script or style blocks, so HTML-like strings inside those elements are incorrectly treated as elements.
  - Why: If a <script> contains a string like '<div style="color:red">', the regex will match it and may flag a risk, causing false positives and a hard fail on clean content.

## build/tools/episode_metrics.mjs -- 2026-08-05T16:47:13.115Z

- **[medium, line 149] correctness**: When media_plan.json is missing (or unreadable), beatIds stays null and sourcingBreakdown() does not filter history_manifest.json assets by episode, so totals and tier percentages silently include every episode's assets.
  - Why: If a user runs this script for an episode after the plan file is deleted or fails to parse, the whole history manifest is counted as the current episode's sourcing, inflating totalAssets and skewing tier/real-brand percentages without any warning.
- **[low, line 26] correctness**: Deduplication by runId uses `?? Symbol()` so any run with a missing runId is treated as unique, defeating the dedupe and potentially double-counting entries that appear both in history and lastCompleted.
  - Why: If the stage journal ever contains entries without a runId (e.g., a bookkeeping bug), the same run appearing in both journal.history and journal.lastCompleted would be counted twice in attempts/completedCount/retryCount/medianDurationSec, producing incorrect stage metrics.

## build/tools/audit_text.mjs -- 2026-08-05T16:47:25.214Z

- **[high, line 40] data loss / incorrect tokenization**: Named HTML entities like &eacute; or &rsquo; are replaced with a space instead of decoded to their characters, corrupting the text being spellchecked.
  - Why: If the HTML contains 'caf&eacute;' for 'café', the entity becomes a space, so the word is tokenized as 'caf' and falsely flagged as misspelled. Similarly, '&rsquo;' used for an apostrophe breaks contractions into two word fragments.

## build/tools/chroma_key.mjs -- 2026-08-05T16:47:25.521Z

- **[low, line 46] dead code**: Unused result from img.metadata()
  - Why: The metadata is awaited but never used, adding an unnecessary async operation and potential point of failure.

## build/tools/audit_render_signature.mjs -- 2026-08-05T16:47:26.076Z

- **[medium, line 37] incorrect data source**: The compiled storyboard path is hardcoded to build/storyboard_compiled.json, which is not tied to the episode whose chapters are being audited.
  - Why: If the tool is run for episode B after building episode A, it will measure cut pacing against the wrong compiled scene graph, potentially passing/failing the gate based on unrelated data.

## build/tools/cutout.mjs -- 2026-08-05T16:47:32.412Z

- **[high, line 114] data loss / overwrites input**: When run without --outdir and with --keep-name, the output file path equals the input path for images needing background removal, so execFileSync overwrites the original with the cutout.
  - Why: User runs `cutout.mjs photo.png --keep-name`; since photo.png has no alpha, needsRemoval is true and out is the same file, so hyperframes replaces it, silently destroying the source.
- **[medium, line 39] output name collision**: slug() truncates to 60 chars and converts non-alphanumerics to underscores, so distinct filenames can yield the same slug, causing later outputs to overwrite earlier ones.
  - Why: Files 'a' and 'a!' both become 'a'; if both are in the input set, the second overwrites the first output file without warning.

## build/tools/lib/episode_mode.mjs -- 2026-08-05T16:47:33.361Z

- **[low, line 18] Incorrect type check**: fs.existsSync returns true for directories; a directory named TH.mp4 would be misdetected as a talking-head video.
  - Why: If a directory literally named 'TH.mp4' exists under assets/, resolveEpisodeMode returns talking-head mode even though there is no actual video file, causing downstream consumers to attempt to process a directory as a video and fail confusingly.

## build/tools/lib/files.mjs -- 2026-08-05T16:47:34.578Z

- **[medium, line 49] path traversal via symlink**: assertInside validates path prefix without resolving symlinks, allowing escape via symlinked subdirectories.
  - Why: If a symlink inside root points outside, e.g. root/evil -> /etc, then target root/evil/passwd resolves to a path that starts with root but actually reads/writes outside, bypassing the check and causing potential arbitrary file access.

## build/tools/ec2_render.mjs -- 2026-08-05T16:47:42.157Z

- **[high, line 127] dependency version conflict**: In userData(), the NodeSource setup script installs Node 22, but the subsequent `dnf install -y nodejs ...` may downgrade/replace it with the repository's older Node version, violating the >=22.12 requirement for hyperframes' puppeteer dependency.
  - Why: The NodeSource script runs first and installs a current Node, but the dnf install explicitly lists `nodejs`, which will install the distribution's default package (likely Node 20 on AL2023). This can yield a Node too old for the render job, causing EBADENGINE and a failed render.
- **[high, line 103] silent failure / trap recursion**: In userData()'s `finish()` function, the log and done uploads use `aws s3 cp ... 2>/dev/null` without `|| true` or protected conditions, so any failure triggers the ERR trap, which calls `finish` again, risking infinite recursion and preventing the done marker from being written.
  - Why: If the upload of worker.log or done fails, the command returns non-zero, triggering the ERR trap. The trap invokes `finish FAIL` again, which attempts the same uploads, potentially looping indefinitely or leaving the orchestrator to time out with no done marker, resulting in a black-box failure.
- **[medium, line 165] missing file assumption**: stageChapter() unconditionally calls fs.copyFileSync on `input-video.mp4`; if a chapter lacks this file, the render fails for that chapter.
  - Why: The function assumes every chapter has an input-video.mp4. If any chapter omits it (e.g., a text-only chapter or different asset name), the script throws immediately, aborting that chapter's render with no clear recovery path.
- **[low, line 35] argument parsing**: `--timeout-min` provided without a value silently defaults to 35 instead of erroring, which can hide user mistakes.
  - Why: If the user passes `--timeout-min` as the last argument, argv[argv.indexOf+1] is undefined, which is considered null by the `== null` check, so the default 35 is used. This is misleading; a missing value should be an error.
- **[low, line 60] dead code**: userData() takes a `chId` parameter but never uses it inside the generated script.
  - Why: The `chId` argument is passed but not referenced in the UserData bash script, indicating dead code that can be removed to avoid confusion.

## build/tools/lib/freshness.mjs -- 2026-08-05T16:47:43.619Z

- **[medium, line 37] race condition**: No locking around read-modify-write; concurrent stampFreshness calls for the same file can lose updates.
  - Why: If two processes call stampFreshness for the same file simultaneously, both read the same stale doc, each merges its own extra, then each writes and renames; the last rename wins, silently discarding the other process's extra fields.

## build/tools/audit_prose.mjs -- 2026-08-05T16:47:44.822Z

- **[high] security**: SVG path resolution does not prevent internal `..` segments after the initial `../` stripping, allowing reads of arbitrary files outside ROOT.
  - Why: A malicious chapter HTML can reference an SVG like `assets/../../etc/passwd.svg`; the regex matches it, no `../` is stripped because it doesn't start with `../`, and `path.join(ROOT, rel)` resolves to a file outside the project, which the script then reads and scans.
- **[low] correctness**: If `chaptersDir` exists but is a file, `fs.readdirSync` throws an uncaught exception, crashing the script.
  - Why: A user could pass a path to a file; `fs.existsSync` returns true, then `fs.readdirSync` throws, and since there is no try/catch, the process crashes with a stack trace instead of a proper error message.
- **[low] logic**: Duplicate-key lint does not handle regex literals, so braces inside a regex can corrupt the brace-depth stack and cause missed or false duplicate-key errors.
  - Why: If data.mjs contains a regex literal such as /[{]/ (or any with braces), the brace counting treats those braces as object delimiters, possibly popping the stack early and preventing detection of a real duplicate key or falsely flagging one.

## build/tools/audit_semantic_frames.mjs -- 2026-08-05T16:47:45.982Z

- **[high, line 212] path traversal**: Beat ID from final.json is used directly in frame path construction without sanitization, allowing path traversal via '..' or absolute paths.
  - Why: A malicious or malformed beat ID such as '../evil' in build/storyboard/final.json causes framePath to write outside build/semantic_qa/<EP>, overwriting arbitrary files under the project root during extraction.
- **[medium, line 195] duplicate beat id**: No check for duplicate beat IDs when building windows; multiple beats with the same id cause the later frame to overwrite the earlier one, silently dropping coverage.
  - Why: If final.json contains two beats with id 'item1_shot01', the frame file <beat>.png is overwritten by the second extraction, and the review_sheet.json ends up with two rows referencing the same file and hash, causing --verify to fail and losing the first beat's frame.

## build/tools/briefing.mjs -- 2026-08-05T16:47:48.780Z

- **[high, line 56] silent data loss**: fs.writeFileSync(cpPath + '.template', ...) unconditionally overwrites any existing channel_profile.json.template whenever channel_profile.json is missing, silently destroying user edits.
  - Why: If a previous run created the template and the user started filling it out, running briefing again (e.g., after accidentally deleting channel_profile.json or at the start of a new session) clobbers the partial work with the default template, losing all customization without any warning.
- **[medium, line 76] unhandled edge case**: JSON.parse(fs.readFileSync('build/config/provider_registry.json')) is unguarded; a missing or malformed file crashes the script with an unhandled exception.
  - Why: If build/config/provider_registry.json is absent (e.g., incomplete checkout) or contains invalid JSON, the entire briefing terminates with a stack trace instead of a graceful, informative error, preventing any briefing output.

## build/tools/audit_sequence.mjs -- 2026-08-05T16:47:50.944Z

- **[medium, line 81] Incorrect media type classification**: The same-fetched-tier check classifies media only as video or still, so animated-graphic media (e.g., mediaType 'image' with motionTreatment 'animated-graphic') is treated as neither, and consecutive such clips from the same source can be falsely flagged as 3+ consecutive stills.
  - Why: If three beats use the same source with animated-graphic images, isVideo and isStill both return false, so they are considered 'same type' and the hard failure triggers incorrectly, blocking the lock even though the sequence has motion.
- **[low, line 61] Creator lookup may fail**: creatorOf() maps manifest entries by m.name but looks up by path.basename(file). If the manifest stores full paths or relative paths with directories, the lookup never matches and the same-creator warning is silently skipped.
  - Why: If the stock manifest's name field is e.g. 'assets/stock/foo.png' but the media file is 'assets/stock/foo.png', basename gives 'foo.png', which does not match, so adjacent clips from the same creator are never warned about.

## build/tools/audit_all.mjs -- 2026-08-05T16:47:51.618Z

- **[high, line 380] false positive**: Near-dupe gate compares all asset references (src/url) in a chapter, not just scheduled full-frame elements, so recurring logos/icons/backgrounds that are intentionally identical will be flagged as near-dupes.
  - Why: Every chapter reuses the same brand logo, section header, or background across slides; these are not cosmetic variants but intentional reuse. The gate as written fails the audit on the first such pair (MAD below threshold), blocking legitimate renders.
- **[medium, line 102] platform**: FFPROBE_PATH is hardcoded to a Windows-only path (node_modules/ffprobe-static/bin/win32/...), so on macOS/Linux the loop-visibility probe always fails, making the audit fail spuriously.
  - Why: The tool is cross-platform (it checks process.platform for npx.cmd), but this path ignores platform. On any non-Windows host, execFileSync cannot find ffprobe.exe, every stock-pool duration check returns null, and the loop-visibility gate reports a hard FAIL.
- **[low, line 255] path traversal**: In media_census validation, `path.resolve(ROOT_DIR, census[key])` does not constrain the resolved path to ROOT_DIR, so a malicious or corrupted census can point to any file outside the repo.
  - Why: If a compromised producer writes a census with plan: "../../../../etc/hosts", the tool will read that file and compare its SHA-256, performing an arbitrary file read outside the repository, which is an unintended security boundary violation.

## build/tools/audit_gate_security.mjs -- 2026-08-05T16:47:52.319Z

- **[medium, line 106] missing interpreter variant**: The interpreter pattern only matches `node` and `python`, not `python3` or `python2`, so scripts that invoke `python3` to run a build/ file are not detected as untracked production targets.
  - Why: If a package.json script uses `python3` to execute a build/ file, the regex `/(?:^|\s)(?:node|python)\b/g` will not match `python3` because the word boundary after `python` prevents matching when followed by '3'. As a result, the audit misses that the target is an untracked production target, allowing a build/ file to be executed via package.json without being in the gate tiers.

## build/tools/author_grocery_media_plan.mjs -- 2026-08-05T16:47:56.071Z

- **[medium] timing-drift**: If the hook section has a cue in TOPICS, resolveOrderedCues overwrites the manually set boundaryStart['hook']=0 with the cue's start time, which may be >0, shifting all downstream section boundaries and timestamps.
  - Why: When a hook cue resolves to a non-zero start (e.g., due to leading silence in the transcript), the hook's start becomes that value instead of 0, so the first shot's timelineStartSec is not 0 and all subsequent section starts drift, violating the locked 0-origin timeline and risking the timing-drift incident class this file explicitly claims to remediate.
- **[low] dead-code**: searchTerms contains branches for mediaType 'brand-logo' and 'document' that are never reached because shotClass never returns those mediaTypes, and for document beats the returned terms are unused because documentaryPasses is used instead.
  - Why: The function is always called, but for document beats its result is discarded, and the brand-logo/document branches are dead code that could mislead maintenance and waste computation.

## build/tools/lambda_render.mjs -- 2026-08-05T16:48:04.943Z

- **[high, line 91] logic error**: The .mp4 to .webm conversion loop only scans direct children of stageDir, ignoring subdirectories such as assets/video.mp4. Referenced media files copied into subdirectories are never converted, leaving .mp4 files that Lambda's Sparticuz Chromium cannot decode.
  - Why: If the chapter HTML references a video via assets/video.mp4, the staging step copies it to stageDir/assets/video.mp4, but the loop at line 91 checks only fs.readdirSync(stageDir) (top-level entries). The file remains .mp4, and the Lambda plan step fails (architectural limitation), causing the entire render to fail.
- **[medium, line 160] error handling**: execFileSync("ffprobe", ...) is not wrapped in try/catch. If ffprobe is missing or exits non-zero, the script throws an uncaught exception, skipping the fail state-log and S3 cleanup.
  - Why: When ffprobe is not installed or the downloaded file is corrupt, execFileSync throws an error. This bypasses the code that records the failure and removes the S3 object, leaving an orphaned object and no failure record in PIPELINE_STATE.
- **[low, line 35] portability**: The AWS_BIN fallback hardcodes a Windows-only path (C:\Program Files\...) and uses it on any platform if 'aws' isn't on PATH. On macOS/Linux, this points to a non-existent executable, resulting in a confusing spawn error instead of a clear 'aws not found'.
  - Why: If the script runs on a Unix-like system where the AWS CLI is not on PATH (e.g., a fresh developer install), it will attempt to execute 'C:\Program Files\Amazon\AWSCLIV2\aws.exe', which does not exist, and the spawn fails with ENOENT rather than a user-friendly message.
- **[low, line 99] correctness bug**: The HTML replacement uses f.replace(".", "\\.") which only escapes the first period in filenames. For a filename with multiple dots (e.g., 'video.v1.mp4'), the resulting regex incorrectly matches arbitrary characters instead of the literal filenames, corrupting the HTML reference.
  - Why: If the staged media file is named with more than one dot, the regex becomes something like 'video\.v1.mp4' (the last dot is unescaped). This will match strings like 'videoXv1.mp4' or fail to match the exact name, so the .webm reference is not correctly substituted, and the Lambda may still see a stale .mp4 reference.

## build/tools/audit_layout.mjs -- 2026-08-05T16:48:05.153Z

- **[medium, line 230] incorrect binary path**: In the GATE 2K cutout alpha check, the code uses `process.env.FFMPEG_PATH || "ffmpeg"` instead of the previously defined `FFMPEG_PATH` constant, which already includes a fallback to `node_modules/ffmpeg-static/ffmpeg.exe`.
  - Why: If the FFMPEG_PATH environment variable is unset (the common case), this falls back to the string "ffmpeg" rather than the reliable local static binary, so on systems without ffmpeg on PATH the exec will throw, the cutout will be marked CUTOUT UNPROBEABLE (a warning), and the alpha-verification gate will silently skip its hard-fail checks, allowing an opaque cutout to ship.
- **[low, line 150] path traversal via internal `..`**: Asset existence checks strip only leading `../` from paths before joining with ROOT/chapter directories, leaving internal `..` segments intact.
  - Why: An asset path like `assets/../../etc/passwd` or `foo/../bar.png` would escape the intended directory when joined with `path.join`, allowing a file outside the project to be silently considered present or absent, potentially masking a missing asset or referencing an unexpected file. Since the HTML is generated by the pipeline the practical risk is low, but it is a genuine path-handling defect in a security-sensitive position.

## build/tools/lib/handoff_guard.mjs -- 2026-08-05T16:48:05.668Z

- **[high, line 13] race condition**: Handoff grant update is a non-atomic read-modify-write; concurrent invocations of guarded tools can lose usage records, allowing a tool to be authorized more than once.
  - Why: If two tools run in parallel, both read the grant file before either writes, each appends only its own name to usedTools, and the last rename overwrites the other's update. The unreported tool can then run again, violating the one-time authorization guarantee.

## build/tools/fetch_history_media.mjs -- 2026-08-05T16:48:09.694Z

- **[high] silent failure**: In materializeStrips, if a shortlisted candidate id is not found in the candidates sheet, the worker throws an error but runBounded swallows it into results and materializeStrips never inspects results, so the missing candidate is silently ignored.
  - Why: A typo'd shortlist entry produces no strip and no error, and the later apply step fails with a cryptic 'candidate not found' after all striping work is done, wasting time and hiding the root cause.
- **[medium] overly strict failure**: In buildCandidates, a provider missing its API key increments hardFailures, which immediately aborts the entire batch even if other providers supply enough candidates. This contradicts the stated policy that a single provider outage should be non-fatal when the candidate floor is met.
  - Why: If any provider in the registry lacks a key (e.g., a new provider added but not yet configured), the whole run fails even though items may have sufficient candidates from other providers, blocking legitimate work.
- **[medium] stale manifest path**: In applySelections, when transfer.detectedKind changes the output extension (e.g., document to .pdf or image to .jpg), job.dest is mutated but the entryBase.file field was already set to the old path, so history_manifest.json will record a stale path that does not match the actual written file.
  - Why: The final manifest will point to a non-existent or wrong file, causing downstream verification or playback failures that are hard to trace.
- **[low] incomplete face check**: rejectIfClipHasFace samples at most 6 frames at fps=1/2, covering only the first 12 seconds of a video. The comment claims it samples the whole clip, so a face appearing later would be missed.
  - Why: A presenter-style talking head appearing after the first 12 seconds would not be detected, allowing a disallowed YouTube-transformative clip to pass review.

## build/tools/lib/media_review_ledger.mjs -- 2026-08-05T16:48:24.914Z

- **[medium, line 110] race condition**: read-modify-write of the ledger file is not atomic; concurrent writers can lose entries.
  - Why: Two processes can both read the same ledger document, each add its own entry, then write; the last write wins, dropping the other process's entry. This can happen when parallel fetches record verdicts, losing ledger history (a time/quota optimization).
- **[medium, line 58] data loss on corrupted file**: readLedger silently returns an empty ledger on parse error, then recordLedgerVerdict overwrites the original file, discarding all prior entries.
  - Why: If media_review_ledger.json becomes corrupted (e.g., partial write due to crash or disk error), readLedger returns {schemaVersion:1, entries:{}}. The next recordLedgerVerdict call reads that empty doc, adds its one entry, and writes the file, permanently losing all previously recorded verdicts and reuse counts. This is silent and irreversible.

## build/tools/lib/gate_integrity.mjs -- 2026-08-05T16:48:32.807Z

- **[high, line 111] security**: The gate integrity manifest (build/gate_manifest.json) is not itself protected by the integrity mechanism; it is absent from GATE_FILES_HARDCODED/AUTO and its content is not authenticated. An agent with filesystem write access can modify a gate file and simultaneously rewrite the manifest to match, bypassing the required user reapproval.
  - Why: If an agent edits a HARDCODED gate (e.g., a validator) and also edits build/gate_manifest.json to update the stored hash for that file, subsequent verifyGateIntegrity() calls will see no drift and the unauthorized change passes without user review. The manifest is just a JSON file writable by anyone who can write to the repo, and there is no separate signature or out-of-band verification.

## build/tools/lib/env.mjs -- 2026-08-05T16:48:33.273Z

- **[medium, line 8] parsing**: UTF-8 BOM at start of .env file causes the first variable to be silently ignored.
  - Why: If the .env file begins with a byte order mark (common on Windows), the first line starts with '\uFEFF' so the regex /^([A-Za-z_][A-Za-z0-9_]*)=/ does not match and the variable is not loaded.
- **[low, line 22] parsing**: Multi-line quoted values are incorrectly terminated when an intermediate line contains a quote character that is not the closing delimiter.
  - Why: The continuation loop checks only the new line (rest = rawLines[i]) for the closing quote, not the accumulated value. If a value spans multiple lines and a later line contains a quote (e.g., a JSON string), the loop stops early, truncating the value.

## build/tools/llm_draft_text.mjs -- 2026-08-05T16:48:35.013Z

- **[high, line 115] runtime error**: The doc-consolidation loop never calls the LLM; it tries to read result.text from a null result.
  - Why: In runDocConsolidation, `result` is initialized to null and never assigned inside the while loop, so the first iteration accesses result.text on line 115, throwing a TypeError and crashing the tool before any draft is written.

## build/tools/lib/invocation_log.mjs -- 2026-08-05T16:48:59.545Z

- **[high, line 22] Concurrency / stale lock handling**: The lock cleanup condition never triggers for locks younger than 20 seconds, but the retry loop only lasts 10 seconds, so a crashed process's lock will never be removed within the retry window and the tool always fails with a lock timeout.
  - Why: If a process crashes and leaves a .lock file, a subsequent process starting within 20 seconds will see the lock, find it younger than 30000ms, and retry for only 10 seconds (400 attempts * 25ms). The lock only becomes stale after 30 seconds, which is beyond the retry duration, so the stale-file cleanup never fires and the process throws 'lock timeout', breaking the build.
- **[medium, line 25] Performance (claimed fix not applied)**: The comment says the full O(n) validateChain() is no longer called, but it still is at the start of every mutate(), so the O(n^2) behavior remains.
  - Why: The optimization described in the comment (lines 28-31) is incomplete: each mutate() still calls validateChain(log) on line 25, which walks the entire ledger. Over a run with hundreds of tool invocations, this still yields O(n^2) total work, contrary to the stated fix.

## build/tools/media_library.mjs -- 2026-08-05T16:49:00.313Z

- **[medium, line 90] counter increment bug**: When an identical file is re-registered, timesReused is assigned `(existing.timesReused || 1)` instead of being incremented, so it never grows beyond 1.
  - Why: If the same bytes are registered again via registerEntry(), the reuse count stays stuck at 1 (or 0) regardless of how many times it's reused, producing incorrect usage statistics that other tooling may rely on.

## build/tools/lib/plan_binding.mjs -- 2026-08-05T16:49:04.888Z

- **[medium, line 60] Path traversal**: supersessionCovers resolves snapshotPath from ledger-controlled hop.fromSnapshot and only checks the string prefix against root, not the real path; a symlink inside the repo pointing outside will be followed, reading arbitrary files.
  - Why: If an attacker can create a symlink (e.g., 'link_to_passwd') in the repo and a ledger entry with fromSnapshot='link_to_passwd', the code will read the target file if its content hash matches the current plan (or even just attempt to read it, causing I/O errors). Also, when root = '/', every absolute path passes the check.
- **[low, line 73] Race condition**: planBindingValid reads the plan file multiple times without a consistent snapshot; if the plan changes between reads, the sha256 match and content-hash match may refer to different versions, leading to an incorrect validity decision.
  - Why: Under concurrent modification (e.g., a watch process rewriting the plan), the first check could see an old sha, then a new content hash that coincidentally matches, or vice versa, accepting a binding that should be invalid.

## build/tools/preflight_documentary.mjs -- 2026-08-05T16:50:31.520Z

- **[medium, line 22] error handling**: Unhandled exception when reading production_mode.json; malformed or unreadable JSON crashes the script instead of being reported as a failure.
  - Why: If production_mode.json is not valid JSON or is unreadable (e.g., permission error), readJson throws, and since there is no try-catch, the script terminates with a stack trace. This bypasses the intended FAIL/exit logic and the final error message, making the failure obscure.
- **[medium, line 22] validation gap**: Production mode file is only checked for existence, not for required fields; an empty/malformed object still passes preflight.
  - Why: If production_mode.json exists but contains e.g. {} or {mode: null}, the code logs PASS and proceeds, even though the episode and mode are not declared. This violates the fail-closed principle and can allow production to proceed without a valid production mode.

## build/tools/opencode_sweep.mjs -- 2026-08-05T16:50:45.185Z

_DeepSeek response was not valid JSON for build/tools/opencode_sweep.mjs_


## build/tools/llm_draft_storyboard.mjs -- 2026-08-05T16:50:45.627Z

- **[high, line 92] prompt template bug**: The chunk prompt's JSON example contains a literal `"status": "pass"|"fail"` which is invalid JSON syntax, not a placeholder. The model is told to imitate this schema, so it may produce malformed JSON, causing `JSON.parse` to throw and the tool to exit without writing the draft.
  - Why: When the LLM copies the provided example (as it is instructed to do), it will output `"status": "pass"|"fail"` literally, which is not valid JSON. This triggers the strict `JSON.parse` failure path (process.exit(1)), aborting the review before the draft is written. Even if the model understands intent, the malformed instruction risks inconsistent output.

## build/tools/lib/render_fingerprint.mjs -- 2026-08-05T16:50:48.676Z

- **[high, line 13] Incomplete HTML asset parsing**: The regex only matches quoted src/href attributes and url(...) with optional quotes, missing unquoted attributes (e.g., <img src=logo.png>) and other URL-bearing attributes like srcset, poster, or video/audio source.
  - Why: A chapter HTML that uses unquoted attributes or srcset (common for responsive images) will have those referenced files omitted from the fingerprint. When such a file changes, the fingerprint remains unchanged, causing stale cache validation or missed rebuilds.
- **[medium, line 20] Root-relative URL mishandling**: Root-relative URLs (starting with '/') are treated as absolute filesystem paths, resolved against the filesystem root, and then fail the containment check unless the project root is also the filesystem root.
  - Why: A reference like href="/assets/logo.png" (commonly used to refer to a site root) will resolve to /assets/logo.png. If the project root is e.g. /home/user/project, this throws an "escapes project root" error, failing the build instead of resolving against the project root.

## build/tools/lib/transcript_cue.mjs -- 2026-08-05T16:51:05.673Z

- **[high, line 61] empty cue tokens**: findCue returns a match for empty cueTokens arrays (e.g., empty or whitespace-only cue strings), silently producing a wrong timestamp instead of failing closed.
  - Why: If a caller passes an empty cue (e.g., "" or a string that tokenizes to zero tokens), tokenize returns [], and the while loop condition `matched < cueTokens.length` is false. The code then hits `if (matched === cueTokens.length)` which is 0===0, returning {idx: fromIdx, endIdx: fromIdx-1}, so resolveCue will incorrectly return the start time of the first word at/after fromIdx. This violates the module's documented fail-closed behavior and can silently cause downstream timestamps to be wrong.

## build/tools/audit_content_dupe.mjs -- 2026-08-05T16:51:05.675Z

- **[high, line 60] regex termination bug**: The termination lookahead in hostRe requires the next card-host/cc-bar to have exactly `class="card-host"` or `class="cc-bar"` (no extra classes) due to `\b"` after the class name.
  - Why: This causes the lazy capture to not stop at cards with additional classes (e.g., `class="card-host clip"`), swallowing subsequent cards and merging their content into the previous card, leading to incorrect text and timing for duplication analysis.

## build/tools/media_library_census.mjs -- 2026-08-05T16:51:09.744Z

- **[high, line 60] silent data loss**: The walk function ignores symbolic links (both files and directories) because it only checks entry.isDirectory() and entry.isFile(), and treats symlinks as neither. Any symlinked media file or directory in a configured library root will be omitted from the inventory.
  - Why: Media libraries commonly use symlinks (e.g., for shared or mounted assets). Since the script silently skips symlinks, the inventory will be incomplete, causing downstream stages to miss assets and potentially fail or produce incorrect output.
- **[medium, line 113] stale file collision**: The temporary file is written with flag 'wx', which fails if the file already exists. If a previous run crashed after writing the temporary file but before renaming, the next run will throw an EEXIST error and abort.
  - Why: If the process is killed between fs.writeFileSync and fs.renameSync, the temporary file (e.g., 'library_inventory.json.<pid>.tmp') remains. On the next run, even with a different pid, the same temporary path won't collide (pid differs), but if the previous process had crashed, the file with that exact pid might remain if the pid is reused later. More importantly, if multiple runs happen in the same process (e.g., in watch mode) or if the system reuses pids quickly, the stale file will cause a crash. This is a real robustness defect that interrupts the tool with an unclear error.

## build/tools/prepare_gpt_image_prompt.mjs -- 2026-08-05T16:51:10.866Z

- **[medium, line 53] missing directory creation**: Script does not ensure build/image_prompts exists before writing the packet and .txt file.
  - Why: If the directory does not exist (e.g., fresh checkout), writeJson and fs.writeFileSync throw ENOENT, breaking the build.
- **[medium, line 45] type error on requiredElements**: Assumes requiredElements is an array, but only checks truthiness/length; a string value causes TypeError on .join().
  - Why: If the brief contains requiredElements as a string (e.g., 'flag and tent'), the code calls join which does not exist, crashing the tool.

## build/tools/llm_review_frames.mjs -- 2026-08-05T16:51:21.372Z

- **[medium, line 56] Path validation**: The path resolution allows an empty `frame.frame` to resolve to the project root, which passes the traversal check but is a directory, causing a cryptic EISDIR failure when read.
  - Why: If a review sheet entry has an empty or missing `frame` field, `path.resolve(ROOT, "")` returns ROOT, the check on line 57 passes (since `framePath === ROOT`), and `fs.readFileSync` on line 59 attempts to read the directory, throwing and stopping the entire run.

## build/tools/lib/provider_essentiality.mjs -- 2026-08-05T16:51:28.007Z

- **[medium] stale stamp handling**: loadDegradedProviderIds treats a stamp with a missing or invalid expiresAt as non-stale, so it can suppress a provider indefinitely from a malformed/old stamp instead of failing closed to an empty set.
  - Why: If a preflight stamp has schemaVersion >=3 but lacks a parseable expiresAt (e.g., the producer bug or a corrupted file), Date.parse returns NaN, Date.now() < NaN is false, and the check `!stamp.expiresAt && ...` is false, so the function returns the degraded list rather than an empty set. This violates the documented 'Missing/old-format/stale stamp -> empty set' behavior and can silently skip a provider that was never checked this run.

## build/tools/lib/llm_client.mjs -- 2026-08-05T16:51:31.642Z

- **[high, line 330] race condition**: Spend ceiling check and ledger append are not atomic: two concurrent calls for the same episode can both read the same spend total, both pass the ceiling check, and then both append, exceeding the per-episode USD ceiling.
  - Why: If two LLM tasks for the same episode run concurrently (P5 parallelism), both read llm_spend.json via episodeSpendTotal(), both see spentSoFar < ceilingUsd, both proceed to call the API and then both append their cost, so the combined spend exceeds the ceiling without any error.
- **[high, line 340] cache poisoning**: jsonMode is not part of the cache key, so a response cached under the same prompt with jsonMode:false can be served to a jsonMode:true call, returning unparseable text.
  - Why: A task that is called sometimes with jsonMode:true and sometimes false (e.g. media-review) shares the same cache entry because key only includes task, model, promptText, schemaVersion, maxTokens. If a non-JSON response from a jsonMode:false call gets cached (it is always cached since !jsonMode), a later jsonMode:true call will read that cache, get non-JSON text, and fail JSON.parse in the caller — even though the API would have produced valid JSON.
- **[medium, line 69] lock management**: withSpendLedgerLock creates a lock directory that is never cleaned up if a process crashes; a leftover lock dir makes every future run wait 15 seconds and then throw, permanently blocking the pipeline.
  - Why: If a process dies while holding the lock (e.g. kill -9, OOM), the lock directory remains. Every subsequent run enters the for(;;) loop, hits EEXIST, waits until the 15s deadline, and then throws 'lock held past 15s'. The only recovery is manual deletion — an unhandled production failure.

## build/tools/refresh_capabilities.mjs -- 2026-08-05T16:51:32.728Z

- **[low, line 22] Fail-closed violation**: If llm_routing.json has no tasks entries (e.g., an emptied object), the tool silently writes an empty provider_capabilities.json and exits success.
  - Why: A misconfigured routing file will cause the refresh to overwrite a previously valid capabilities file with an empty one, masking the misconfiguration and defeating the fail-closed policy that a refresh should fail if there is nothing to validate.

## build/tools/lib/llm_rate_tracker.mjs -- 2026-08-05T16:51:36.495Z

- **[high, line 127] incorrect rate-limit calculation**: TPM retry time is computed as the oldest entry's expiry, which does not account for remaining tokens that still exceed the limit.
  - Why: If multiple calls within the minute have cumulative tokens above the TPM limit, waiting only for the oldest entry to expire may still leave the sum at/above the limit, causing the orchestrator to retry too early and hit 429s.
- **[medium, line 30] cache not scoped to file path**: The in-memory cache is a single variable keyed only by mtime, not by file path, so using multiple roots in one process returns cached data from the wrong file.
  - Why: If readUsage(root1) populates the cache, then readUsage(root2) is called and root2's file has the same mtime or does not exist, it will return root1's data, leading to incorrect availability decisions.
- **[medium, line 193] race condition in reservation release**: releaseReservation always pops the last element of the in-flight array, so if calls complete out of order, it removes the wrong reservation and leaves the correct one, corrupting in-flight counts.
  - Why: With multiple concurrent calls on the same key, call A and B reserve, then A completes first and calls release, it pops B's reservation, leaving A's counted as still in-flight, under-counting actual usage and potentially allowing overshoot.

## build/tools/register_generated_media.mjs -- 2026-08-05T16:51:46.116Z

- **[high, line 28] matching logic**: When a plan item specifies manifestName but not file, the fileMatch is computed as false (because item.file is undefined) and the code requires both name and file to match, so no manifest entry ever matches.
  - Why: A plan item with only manifestName set will always fail with 'manifest entry missing' even when a valid entry with that name exists, because the code always requires both matches when nameMatch is not null.
- **[medium, line 31] data loss**: If a plan item lacks manifestName, `entry.name` is overwritten with `undefined`, losing the existing name in the manifest.
  - Why: When a plan item matches by file only, the manifest entry's name is set to undefined, corrupting the manifest and potentially breaking downstream steps that expect a name.

## build/tools/lib/sourcing_policy.mjs -- 2026-08-05T16:51:47.801Z

- **[medium] validation logic**: The literal-subject search-pass validation checks the query against all meaningful terms in the intentSource, not specifically the required subject, and its fallback only triggers when intentTerms is empty, not when queryTerms is empty. This lets queries that omit the subject pass and rejects queries that contain a short subject when other long words are present.
  - Why: For an item with mustShow ['bread'] and visualIntent 'a woman reading a label', the query 'woman reading' shares terms with intentTerms and passes despite naming no product. Conversely, for intentSource 'dog bowl', the query 'dog' has no >=4-char term so queryTerms is empty, and since intentTerms is non-empty (from 'bowl') the fallback never runs, producing a false failure.

## build/tools/lib/stage_journal.mjs -- 2026-08-05T16:51:51.334Z

- **[high, line 206] logic error**: stageTrustworthy does not treat 'parked' as untrustworthy, so a stage that yielded for human review is considered trustworthy.
  - Why: If a stage ends with status 'parked' (no active run), the last history event is 'parked'. The check only rejects 'failed' or 'interrupted', so it returns ok:true. Downstream consumers then trust output that is not complete.
- **[medium, line 35] data loss**: redact() redacts any token longer than 120 chars consisting of [A-Za-z0-9._~-], even if it's not a secret, discarding legitimate journal data.
  - Why: A long file path or non-secret token without slashes would be replaced with '[REDACTED]' in command/evidence records, losing potentially useful debugging info.

## build/tools/lib/provider_clients.mjs -- 2026-08-05T16:51:56.111Z

- **[high, line 49] cache key incompleteness**: Provider cache key omits all options.item fields except orientation, so searches differing only in per-item options (e.g. youtubeMaxDurationSec, domain) reuse a stale cached result.
  - Why: For YouTube, a query with item.youtubeMaxDurationSec=120 is cached; a later call with the same query but youtubeMaxDurationSec=300 hits the same cache file and returns the 120s-filtered list, silently discarding valid longer videos. Similarly, Brandfetch uses item.domain which is not cached, so different domains for the same query return the wrong brand's assets.
- **[medium] results capped below limit**: YouTube provider caps the number of detailed candidates to at most 12 (detailSlots = Math.min(limit * 2, 12)), so for a requested limit > 12 it returns at most 12 candidates.
  - Why: If a caller asks for 20 videos, only 12 detail fetches occur and the final slice(0, limit) yields 12, not 20. This reduces the candidate pool below the requested size, potentially missing suitable sources.
- **[low] pagination token type inconsistency**: NARA provider sets next to a numeric offset (total > Math.min(limit,100) ? Math.min(limit,100) : null) while all other providers return a string URL or cursor, likely breaking pagination in consumers expecting a string.
  - Why: If the caller treats next as a URL string, a number like '10' is not a valid URL and will cause a request error or be ignored, preventing proper pagination for NARA results.

## build/tools/register_credited_excerpt.mjs -- 2026-08-05T16:52:03.037Z

- **[medium, line 63] race condition**: Manifest update is not atomic across concurrent invocations; two instances can both read the existing manifest, modify, and write, losing one entry.
  - Why: If two producers run this tool simultaneously (e.g., parallel CI jobs), both read the existing manifest, each adds its own entry, and the last write wins, silently dropping the other entry.
- **[low, line 16] symlink bypass**: The check on source file path does not resolve symlinks, so a symlink inside the project can point to an external file and pass validation.
  - Why: An attacker can create a symlink like assets/foo.mp4 -> /etc/passwd inside the repo; --source-file assets/foo.mp4 passes inside(), and ffmpeg then reads the external file, potentially leaking its content.
- **[low, line 63] stale temp file**: Using flag 'wx' for manifestTemp fails if a leftover temp file from a previous crash exists with the same PID, causing the tool to fail unnecessarily.
  - Why: If a prior run crashes after creating the temp file but before renaming it, a later run that gets the same PID will get EEXIST from writeFileSync and abort without a clear error.

## build/tools/production_mode.mjs -- 2026-08-05T16:52:05.047Z

- **[medium, line 32] argument parsing**: Mode is detected by scanning all argv for any value matching a mode string, so a flag value (e.g., --reason "codex-only") can be misinterpreted as the mode.
  - Why: A command like `production_mode.mjs --episode EP001 --reason "codex-only"` (without a positional mode) will set mode='codex-only' and declare it, even though the user never intended to set a mode. This can lead to an incorrect production_mode.json.
- **[medium, line 98] gate verification ordering**: Gate integrity is verified before the new mode declaration is written, so for a mid-episode mode switch the verification runs against the old mode's state, not the new mode being declared.
  - Why: If verifyGateIntegrityForMode reads the existing production_mode.json (which still holds the old mode), a switch to a mode that requires different gate files could pass verification even though the new mode's gates are not actually in place. This violates the fail-closed integrity doctrine for mode changes.
- **[low, line 71] audit attribution**: The `agent` field defaults to "claude" when PRODUCTION_AGENT is unset, regardless of the declared mode.
  - Why: If an operator runs `node production_mode.mjs codex-only --episode EP001` without setting PRODUCTION_AGENT, the recorded agent is "claude", misattributing the declaration and corrupting the audit trail used to enforce agent-conduct rules.

## build/tools/register_generated_image.mjs -- 2026-08-05T16:52:08.836Z

- **[high, line 28] Atomicity and validation**: The script copies the image to the destination before validating all mandatory packet fields. If any required field (e.g., episode, beatId, prompt) is missing, the script throws after the copy, leaving an orphaned image file and an unmodified manifest.
  - Why: A packet that passes the model/source/route checks but lacks e.g. 'prompt' will cause the script to copy the image (line 28) and then fail while building the entry (line 31) when computing promptSha256. The image remains in assets/generated/images, but no manifest entry is written, so the file is silently orphaned and later processes may not see it as registered—violating the fail-closed principle of having side effects before the operation is known to succeed.

## build/tools/render_chapter.mjs -- 2026-08-05T16:52:10.021Z

- **[medium, line 63] command injection**: In the sh() helper, on Windows for npx commands, arguments are joined into a single string with only whitespace-based quoting and passed to spawnSync with shell:true. This allows shell metacharacters (;, &, |, backticks) in any argument to be executed.
  - Why: If a chapter directory path or any other argument contains a character like ; or &, the shell interprets it as a command separator, enabling arbitrary command execution. Though the tool is local, an attacker who can influence the chapter name or path could execute arbitrary code in CI or on a developer's machine.
- **[medium, line 42] crash on broken symlink**: ensureChapterJunctions checks only fs.existsSync(link) which returns false for broken symlinks, so it attempts to recreate the junction and throws EEXIST, crashing the tool.
  - Why: If a previous failed render leaves a broken junction (e.g., the source directory was deleted), fs.existsSync(link) is false and fs.symlinkSync throws because the link already exists. This causes an unhandled exception and aborts the pipeline with no useful diagnostic.

## build/tools/run_episode.mjs -- 2026-08-05T16:52:12.921Z

- **[medium, line 238] incorrect summary on final-media mismatch**: The STOPPED EARLY marker and failure classification are written to RUN_SUMMARY.md before the final-media evidence check, so when all steps pass but the final media evidence is missing/stale, the summary omits the failure classification and misleadingly appears to have no early stop.
  - Why: If final_media_pass.json is missing, stale, or the final MP4 is not fresh (e.g. a previous run's summary deletion or a failed concat leave no fresh file), the code sets stoppedEarly=true in the else branch of the freshFinal check, but the earlier `if (stoppedEarly)` blocks have already been evaluated and do not rerun, so the summary only says 'No fresh wrapper-produced EPxxx_FINAL.mp4 present' without the STOPPED EARLY line or the '## Failure classification' section. An agent reading the summary may incorrectly believe the run completed successfully.

## build/tools/lib/http.mjs -- 2026-08-05T16:52:15.694Z

- **[high, line 71] secret leakage**: safeUrl does not redact usernames/passwords embedded in the URL (e.g., https://user:pass@host/path).
  - Why: If a provider URL contains basic auth credentials, error messages built in request(), requestJson(), and download() will log the full URL via safeUrl(), leaking the secret to logs.
- **[high, line 171] hang**: The write-stream drain wait can hang forever if the stream errors before the 'drain' event fires.
  - Why: On a full disk or other write error, stream.write() may return false and then the error event fires. The promise only subscribes to 'drain', never rejects, so the download stalls indefinitely, stalling the pipeline.
- **[medium, line 177] error masking**: In the finally block, stream.end(resolve) can throw if the stream is already in an errored state, masking the original error.
  - Why: If a write error occurs and the loop throws, the finally block runs stream.end() on a destroyed stream, possibly throwing a new error that replaces the original, breaking the retry logic and confusing diagnostics.
- **[low, line 194] dead code**: The 'if (lastError) throw lastError;' after the retry loop is unreachable.
  - Why: All errors thrown inside the loop are either rethrown immediately (non‑transient) or after the final attempt, so control never reaches this line with a non‑null lastError.
- **[low, line 106] header merging**: User-Agent override is case-sensitive, so a caller providing 'User-Agent' in headers won't replace the default, and both may be sent.
  - Why: The merge produces both 'user-agent' and 'User-Agent' keys; undici may send duplicate U-A headers, causing unpredictable server behavior and violating the intended override.

## build/tools/slice_source.mjs -- 2026-08-05T16:52:17.116Z

_DeepSeek response was not valid JSON for build/tools/slice_source.mjs_


## build/tools/llm_triage_candidates.mjs -- 2026-08-05T16:52:18.826Z

- **[high, line 137] logic error**: Metadata triage treats an empty `keep` array as 'not provided' and falls back to keeping all candidates, so when the model intentionally rejects every candidate (empty keep), the tool keeps them all for visual triage.
  - Why: If the LLM returns `{"keep":[],"reject":[{"id":"x"}]}` (a valid response indicating nothing passes metadata), the `(metaParsed.keep || []).length ? metaParsed.keep : rows.map(...)` expression picks the `rows.map(...)` fallback, so every candidate survives to the visual pass and the narrowing is defeated.
- **[medium, line 82] unhandled error**: `fs.readFileSync` in `fetchPreviewBase64` has no try/catch, so an unreadable or permission-denied local preview file aborts the entire run via an uncaught exception, losing all work after that item.
  - Why: If any candidate's `localPreview` path exists but the file is unreadable (e.g., permissions), the promise rejects, `runWithConcurrency` propagates the error, the `.catch` exits the process, and only previously flushed items are saved -- the whole run fails instead of treating that candidate as having no preview.

## build/tools/analyze_reference_videos.mjs -- 2026-08-05T16:52:26.886Z

- **[high, line 75] incorrect output path**: The contact sheet `hook` path is recorded with the template placeholder `%02d` instead of the actual generated filename, while `overview` correctly replaces it with `01`.
  - Why: The hook tile is generated as a single file named e.g. `EP001-hook-01.jpg`, but `contactSheets.hook` stores `...-hook-%02d.jpg`, which is not a valid existing file path. Any downstream consumer that reads this field will fail to locate the file.
- **[medium, line 33] overlapping sample windows cause duplicated shot length stat**: The sample windows (first 90s plus four fractional windows) can overlap when duration < 90s, causing the same scene cuts to be counted in multiple windows and biasing shot length percentiles.
  - Why: For a video of e.g. 80s, the window [0,90] and the fractional window at 0.25 (start=20, length=60) overlap over [20,80]. A scene cut at 30s appears in both windows, so `perWindowShots` counts the intervals around it twice, inflating `averageShotSeconds` and median/p25/p75 stats.

## build/tools/snapshot_regression.mjs -- 2026-08-05T16:52:30.801Z

- **[high, line 39] uses shell:true**: spawnSync uses { shell: true } on Windows, violating the repo-wide ban on shell:true (enforced by a test).
  - Why: The repo's test will fail on this file, breaking CI. Even though the comment justifies it for the npx.cmd shim, the rule is absolute, so this is a concrete defect.
- **[medium, line 28] duplicated constant**: MAD_THRESHOLD is hardcoded to 6 instead of importing the shared constant from audit_all.mjs (or lib/).
  - Why: It duplicates a value already defined elsewhere; if the original threshold changes, this tool silently diverges, causing false positives/negatives.
- **[medium, line 121] unhandled promise rejection**: main() is called without .catch(), so any thrown error (e.g., sharp failure, fs error) becomes an unhandled rejection and crashes the process.
  - Why: If a corrupt baseline or an unexpected filesystem error occurs during comparison, the tool will exit with a non-zero code but no diagnostic message, hiding the real cause.
- **[low, line 72] stale directory on error**: If the snapshot command fails, the snapshotsDir is not cleaned up after the early return.
  - Why: A failed capture may leave a partially-populated snapshots directory on disk, which could confuse later runs or other tools that scan that directory.

## build/tools/research_grocery_evidence.mjs -- 2026-08-05T16:52:45.728Z

- **[low, line 12] input validation**: Missing value after --input is not handled; inputFile becomes ROOT (a directory), causing a confusing EISDIR error instead of usage message.
  - Why: When --input is the last argument, args[inputArg+1] is undefined, so inputFile is set to ROOT. existsSync(ROOT) passes, so the validation doesn't catch it, and fs.readFileSync later throws an unhelpful error.

## build/tools/resolve_review_gaps.mjs -- 2026-08-05T16:52:46.347Z

- **[medium, line 142] logic error**: Check for whether ladder already ends with 'generated-last' uses includes() instead of checking the last element.
  - Why: If the fallbackLadder already contains 'generated-last' but not as the final rung (e.g., ['youtube', 'generated-last', 'brandfetch']), the script will not append it, then increments rung and sets tier to an earlier rung, breaking the invariant that the current rung maps to the terminal generated-last. This can cause a hard failure in buildCandidates() on the next --candidates run.
- **[medium, line 113] null/NaN value**: nextRung is set to Number(record.rung) + 1 without a fallback, which becomes NaN if record.rung is undefined.
  - Why: If a candidate record lacks a rung field (or it's non-numeric), Number(undefined) is NaN, and JSON.stringify serializes NaN as null. Downstream consumers expecting a number may fail or misbehave.
- **[low, line 115] false attestation**: exhaustion.allConfiguredProvidersAttempted is hardcoded to true without verifying that candidates came from all configured providers.
  - Why: If the current candidate pool was fetched from only a subset of providers (e.g., a partial search), the attestation falsely claims all providers were exhausted. This could mislead downstream verification into accepting a documented-miss that wasn't genuinely exhausted.

## build/tools/test_provider_contracts.mjs -- 2026-08-05T16:52:51.874Z

- **[high, line 23] unhandled exception**: Constructing a URL from contract.endpoint without try/catch can throw a TypeError for malformed URLs, crashing the test instead of reporting a contract violation.
  - Why: If a provider_contracts.json entry has an endpoint like 'not a url' or 'https://', new URL() throws a TypeError, aborting the entire test run with an unhelpful stack trace and bypassing the intended error collection and meaningful failure message.

## build/tools/transcribe_aai.mjs -- 2026-08-05T16:52:54.762Z

_DeepSeek response was not valid JSON for build/tools/transcribe_aai.mjs_


## build/tools/snap_timestamps.mjs -- 2026-08-05T16:53:06.870Z

- **[high, line 127] line-based patching misses multi-line objects**: Item and chapter timestamps are only rewritten on lines that contain both `n:` and `announce:` (or `id:` alone) on the same line; if an object spans multiple lines (e.g., `n: 1,` then next line `announce: 10.5`), its timestamps are silently left unchanged while the report claims they were snapped.
  - Why: The script uses a split-by-newline + per-line regex approach. In any data.mjs format where an item or chapter is authored across multiple lines (common for readability), the line with `n:` will not also contain `announce:`, so the condition `if (!nm || !/\bannounce\s*:/.test(line)) return line;` returns the line unmodified. Similarly, a chapter line without `id:` and `start:` on the same line is skipped. The script does not detect that no replacement occurred, so it exits 0, writes snap_report.json with the new announces, but leaves data.mjs stale. This causes downstream stages to either fail 

## build/tools/sync_library_miss_binding.mjs -- 2026-08-05T16:53:07.432Z

- **[high, line 61] stale verdict laundering**: The unchanged check compares only candidateIds and count, not the full candidate objects. If a candidate's metadata (e.g., file path, reason) changes but its id stays the same, the tool restamps the doc as unchanged, silently carrying forward stale rejection details.
  - Why: Suppose a candidate's file is moved or its metadata updated in the inventory while its id remains the same. The doc's rejected list still has the old info. Since ids and count match, the tool rewrites the hashes, claiming the search result is unchanged, even though the owned-library state actually changed. This violates the tool's promise, leading to downstream consumers using outdated reason/rejected data with a valid binding hash.

## build/tools/stage_runner.mjs -- 2026-08-05T16:53:12.402Z

- **[high, line 82] race condition**: The signal handler function `stop` does not check the `settled` flag before killing the child and recording an interruption, so a late SIGINT/SIGTERM can override an already-completed or failed journal entry.
  - Why: If the child process exits normally (close handler marks complete/fail and sets settled=true) and then a SIGINT arrives at the parent, the stop function still calls tracker.interrupt(), which changes the journal entry from complete/fail to interrupted, corrupting the stage status and causing a rerun or misleading output.
- **[medium, line 47] architecture detection**: In `bundledBinary`, the architecture is derived as `process.arch==="ia32"?"ia32":"x64"`, which assumes all non-ia32 systems are x64, breaking on ARM64.
  - Why: On an ARM64 machine (e.g., Windows on ARM or ARM Linux), the code selects the `x64` variant of ffprobe, which does not exist, so `ffprobePath` is empty. The child stage then has no ffprobe available, causing any stage that needs it to fail.

## build/tools/tts_ai33.mjs -- 2026-08-05T16:53:16.576Z

- **[high, line 60] null dereference**: Accesses profile.dialogue.defaultDelayMs without checking if profile.dialogue exists
  - Why: If narration_profile.json is locked but lacks a dialogue object, the tool crashes with TypeError when --dialogue is used.
- **[medium, line 60] missing chunking**: Dialogue text is not split into chunks unlike narration, risking exceeding API character limit
  - Why: A long dialogue (e.g., several paragraphs) is sent as a single synthesis request; the AI33 API may reject or truncate it, causing the tool to fail silently or produce incomplete audio.
- **[low, line 51] single URL download**: Downloads only urls[0] without handling multiple output URLs
  - Why: If the AI33 task returns more than one audio URL (e.g., for multi-speaker dialogue), only the first is downloaded, producing truncated audio.

## build/tools/storyboard_advisor.mjs -- 2026-08-05T16:53:26.557Z

- **[high, line 54] hardcoded ceiling ignores profile**: THCEILING is hardcoded to 0.40 instead of reading the style profile's floor.thCeiling, so the advisor's budget advice is wrong whenever a project overrides thCeiling.
  - Why: If build/style_profiles/FOO.json sets floor.thCeiling to 0.30, audit_layout.mjs enforces 0.30 but this advisor still uses 0.40, so it fails to flag a bare-TH overrun that the real gate will catch.
- **[low, line 258] dead zone-collision check**: The zone feasibility check (`windows.find` overlap test) never fires because beat windows are contiguous (end of i == start of i+1), so `start < w.end && w.start < end` is always false.
  - Why: No beat can overlap a previous beat in a linear timeline, so the §5 zone guidance is never produced even when a draft would have two full-frame takeovers overlapping (e.g., due to an author's mistake in start times beyond the linear assumption).
- **[low, line 118] short literal words never matched**: contentWords() filters out words with length < 3, so short object words like 'tv' or 'x-ray' are never returned and never trigger a literal suggestion.
  - Why: A beat cue like 'The TV is the centerpiece' contains 'tv' which is in OBJECT_WORDS but gets filtered by the length check, so the literal-match branch is skipped and a thematic suggestion might be generated instead.

## build/tools/validate_script_package.mjs -- 2026-08-05T16:53:28.232Z

- **[medium, line 32] crash on non-array sourceIds**: The loop `for(const id of beat.sourceIds||[])` throws a TypeError when `beat.sourceIds` is a truthy non-array (e.g., an object or string), because `||[]` only normalizes falsy values and `for...of` requires an iterable. This aborts before the aggregated errors are reported, defeating the tool's purpose of collecting all validation issues.
  - Why: If a beat in beats.json has `sourceIds` as an object or any non-array truthy value, the earlier `Array.isArray` check records an error, but then the loop attempts to iterate over that non-array, throwing and causing the script to exit without printing the full list of errors. The comment about normalizing validly handles beats.beats and sources.sources but misses this case.

## build/tools/verify_music_review.mjs -- 2026-08-05T16:53:28.235Z

- **[medium, line 1] fail-open for missing plan.cues**: When plan.cues is missing or null, the loop over cues is skipped via `||[]`, so the script passes without reviewing any cues.
  - Why: A malformed plan file lacking the `cues` array (or with null) will cause the verification to write a passing attestation with empty reviewedCueIds instead of throwing, violating the fail-closed requirement.

## build/tools/validate_credited_excerpts.mjs -- 2026-08-05T16:53:32.305Z

- **[high, line 47] Missing consistency check between claimed source interval an**: The validation does not compare the actual media duration from ffprobe to the claimed source interval (sourceEndSec - sourceStartSec), so a clip can be much longer than claimed while still under the absolute maximum, violating policy intent.
  - Why: If sourceStartSec=0, sourceEndSec=5 (sourceDuration=5) but the actual clip length is 30s and maximumClipSeconds is 60, both the source-interval check and the max-duration check pass because only sourceDuration<=maxClipSeconds and duration<=maxClipSeconds+0.25 are enforced. This allows a producer to submit a clip far longer than the claimed excerpt, defeating the purpose of the source interval.
- **[medium, line 27] Unhandled non-object asset entries cause crash**: The loop over manifest.assets does not verify each entry is an object, so a null or undefined entry will throw a TypeError when accessing entry.episode, crashing the tool instead of producing a validation error.
  - Why: If a malformed manifest contains a null or undefined element in the assets array, the tool will throw an uncaught TypeError (e.g., "Cannot read properties of null (reading 'episode')") and terminate without reporting which entry is invalid, making the validation fail in an uncontrolled way.

## build/tools/storyboard.mjs -- 2026-08-05T16:53:32.870Z

- **[medium, line 370] validation gap**: The OVERLAP CHECK for shared media.file intervals only iterates beat.media, ignoring beat.segments, so a beat's media and a segment (or two segments) can reuse the same file with overlapping clipIn/clipOut intervals undetected.
  - Why: A storyboard where beat A's media uses file F at [0,5] and beat B's segment uses the same F at [3,8] passes the overlap check (since segments are never added to byFile), violating the hard-fail rule on identical/overlapping interval reuse.
- **[medium, line 30] validation gap**: verifyCycleLock only verifies that each listed revision/review file exists and matches its sha256, but it does not enforce the required minimum of three distinct revisions and three distinct reviews stated in the design contract.
  - Why: A lock file containing only one revision and one review (or duplicate entries) will pass, allowing a premature and under-reviewed storyboard to lock contrary to the mandatory 'three distinct revisions and independent reviews' rule.
- **[medium, line 480] validation gap**: The FETCHED_TIER_MANIFEST mapping omits 'archive-specific' as a source, so beats using media.source 'archive-specific' are skipped by the BROLL VISUAL RELEVANCE check at final/lock stage.
  - Why: A beat that explicitly places specific archival footage (source: 'archive-specific') will not be cross-checked for a relevance record, allowing irrelevant or unverified archival media to lock without the same rigor applied to other fetched tiers.
- **[low, line 240] security issue**: Path traversal via media.foregroundFile (and similar file fields like collageFiles) is not guarded: path.join(ROOT, m.foregroundFile) with an absolute path or '../' sequence can reference files outside ROOT.
  - Why: If a storyboard JSON is untrusted (e.g., from an external source), a crafted foregroundFile could point outside the project tree, and the existence check would probe arbitrary filesystem locations; later render tools using the same path could read or overwrite those files.

## build/tools/study_competitor.mjs -- 2026-08-05T16:53:33.650Z

- **[medium, line 91] incorrect metric calculation**: Section boundaries for hook_0_30s and build_30_120s are fixed at 30 and 120 seconds respectively, not clamped to the actual video duration, causing cutsPerMinute to be understated for short videos.
  - Why: For a 60-second video, build_30_120s uses [30,120] though the video ends at 60. Cuts in [30,60) are counted but divided by 90 seconds instead of the actual 30-second span, making cutsPerMinute 1/3 of the true value, and similarly for hook_0_30s on videos under 30 seconds. This skews the aggregate distributions used as storyboard floors/ceilings.

## build/tools/verify_library_review.mjs -- 2026-08-05T16:53:35.000Z

- **[high, line 64] stale manifest entries**: Library manifest is not cleaned of entries for items that are no longer selected (e.g., changed from owned-selected to documented-miss).
  - Why: If an item was previously selected and now the plan marks it as documented-miss, the script writes an evidence file but leaves the old asset entry in library_manifest.json. The manifest then still lists a selected asset that the review says is a verified local miss, leading to inconsistent state and potential inappropriate reuse.
- **[medium, line 42] evidence file name collision**: Evidence files are named using `safe(item.name)`, which can collide for different item names after sanitization.
  - Why: Distinct item names such as 'My Item' and 'My-Item' both become 'My_Item', so the evidence write for the second overwrites the first, silently losing review evidence for one of the misses.

## build/tools/wm_login.mjs -- 2026-08-05T16:53:36.286Z

- **[high, line 27] unhandled exception**: In the --refresh branch, the script calls fs.readFileSync on .env without checking if the file exists, which throws an uncaught ENOENT exception if the file is missing.
  - Why: If a user runs 'node build/tools/wm_login.mjs --refresh' before ever performing a full login, .env does not exist, causing the script to crash with a stack trace instead of a friendly error message.
- **[medium, line 23] secret file permissions**: fs.writeFileSync writes the .env file with default permissions (typically 0644 depending on umask), leaving access tokens and refresh tokens readable by other local users.
  - Why: On a multi-user system, another user could read WIKIMEDIA_ACCESS_TOKEN / WIKIMEDIA_REFRESH_TOKEN from .env and impersonate the account; the file should be written with mode 0o600.

## build/tools/verify_generated_media.mjs -- 2026-08-05T16:53:37.933Z

- **[medium, line 1] unhandled error**: sharp.metadata() and fs.readFileSync() in the hash check are not wrapped in try/catch, so a corrupt or non-image file (or a directory) causes the tool to crash with a raw stack trace instead of a controlled per-item error.
  - Why: If a manifest entry points to a file that exists but is not a readable image (e.g., corrupted bytes or a directory), sharp.metadata() or the sha() function will throw. Since the loop expects to collect errors and continue, this aborts the entire review process without a useful diagnostic.
- **[medium, line 1] path traversal via symlink**: The inside() safety check uses path.resolve without resolving symlinks, so a symlink placed inside the project that points to an external directory bypasses the intended confinement.
  - Why: If an attacker can write a symlink within the project root (for example, via a producer-controlled manifest), the resolved path appears to be inside ROOT, but fs.readFileSync() or sharp will follow the symlink and read an arbitrary file. This violates the fail-closed security boundary.

## build/tools/verify_sfx_review.mjs -- 2026-08-05T16:53:43.550Z

- **[medium, line 1] path traversal via symlink**: The `inside` function checks only lexical path containment, not real paths; a symlink inside ROOT pointing outside ROOT passes the check.
  - Why: If the manifest is compromised, an attacker could create a symlink in the assets directory to a file anywhere, and the existence check would pass because fs.existsSync follows symlinks, bypassing the intended project-scope restriction.

## build/tools/verify_narration_review.mjs -- 2026-08-05T16:53:46.973Z

- **[medium, line 1] crash consistency**: Manifest is mutated and written before the attestation file is written; if writing the attestation fails, the manifest is left with a reviewAttestation pointer to a nonexistent file.
  - Why: If writeJson(out) throws (e.g., disk full, permission), the script exits with an error but the manifest has already been overwritten with status 'approved' and a reviewAttestation path that does not exist, corrupting the manifest and potentially causing downstream consumers to fail or incorrectly trust an approved state.

## build/tools/test_architecture_regressions.mjs -- 2026-08-05T16:53:48.369Z

- **[medium, line 109] test logic flaw**: The regex used to extract the target from package.json scripts only captures the first token after `node`/`python`, which is often a flag (e.g. `--input-type=module`), so the actual script path is never checked against the gate file set.
  - Why: A package script like `node --input-type=module build/tools/ungated.mjs` would match the regex with target `--input-type=module`, which doesn't start with `build/`, so the loop continues and the real script path is never tested. This lets an ungated command slip through the architecture regression check.

## build/tools/validate_media_plan.mjs -- 2026-08-05T16:53:54.271Z

- **[medium, line 116] fail-closed violation**: The b-roll floor pre-check silently skips if build/data.mjs does not exist, instead of throwing, so the plan passes without evaluating a required gate.
  - Why: If build/data.mjs is missing (e.g., producer did not generate it), the entire b-roll floor validation is bypassed. This lets a media plan pass even though audit_layout.mjs's ITEM B-ROLL FLOOR gate might later fail, violating the house rule that a check that cannot evaluate its input must throw.
- **[low, line 151] incorrect prefix assumption**: The item prefix is constructed with zero-padded numbers (e.g., item01_), but the plan's beatIds are only matched with /^item\d+_/, so non-padded beatIds (e.g., item1_shot) will not match, causing false errors.
  - Why: If the producer emits beatIds without zero padding (like item1_shot001), the filter item.beatId?.startsWith(itemPrefix) will return false. As a result, allocIds becomes empty, and every API-sourced item with such beatIds will fail the b-roll floor check, rejecting a plan that might actually have sufficient distinct allocations.

## build/tools/validate_architecture.mjs -- 2026-08-05T16:53:54.646Z

- **[medium, line 50] unhandled exception**: readJson calls on lines 50, 54, and 64 are not wrapped in try-catch; if any of those JSON files is invalid, the validator crashes with a stack trace instead of reporting the error.
  - Why: A malformed skill_routing.json, generated_image_profile.json, or package.json will cause the function to throw an uncaught exception after an error has already been recorded, losing the full list of problems and producing an unhelpful crash.
- **[low, line 71] false positive**: The .gitignore check only accepts exact lines '.env' or '/.env', so a valid .gitignore that ignores .env via a wildcard like '*.env' or '.env*' will be falsely flagged as missing .env.
  - Why: If a project uses a pattern such as '*.env' in .gitignore to ignore .env files, the validator incorrectly reports that .env is not explicitly git-ignored, failing the validation despite the .env being properly ignored.

## build/tools/storyboard_cycle.mjs -- 2026-08-05T16:54:04.668Z

- **[medium, line 24] filename collision after file deletion**: Revision and review filenames are derived from the count of existing files (revisions().length) rather than the highest existing numeric suffix, so any gap in the numbering causes the next write to target an existing file and fail with EEXIST.
  - Why: If REV contains 001.json, 002.json, and 004.json (003 manually deleted), revisions().length is 3, so submitRevision writes to 004.json which already exists; fs.writeFileSync with flag 'wx' throws EEXIST. The same flaw exists in submitReview on line 30.
- **[low, line 20] unrestricted file path read**: The source argument is resolved with path.resolve(ROOT, source) without restricting it to the repository, allowing an absolute or ../ path to read arbitrary files.
  - Why: A caller can pass --submit-revision /etc/passwd (or a path outside the repo) and the tool will attempt to parse it, potentially leaking file contents in error messages or using it as input, which is unsafe if arguments come from an untrusted source.

## build/tools/verify_transcript_sync.mjs -- 2026-08-05T16:54:13.392Z

- **[high, line 93] Type handling/map key mismatch**: Storyboard group lookup uses `it.n` directly as a Map key while the groups Map keys are numeric (from `Number(m[1])` / `100 + Number(m[1])`). If `it.n` is a string (e.g., `"1"`), `groups.get("1")` will not match the numeric key `1`, causing a false 'no matching beat group' error even when the storyboard correctly contains beats for that item.
  - Why: data.mjs may define `n` as a string or number; the code converts to string for the truth map in the first half but not here. With a string `it.n`, every item would be reported as missing its storyboard group, failing the gate and blocking a valid render.
- **[medium, line 107] Fail-closed violation**: When `build/storyboard/final.json` does not exist, the tool prints a warning and continues with item-level checks only, rather than failing. This violates the repo's explicit 'fail closed' rule (cannot evaluate input -> throw/fail, not skip).
  - Why: If the storyboard file is accidentally missing or not yet generated, the gate passes without verifying the storyboard timing, allowing a render to proceed even though a required truth check did not run.

## build/tools/youtube_meta.mjs -- 2026-08-05T16:54:23.200Z

- **[high, line 103] transcript format validation rejects supported whisper forma**: The attestation check requires `attestation.segments` to be a non-empty array and `attestation.engine === 'assemblyai-v2'`, but the code later explicitly adapts the whisper.cpp native format (lines 106-110) which uses `transcription`, not `segments`, and has no `engine` field. This means valid whisper-format transcripts are rejected with a HARD FAIL before the adapter ever runs.
  - Why: When the transcript is the whisper.cpp `.wav.json` format (e.g., from `npx hyperframes transcribe`), the JSON contains `transcription` but no `segments` and likely no `engine` property. The strict check at line 103 exits with code 1, so the intended adapter at line 110 is never reached, and the pipeline fails even though the format is explicitly supported.

## build/tools/lib/face_check.mjs -- 2026-08-05T17:10:41.312Z

- **[high, line 59] fail-closed violation**: anyPresenterStyleFace treats a missing row.maxFaceAreaFraction as 0 and passes the image, contradicting the fail-closed policy for unevaluated rows.
  - Why: If the YuNet detector returns a row without maxFaceAreaFraction (e.g., detector bug or unexpected JSON), a presenter face could be missed, allowing a disqualifying video to pass the transformative-use check.

## build/tools/lib/gate_integrity.mjs -- 2026-08-05T17:11:08.839Z

- **[high] gate downgrade bypass**: Files removed from GATE_FILES_HARDCODED are misclassified as AUTO drift and silently auto-approved, allowing an agent to remove a gate from the hardcoded set without user reapproval.
  - Why: When a tool edits gate_integrity.mjs to remove a file from GATE_FILES_HARDCODED, that file is no longer in the current GATE_FILES list. In verifyGateIntegrity, the union of manifest keys and live keys includes the removed file. Since it is not in hardcodedSet, it is placed in driftedAuto and autoRepin updates the manifest by setting its hash to undefined (omitted), effectively de-listing it. No user reapproval is required, despite the hardcoded 'no exceptions' rule.

## build/tools/guard_snap.mjs -- 2026-08-05T17:11:15.901Z

- **[high, line 48] incorrect verification regex**: The announce-matching regex in reportValid() does not require an exact match for the announce value; it accepts substring/prefix matches and also fails on valid exact matches when the value ends with a non-word character followed by punctuation, causing both false positives and false negatives.
  - Why: If a hand-edit changes an announce from 'Hello' to 'Hello World', the regex still matches, so a desynced data.mjs passes. Conversely, if the correct announce is 'OK.' and data.mjs has 'announce: OK.,' (with a comma), the boundary check fails even though the value is exact, triggering an unnecessary snap run or a fatal false failure.

## build/tools/llm_review_audio.mjs -- 2026-08-05T17:11:16.981Z

- **[high, line 70] path traversal / arbitrary file read**: A file path from the manifest/plan/candidates is resolved with path.resolve(ROOT, ...) and then read and base64-encoded without validating that it is an audio file or remains inside the expected asset directory.
  - Why: An attacker who controls any input JSON (e.g., a malicious manifest.file, sfx cue.file, or music pick.file) can set the path to something like '../../../../etc/passwd' and cause the tool to exfiltrate that file's contents to the LLM API, leaking secrets or other sensitive data.

## build/tools/media_library_census.mjs -- 2026-08-05T17:11:19.261Z

- **[high, line 75] silent data loss**: A configured library root that does not exist is recorded with exists:false and silently skipped, producing an incomplete inventory without any error.
  - Why: If a root path is misspelled or the directory is missing (e.g. during deployment), the census will silently omit all media under it, and downstream consumers will act on a partial inventory as if it were complete.
- **[high, line 68] path traversal via symlink**: The walk() function follows directory symlinks without verifying the resolved path stays inside the project, so a symlink inside a media root can point outside ROOT and its contents will be inventoried.
  - Why: A symlink such as roots/foo -> /etc could cause the tool to hash and inventory files outside the allowed project scope, leaking sensitive file metadata into the inventory JSON and potentially affecting candidate selection.

## build/tools/generate_image_pollinations.mjs -- 2026-08-05T17:11:20.681Z

- **[medium, line 40] missing input validation**: Script does not validate that packet.prompt, packet.episode, and packet.beatId exist before use; missing fields cause 'undefined' in the URL or output filename instead of a clear failure.
  - Why: If a malformed packet (missing these fields) is passed, the script silently constructs a URL with 'undefined' as the prompt and writes a file named 'undefined_undefined.jpg', leading to a failed image request and a confusing output rather than failing closed as the repo intends.

## build/tools/audit_css_risk.mjs -- 2026-08-05T17:11:21.624Z

- **[high, line 40] regex matches data-style**: The regex \bstyle= matches attribute names containing 'style' such as data-style, causing the tool to parse non-inline-style attributes and emit false positives.
  - Why: An HTML element with a data-style attribute (e.g., data-style="color:red") but no inline style will be treated as having an inline style; if that value matches one of the patterns (e.g., width:auto), the gate incorrectly fails the build.
- **[high, line 55] overflow handling incomplete**: The bottom-anchored check only inspects the 'overflow' shorthand, not 'overflow-y', so elements with overflow-y:hidden (which clips vertical overflow) are still flagged. Additionally, top:auto is not excluded, so bottom-anchored elements with top:auto are not flagged as an anchor absence.
  - Why: An element with style='position:absolute; bottom:0; overflow-y:hidden;' is flagged even though vertical overflow is clipped, causing a false positive. Conversely, an element with 'position:absolute; bottom:10px; top:auto;' is not flagged even though top:auto is not an anchor, missing a real risk.
- **[medium, line 63] width:auto treated as fixed width**: Patterns 2 and 3 check s.width without excluding the value 'auto', so an element with width:auto is misclassified as fixed-width.
  - Why: An element with style='flex: 0 0 auto; width: auto;' or 'white-space: nowrap; width: auto;' will be flagged even though width:auto is not fixed, causing false failures.
- **[medium, line 40] case-sensitive style attribute regex**: The regex to find style attributes is case-sensitive, so uppercase STYLE attributes are not detected.
  - Why: HTML attribute names are case-insensitive; if a producer writes STYLE="..." instead of style="...", the tool ignores it and fails to check the inline styles, leading to missed risks (false negatives).

## build/tools/audit_visual.mjs -- 2026-08-05T17:11:29.775Z

- **[high, line 189] fail-closed violation**: When the episode ID cannot be resolved, the tool prints an error but does not set anyFail, so process.exit(0) reports success without writing the required visual_qa_pass.json stamp.
  - Why: If chaptersDir lacks an EPxxx pattern and EPISODE_ID is unset, the tool logs 'could not resolve episode ID' but still exits 0. The stamp is not written, yet the pipeline sees a pass. The purpose of this tool is to gate on the stamp being written; failing closed requires a non-zero exit here.
- **[medium, line 135] misclassified failure**: The code comments that broll-caption contrast issues should be warnings, but it pushes to fails instead of warns, and the warns array is never populated.
  - Why: The comment on lines 133-134 says 'treat as a warning until the sampler tracks the real per-cue box.' However, the code does `fails.push(msg)` instead of `warns.push(msg)`. This causes any broll-caption card to fail the entire chapter when the fixed sampling rect is inaccurate, producing a false negative for a known limitation.
- **[medium, line 71] parsing robustness**: The hostRe regex expects attributes in a strict order (data-card-id then data-start then data-duration then style). If the HTML generator emits attributes in a different order, the regex fails to match and cards are silently skipped.
  - Why: HTML attribute order is not semantically guaranteed. If the producer changes attribute ordering (e.g., emits data-start before data-card-id), parseChapter will match 0 cards, totalCards becomes 0, and if CONTRAST.types is non-empty, no fail is raised. The chapter then passes without checking any cards, giving a false PASS.

## build/tools/register_generated_image.mjs -- 2026-08-05T17:11:33.487Z

- **[medium, line 32] orphaned file / manifest inconsistency**: When re-registering an image for the same episode/beatId but with a different output format (e.g. JPEG→PNG), the old file (with a different extension) remains in assets/generated/images because the code only overwrites same-named destinations and never removes the previous file for that episode/beatId. The manifest entry is replaced, leaving the old file unregistered and orphaned.
  - Why: If a previously registered beat used a JPEG and a new generated master is a PNG, dest becomes `EP_beat.png` while the old `EP_beat.jpg` still exists. The filter on line 36 removes the old manifest entry, but the .jpg file is not deleted, so the directory contains a stale file that later audit/census tools may flag as unregistered or that could be mistakenly picked up by consumers scanning the directory.

## build/tools/lib/provider_essentiality.mjs -- 2026-08-05T17:11:34.353Z

- **[high, line 87] logic error - incorrect essentiality**: Proxy 2 marks a provider non-essential if any other required provider exists for the item, without verifying that the peer covers the same tier+capability. This can classify a provider as non-essential when it is actually required for a distinct need (e.g., video vs text).
  - Why: For an item that requires two different capabilities (e.g., video and text), if provider A provides video and provider B provides text, the code sees peers (B for A, A for B) and marks both non-essential. If A is down, the run continues even though no video material can be obtained, causing a downstream failure or silent data loss.

## build/tools/refresh_episode_cursor.mjs -- 2026-08-05T17:11:42.403Z

- **[high, line 262] wrong stage command**: When a stage is actively running (activeMatch exists) but its map entry lacks a script, the exactCommand falls through to output the next stage's command instead of null or the running stage's command.
  - Why: If stageStatus reports RUNNING for a stage with no script in EXECUTION_MAP.json, the cursor will tell the agent to run the next stage, potentially duplicating an in-progress stage and corrupting pipeline state.
- **[medium, line 120] incorrect fallback**: totalItems uses `progress?.totalItems || primary.length`, so an explicit 0 in progress is ignored and replaced with primary.length.
  - Why: If candidate_progress.json has totalItems:0 (e.g., a stage with no items), the cursor will report totalItems as primary.length, causing incorrect remaining-item counts and possibly triggering work on an empty stage.
- **[medium, line 140] ordering assumption**: remainingAllocationIds assumes progress.completedItems refers to the first N items of primary (sorted by startSec), which may not match execution order.
  - Why: If the producer completes allocations in a different order than chronological, the remaining allocation IDs will be wrong, causing the agent to skip or redo work and possibly violate invariants.

## build/tools/audit_prose.mjs -- 2026-08-05T17:11:43.952Z

- **[low, line 90] dead code**: The variable `vbM` is assigned but never used; its regex also appears malformed.
  - Why: Dead code adds confusion and the unused regex could mislead future maintenance; no runtime impact.

## build/tools/cutout.mjs -- 2026-08-05T17:11:47.384Z

- **[medium, line 76] Connectivity check**: BFS flood-fill only propagates through fully transparent pixels (alpha < 25), so a transparent hole connected to the border only via semi-transparent pixels is misclassified as enclosed.
  - Why: For a matte with anti-aliased edges, a semitransparent bridge (alpha 25–229) between the outside and a fully transparent region will block the BFS, causing that region to be counted as enclosed. If such a region exceeds 3% of the subject, the image is incorrectly marked FAIL, blocking a valid cutout.
- **[low, line 113] Dead code**: The `!src.hasAlpha` part of the needsRemoval condition is always false because alphaStats calls `ensureAlpha()` before reading metadata, so `meta.hasAlpha` is always true.
  - Why: For an input without an alpha channel, ensureAlpha adds one, so src.hasAlpha is always true. The condition degenerates to `pctTransparent < 0.005`, making the `!src.hasAlpha` clause effectively dead. This masks the original intent to detect flat images explicitly, though the transparency check still catches them.
- **[low, line 9] Input validation**: The `inside()` function rejects the project root itself (`resolved === ROOT`), so passing the project root as a directory argument to process all images in it throws an error.
  - Why: A user might legitimately run `cutout.mjs . --outdir tmp` to process every image under the project root. The guard treats the root as an escape, but it is inside the project. This breaks a plausible use case.

## build/tools/llm_triage_candidates.mjs -- 2026-08-05T17:11:53.929Z

- **[high, line 150] data loss**: ID type coercion is applied only to the LLM's returned ids, not to the original candidate rows. If candidates.json uses numeric ids (common in JSON), `keptIds` contains strings but `r.id` is a number, so `keptIds.has(r.id)` is always false and every candidate is silently dropped.
  - Why: When the LLM returns a non-empty keep list, `keptOrder` is coerced to strings, but the filter on line 150 compares against the original numeric `r.id` with strict set membership. A numeric id like 123 will never match the string '123', so `byId` becomes empty and `orderedSurvivors`/`survivors` become empty, eliminating all visual triage and output for that item without any error.
- **[high, line 61] security**: `insideReviewDir` resolves paths with `path.resolve` but does not resolve symlinks. A symlink placed inside `REVIEW_DIR` that points outside will pass the containment check, allowing `readFileSync` on line 85 to read an arbitrary file and exfiltrate its contents to the LLM API.
  - Why: If an attacker can create a symlink (e.g., via a malicious candidate submission) such that `row.localPreview` points to a symlink inside `_review/` that resolves to `/etc/passwd` or another sensitive file, `path.resolve` returns a path still under `REVIEW_DIR` because the symlink itself is inside. The `startsWith` check passes, and `readFileSync` follows the symlink, reading and base64-encoding the target, which is then sent to the vision API.
- **[medium, line 137] crash**: JSON.parse can successfully return `null` when the LLM output is the valid JSON literal `null`. The code then accesses `metaParsed.keep` on line 147, which throws a TypeError because `metaParsed` is null, crashing the whole run. The same issue exists in the visual triage path at line 176 where `visParsed.onTopic` is accessed on a null value.
  - Why: If `runLlmTask` returns a response with text 'null' (possible when a model misformats its answer), `JSON.parse` returns `null` without throwing. The catch block on line 137 only handles parse errors, not the null value. Later, `metaParsed.keep` dereferences null, causing an uncaught exception that exits the process and loses all in-flight work. The visual path at line 176 similarly crashes the per-item callback, aborting the entire run.

## build/tools/audit_all.mjs -- 2026-08-05T17:11:59.453Z

- **[high, line 353] logic-bug**: Track overlap check in render-plan gate only compares adjacent elements, so non-adjacent overlapping clips on the same track can pass undetected.
  - Why: For tracks sorted by start, if two long intervals overlap but a short intermediate interval sits between them without overlapping the later one, the adjacent pairs (long-short and short-long) are both non-overlapping, while the two long intervals genuinely overlap — the check never sees it, allowing overlapping clips in the final render.
- **[high, line 529] logic-bug**: Caption overlap check only compares adjacent cues, allowing non-adjacent overlapping caption pairs to slip through.
  - Why: With cues A[0,10], B[5,6], C[9,12] sorted by start, A-B is caught, B-C is not, but A-C overlaps by 1s and is never compared, so two captions could be visible simultaneously without triggering the gate.
- **[low, line 693] dead-code**: The --strict flag has no effect on the exit code; the script always exits 1 on any FAIL regardless of strict.
  - Why: Even when --strict is passed, the only action is an informational console.error; process.exit(ok ? 0 : 1) is unconditional, so the flag is a no-op and misleads users into thinking it controls failure strictness.

## build/tools/stage_status.mjs -- 2026-08-05T17:12:11.019Z

- **[medium, line 20] incorrect drift detection**: Drift detection treats missing pinned hash as drift, even when no pin is declared for AGENTS.md.
  - Why: If build/gate_manifest.json exists but does not contain an entry for AGENTS.md, pinnedHash is null while liveHash is a hash, so drifted becomes true and the tool prints 'DRIFTED' and claims gated commands will refuse, which is wrong because no pin was declared.
- **[medium, line 6] unhandled exception on missing journal**: readStageJournal is called without error handling, so missing stage journal crashes the tool before it prints any status.
  - Why: In a fresh checkout or if the stage journal has not been created yet, readStageJournal will throw, causing the script to exit with an error and preventing the gate pin status and any other output from being shown.

## build/tools/audit_semantic_frames.mjs -- 2026-08-05T17:12:20.290Z

- **[high, line 221] path traversal**: Chapter id from data.mjs is used to construct the mp4 path without validation, allowing path traversal via '..' in the id.
  - Why: The regex on line 122 matches any id starting with 'ch' and containing any non-quote characters, including '..'. A malicious or corrupted data.mjs with id like 'ch../..' would make mp4 = path.join(ROOT, 'videos', EP, 'chapters', '../..', 'render.mp4'), causing ffmpeg to read from an arbitrary location outside the chapters directory, potentially leaking sensitive files or causing unexpected behavior.
- **[medium, line 220] incorrect logic**: When a beat window midpoint falls before the first chapter's start, the code selects the first chapter and computes a negative seek offset for ffmpeg.
  - Why: If mid < chapters[0].start, the fallback on line 220 picks chapters[0], but then line 231 computes (mid - ch.start), which is negative. ffmpeg -ss with a negative number is interpreted as seeking from the end of the video, extracting the wrong frame or failing, instead of clamping to the start. This could occur if a beat's window is misaligned with the chapter timeline.

## build/tools/llm_review_media.mjs -- 2026-08-05T17:12:20.575Z

- **[medium, line 340] missing validation**: The tool does not validate that the model's mustShowEvidence/mustAvoidEvidence arrays contain the required fields (evidence strings min-length, verifiedAbsent boolean) before writing them to selections.json.
  - Why: If the model returns fewer evidence entries than the beat's mustShow/mustAvoid lists, or omits the evidence/verifiedAbsent fields, the selection is written with undefined values. review.mjs's validateSelection() will then reject it at history:review time, wasting the review pass and failing the gate downstream.
- **[high, line 380] unhandled error**: No check that parsed.scorecard is present and well-formed before calling scoreCandidate(), so a model response missing scorecard crashes the entire run.
  - Why: If the model returns JSON without a scorecard (e.g., due to an unexpected output format), scoreCandidate(parsed.scorecard, ...) throws a TypeError. This propagates up through the concurrency pool and terminates the process, aborting all remaining reviews for the pass.
- **[low, line 160] redundant work**: shortlistIds may contain duplicate IDs (or record.candidates may have duplicate ids in the fallback path), causing the same candidate to be reviewed multiple times per beat.
  - Why: The code builds byId to dedupe record.candidates, but shortlisted is constructed directly from shortlistIds (or from record.candidates) without deduplication. If the same id appears twice, the candidate appears twice in `candidates`, so reviewItem reviews it twice with separate LLM calls, wasting quota and potentially producing conflicting scores that affect the rejected[] evidence.

## build/tools/preflight_media_sources.mjs -- 2026-08-05T17:12:25.172Z

- **[medium, line 171] Stale temp file blocks future runs**: The stamp is written with flag 'wx', so a leftover temp file from a crashed run will cause subsequent runs to throw an unhandled exception.
  - Why: If a run crashes after writing the temp file but before rename, the temp remains. The next run removes the old stamp but not the temp, so 'wx' fails and the tool can never complete.
- **[medium, line 104] Essential provider may never be probed**: The tool only probes providers in the 'enabled' list (required+enabled). If an essential provider is not required, it will not be probed, yet the tool will still emit a PASS stamp.
  - Why: If computeEssentialProviders returns a provider that is not in the required set, it will be absent from the probed set. The loop will not fail because that provider wasn't probed, so a stamp is written without it. Reuse logic then forces re-probing every run but still never probes it, silently passing without validating a load-bearing provider.

## build/tools/lib/transcript_cue.mjs -- 2026-08-05T17:12:35.271Z

- **[medium, line 25] incomplete number-word mapping**: The NUM_WORDS map only covers one through twenty and thirty, so digit-to-spoken-number equivalence fails for numbers beyond 30 (e.g., forty, fifty, thirty-one).
  - Why: If a cue phrase contains a number like 'item 31' and the transcript says 'item thirty one', the normalized tokens 'thirty' and 'one' will not equal '31' via canon(), so findCue returns null and resolveCue throws, causing a hard failure on valid transcripts.

## build/tools/lib/http.mjs -- 2026-08-05T17:12:35.468Z

- **[medium, line 179] race condition**: In download(), the waiting promise for stream backpressure only listens for 'drain'. If the write stream errors when backpressure is true (write returns false), the 'error' event does not resolve the promise, causing an indefinite hang.
  - Why: A filesystem error (e.g., ENOSPC, EACCES) during a chunk write that returns false will emit 'error' but not 'drain'. The loop awaits a promise that never resolves, so the download stalls forever instead of retrying or failing.

## build/tools/wm_login.mjs -- 2026-08-05T17:12:39.971Z

- **[high, line 19] incorrect $ escaping in .env replacement**: The regex replacement uses '$$$$' to escape '$', but in JavaScript replacement strings, '$$' represents a single literal '$', so '$$$$' produces two '$' characters, corrupting any value containing '$'.
  - Why: When a token or username contains '$' (e.g. a password or token), setEnv replaces the existing line with the over-escaped value, doubling every '$'. The next time the .env is read, the token is invalid because it differs from the original, breaking authentication or refresh. This affects both login and refresh writes.

## build/tools/validate_media_plan.mjs -- 2026-08-05T17:12:40.360Z

- **[high, line 79] fail-open validation gap**: The b-roll floor pre-check is silently skipped when build/data.mjs does not exist, instead of failing closed.
  - Why: If build/data.mjs is missing (e.g., plan validation is run before the data module is generated, or it is accidentally deleted), the entire b-roll floor validation block is bypassed. A plan that lacks sufficient sourced-b-roll allocations for an item would pass validation here and only be caught later at audit time, contradicting the fail-closed principle that is explicitly stated elsewhere in this file and the repository.

## build/tools/transcribe_aai.mjs -- 2026-08-05T17:12:52.248Z

- **[high, line 85] missing timeout on HTTP requests**: httpsPost and httpsGet do not set any timeout on the request, so if AssemblyAI never responds the Promise never resolves and the script hangs indefinitely.
  - Why: The script claims to fail closed, but a network hang or non-responsive server means it never fails and never proceeds — it stalls forever, blocking the pipeline.
- **[medium, line 44] no regular-file check for audio path**: Only fs.existsSync is used to validate audioPath, not fs.statSync to ensure it is a regular file. Passing a directory passes the existence check but then fs.readFileSync on line 109 throws EISDIR, causing an unhandled crash.
  - Why: A user could accidentally pass a directory (e.g., a folder of audio), and the tool crashes with a raw EISDIR instead of a clear error message, violating the fail-closed intent.
- **[low, line 136] dead code**: The 'dots' variable is incremented in poll() but never used anywhere else, and the comment says progress output was removed.
  - Why: Leftover dead code from when progress dots were printed; it serves no purpose and misleads readers into thinking output is still produced.

## build/tools/verify_final_media.mjs -- 2026-08-05T17:12:52.869Z

- **[high, line 33] memory/inefficiency**: The sha256 helper reads the entire final MP4 into memory with fs.readFileSync, which can exhaust memory for large video files.
  - Why: In a video production pipeline, final MP4 files can be multiple gigabytes; reading such a file fully into a Buffer for hashing will cause an out-of-memory crash or significant slowdown, making the verification tool fail.

## build/tools/tts_ai33.mjs -- 2026-08-05T17:12:58.771Z

- **[high, line 35] logic error**: Sentence splitting regex incorrectly splits on decimal points and other periods that are not sentence boundaries, breaking numbers and abbreviations not in the protected list.
  - Why: A script containing text like 'π=3.14' or 'version 2.0' will be split at each period, producing short fragments like '3.' and '14' as separate TTS chunks, causing unnatural pauses or even API errors if a fragment is empty.
- **[medium, line 69] path escaping**: Concat file entries do not escape backslashes in paths, which can break ffmpeg on Windows if a path contains a backslash followed by an escape-character combination (e.g., '\t' or '\n').
  - Why: On Windows, path.join produces backslashes. If the output directory or part filename contains a backslash sequence like '\t', ffmpeg may misinterpret it as an escape sequence, causing the concat operation to fail or produce a wrong file.
- **[low, line 65] missing validation**: profile.chunkMaxChars is used without checking if it exists or is a positive number; if missing, the chunking silently fails to split long scripts.
  - Why: If narration_profile.json lacks chunkMaxChars, max becomes undefined, so the length comparisons in chunks() never trigger. A long script will be sent as one large TTS request, likely causing an API error or processing failure.

## build/tools/verify_narration_review.mjs -- 2026-08-05T17:13:08.243Z

- **[low, line 1] argument-parsing**: The value() helper consumes the next CLI argument as the value even when it starts with '--', so a missing value for a flag will misinterpret the following flag as its value.
  - Why: If a user runs '--manifest --review foo.json', manifestFile is set to '--review' and reviewFile to 'foo.json', causing the tool to attempt reading the wrong file and fail with a misleading usage error. While this is a usage mistake, the parser should reject such cases to avoid confusion and potential misbehavior if a file named like a flag exists in the workspace.

## build/tools/reset_episode.mjs -- 2026-08-05T17:13:26.709Z

- **[high, line 227] state consistency**: The journal, STAGE_STATUS, and PIPELINE_STATE files are written before verifying that all planned removals succeeded; if any file remains (e.g., due to a permission error), the script throws but the state files already claim a completed reset, leaving misleading pipeline state.
  - Why: The reset writes these state markers inside the !DRY block before checking `remaining` and `remainingEpisode`. If a deletion fails, the script exits with an error, but the journal/status/state have already been updated to indicate a successful reset, so downstream tooling may believe the episode is clean when it is not.
- **[medium, line 211] data loss**: The build directory cleanup uses `lower.includes(epKey)` to delete any file containing the episode id as a substring, which can remove unrelated files that happen to match (e.g., a file named 'step001_notes.md' when EP is 'EP001').
  - Why: The condition `lower.includes(epKey)` is overly broad. If a file in build/ has a name that incidentally contains the episode id in a non-episode-specific way, it will be silently deleted, violating the intent to only remove episode-specific build products.

## build/tools/media_census.mjs -- 2026-08-05T17:30:14.734Z

- **[high] path traversal**: The generated attestation's manifest path is resolved with path.resolve without validation against the project root, unlike other paths checked with inside().
  - Why: A crafted generated_review_attestation.json can set manifest to an arbitrary file path (e.g. ../../../../etc/passwd). The script will then read that file via sha() and statSync(), allowing an oracle to test file existence/hash and potentially leaking hash information in the census output.
- **[medium] incorrect manifest binding**: For owned-library documented misses, the evidence file (not an asset manifest) is added to the manifests Map and later included in manifestBindings.
  - Why: The census output will list the evidence file as a manifest binding, misleading downstream consumers who expect only actual asset manifests. This could cause false validation failures or incorrect processing based on the non-manifest file.
- **[low] temp file collision**: The temporary output file is written with flag 'wx' and never cleaned up on failure, so a stale temp file from a crashed run causes the next run to throw an error.
  - Why: If the process is interrupted after writing the temp file (e.g. between writeFileSync and rename), the next invocation will fail with EEXIST, blocking the tool unnecessarily.

## build/tools/opencode_sweep.mjs -- 2026-08-05T17:30:36.334Z

- **[medium, line 58] duplicated constant**: The REPO_CONVENTIONS text is duplicated verbatim from deepseek_sweep.mjs instead of being imported from a shared lib.
  - Why: The project rules explicitly flag constants duplicated across 2+ files as a bug class. This large string is copy-pasted between two independent sweep tools; if the conventions need to change (e.g., a new house rule), one copy will drift, causing inconsistent review instructions and potentially missing or false findings.
- **[low, line 38] input validation**: Invalid --interval-min values (e.g., 'abc') produce NaN, which is passed to sleep() causing immediate loop with no delay.
  - Why: If a user passes --interval-min=abc, Number('abc') becomes NaN. In loop mode, await sleep(NaN * 60000) calls setTimeout with NaN, which is treated as 0ms, so the sweep tight-loops and burns quota against the shared OpenCode key without the intended pause.

## build/tools/storyboard_advisor.mjs -- 2026-08-05T17:30:58.219Z

- **[high, line 115] incorrect bare-TH classification**: isBareTH() only checks b.type, ignoring cardType and segments, so beats with a cardType or segments that provide visual coverage are incorrectly counted as bare talking-head time.
  - Why: A beat like {cue: '...', cardType: 'list-reveal'} or one with segments containing media has b.type undefined, so isBareTH returns true. This inflates bareTHSoFar, causing the TH BUDGET advisor to suggest broll/takeover for beats that already have full visual coverage, producing false advisory warnings.
- **[medium, line 160] card variety miscounting**: cardTypeOf() returns b.cardType || b.type, so a beat with type 'talkinghead' is counted as a typed beat in the CARD VARIETY check, and the variety suggestion may fire for non-card types.
  - Why: If a draft has many talking-head beats (type 'talkinghead') but few actual cards, typeCounts will treat talkinghead as one of the 'typed beats' and may trigger 'CARD VARIETY' suggestions to use an under-used card type on a beat that is a talking head, which is misleading and not grounded in card usage.

## build/tools/chroma_key.mjs -- 2026-08-05T17:31:15.832Z

_DeepSeek response was not valid JSON for build/tools/chroma_key.mjs_


## build/tools/credentials_status.mjs -- 2026-08-05T21:35:02.421Z

- **[high, line 26] portability**: The final console.log hardcodes the channel name 'Wassup Doc' in the message about where credentials live.
  - Why: To ship a different episode/channel, this message would need manual editing; it should be generic (e.g., 'the .env file').

## build/tools/audit_layout.mjs -- 2026-08-05T21:35:27.351Z

- **[high, line 340] portability**: Hardcoded episode-specific forbidden strings in GATE 2M (e.g. "3,000 year-old honey", "beans can") are baked into the audit tool, so any other episode's rendered HTML that legitimately contains these phrases will fail, and genuinely stale content for other topics is never caught.
  - Why: Running this audit for a finance or true-crime episode triggers false FAILs on unrelated text, and the check is useless for all episodes except the honey one. These strings must come from per-episode data (e.g. build/audit_rules.json or a dedicated config).
- **[high, line 520] producer/reviewer collapse**: The asset-utilization block (GATE 2C) imports build/data.mjs (the producer's internal storyboard state) to diff planned assets against generated HTML, breaching the reviewer independence rule.
  - Why: The audit is supposed to review generated output only; reading data.mjs couples it to the producer's private data structure, so any change to how data.mjs declares assets silently changes audit results, and the check cannot be trusted as an independent review.
- **[medium, line 20] portability**: FFPROBE_PATH and FFMPEG_PATH default to Windows-specific binary paths (node_modules/ffprobe-static/bin/win32/... and ffmpeg.exe), making the tool fail on macOS/Linux unless the env vars are set.
  - Why: On a non-Windows developer machine running the pipeline unchanged, execFileSync throws because the default path doesn't exist, causing the audit to fail or skip critical checks (e.g. B-ROLL WINDOW, SLICE) with cryptic errors.
- **[medium, line 90] portability**: Face-zone rectangle (FACE = {x1:580,x2:1340,topHalf:540}) and caption quiet-zone floor (CAPTION_QUIET_ZONE_Y = 930) are hardcoded to this channel's talking-head framing and caption size, with no per-channel override.
  - Why: A different channel with a different host position or caption height will hit false FAILs (or false passes) on the FACE-ZONE and CAPTION QUIET ZONE gates. These should be derived from per-channel config (e.g. build/audit_geometry.json or channel_profile.json), not hardcoded.

## build/tools/audit_render_signature.mjs -- 2026-08-05T21:35:35.940Z

- **[high, line 19] portability**: Hardcoded competitor-derived ceilings (CUT_PACING) and fixed accent budget (ACCENT_BUDGET) are channel/brand-specific constants baked into shared tool code, not read from per-episode or per-channel configuration.
  - Why: If the brand system (production/BRAND_SYSTEM.md) changes or the tool is used for a different channel/niche, these numbers would be wrong; the tool would need to be hand-edited, violating the requirement that only per-episode data differs between runs.
- **[high, line 32] portability**: The tool reads build/storyboard_compiled.json from the current working directory (ROOT/build) but takes chaptersDir as an argument, assuming a specific repo layout where the compiled storyboard is always at the root build folder.
  - Why: For episodes that have their own build directories (e.g., videos/EPxxx/build), this path will point to the wrong or missing file, causing the tool to fail or audit the wrong episode's data; it should derive the compiled path from the episode directory or accept it as an argument.
- **[low, line 91] portability**: The accent-counting regexes are tightly coupled to gen.mjs's exact GSAP output strings; any change to gen.mjs's implementation (e.g., variable names, easing strings) will silently break the counts.
  - Why: This ties the audit to a specific producer implementation and is not robust across code evolution; a minor change in gen.mjs would cause under/over-counting without any error, potentially letting a budget violation pass or failing a compliant episode.

## build/tools/author_grocery_media_plan.mjs -- 2026-08-05T21:35:38.028Z

- **[high] portability**: Hardcoded grocery/bread-specific vocabulary permeates query templates, stopwords, mustShow/mustAvoid strings, and documentary search passes (e.g., 'grocery shelf', 'bread aisle', 'shopper reading bread label', 'pastry, croissant, cake', 'American bread market'), making this tool unusable for any other niche or channel.
  - Why: A true-crime or finance episode would generate nonsensical search queries and review criteria; the tool must be hand-edited for every non-grocery topic, violating the requirement that it run unchanged across niches.
- **[high] portability**: plan.profile is hardcoded as 'grocery-verdict-consumer-expose' and styleProfile as 'listicle_senior' rather than being derived from channel_profile.json or per-episode data.
  - Why: Shipping a different channel requires editing this shared tool to change these identifiers; they encode one channel's identity in code.
- **[medium] necessity**: The mediaType 'brand-logo' is never produced by shotClass (it only returns 'document', 'image', or 'video'), yet searchTerms, mustShow, brandName, and ladderFor all contain dead branches for it.
  - Why: These branches are unreachable at runtime, adding bloat and misleading future maintainers; the entire brand-logo path is dead code.

## build/tools/audit_readability.mjs -- 2026-08-05T21:35:43.831Z

- **[high, line 23] duplicate-constants**: READ_CPS, READ_PAD, READ_FLOOR are hardcoded here and must stay in sync with build/gen.mjs's readHold(), but they are not imported from a shared lib.
  - Why: If someone changes the reading-speed constants in build/gen.mjs (e.g., to 15 CPS) but not here, the audit will use stale values, causing dwell-time checks to pass cards that are actually on-screen too briefly (or fail valid ones). This is a real drift risk given the explicit 'must stay in sync' comment.
- **[medium, line 54] regex-over-restrictive**: The hostRe regex requires a style attribute on the card-host div; cards without a style attribute will not be matched at all.
  - Why: If any card-host element lacks a style attribute (e.g., it is positioned via classes or defaults), that card is silently omitted from the audit. Its dwell time and overlap with others are never checked, so a chapter with an unreadable overlap could pass the gate.
- **[medium, line 58] fragile-type-detection**: Type extraction relies on a brittle regex that can misidentify the card type, and falls back to stripping digits from the card ID, which may produce an incorrect type.
  - Why: If the inner HTML of a card-host doesn't match the expected structure (e.g., the first nested div is a header/decoration), the regex may capture a wrong class name like 'header' instead of the real type. That card could then be classified as non-readable, bypassing both dwell-time and simultaneous-readable checks, allowing genuinely unreadable cards to pass the audit.

## build/tools/deepseek_sweep.mjs -- 2026-08-05T21:35:49.416Z

- **[medium] dead output / mislabeled file**: writeJson(FINDINGS_JSON, state) writes the review state (file hashes) to build/audit/deepseek_sweep_findings.json, but the file is never updated with the actual findings produced by the sweep, and nothing in this script reads it back.
  - Why: Any consumer (tool, report, or human) expecting deepseek_sweep_findings.json to contain the findings will instead see the state ledger, and since the file is never appended to, it becomes stale and useless after the first pass -- it is both mislabeled and dead output.

## build/tools/cutout.mjs -- 2026-08-05T21:35:55.872Z

- **[high, line 153] correctness**: QA check fails any cutout with less than 5% transparent pixels, even if it has real alpha and was copied unchanged, causing false failures for tightly framed subjects.
  - Why: A product shot with real alpha where the subject fills 99% of the frame (e.g., a bottle with a tiny background) has pctTransparent ~0.01 (<0.05). Since pctTransparent >=0.005 it does not trigger removal, it gets copied, then QA flags it as FAIL, exiting non-zero and forcing unnecessary regeneration of a perfect cutout.
- **[medium, line 126] correctness**: The needsRemoval condition treats any image with pctTransparent < 0.005 as needing background removal even if it has a real alpha channel, triggering unnecessary hyperframes processing.
  - Why: A valid cutout with a very thin transparent border (common for anti-aliased edges) may have pctTransparent slightly below 0.005, e.g., a 2000x2000 image with a 1-pixel border (about 0.2% transparent). The script runs hyperframes remove-background, which could alter the alpha, degrade quality, and even introduce spills, all without need.
- **[low, line 36] correctness**: fs.statSync on input files is not wrapped in a try-catch, so a non-existent file throws an uncaught exception instead of a clear error message.
  - Why: If the user passes a path that doesn't exist (typo or stale reference), fs.statSync throws immediately, outputting a raw stack trace instead of a friendly usage error. The script should catch this and print a clear message, as it does for other input validation.

## build/tools/audit_css_risk.mjs -- 2026-08-05T21:35:57.541Z

- **[high, line 40] correctness**: The regex that extracts style attributes only matches double-quoted values (style="..."), so inline styles using single quotes are never inspected.
  - Why: If any chapter's index.html uses single-quoted style attributes (valid HTML), the gate will not detect the anti-patterns and will pass, when it should fail. This violates the fail-closed principle: the tool silently skips the style content instead of flagging it as unanalyzable.
- **[medium, line 63] correctness**: The fixed-width checks (flex and nowrap patterns) treat `width: auto` as a fixed width, producing false positives.
  - Why: An element with `flex:0 0 auto; width:auto;` or `white-space:nowrap; width:auto;` will be flagged as a fixed-width overflow risk even though `auto` is not a fixed width. This causes the gate to reject a chapter that is actually safe, breaking the build unnecessarily.

## build/tools/author_stock_shortlist.mjs -- 2026-08-05T21:35:59.186Z

- **[medium, line 91] correctness**: Gap detection fails when the total number of deduplicated candidates is less than the limit; a beat with fewer than limit candidates doesn't record a gap, so the shortlist can silently fall below the review floor and cause verify_media_review.mjs to fail later.
  - Why: For a beat with deduped.length=3 and limit=6, unclaimed.length=3, so `unclaimed.length < Math.min(limit, deduped.length)` evaluates to `3 < 3` (false) and no gap is recorded. The picks list has only 3 ids, which fails the required minimum of 4 scored candidates in review.mjs, but no gap triggers a broadened re-search.

## build/tools/author_storyboard_draft.mjs -- 2026-08-05T21:36:01.415Z

- **[high, line 146] portability**: Motion rationale for layered-blur uses a hardcoded rule key "product/food still" from the style profile, which will not exist in profiles for other niches (e.g., true-crime, finance), causing the rationale string to contain "undefined".
  - Why: For a channel whose style profile lacks a 'product/food still' motionGrammar rule (likely any non-food niche), every non-hero image beat not selected for parallax, contextual-evidence, or collage builds a rationale like 'undefined -- applied to this ... still'. This corrupts the storyboard output and requires editing this .mjs to ship a different niche, violating the portability rule.
- **[high, line 101] portability**: The literal-evidence detection regex is explicitly tailored to food labels/ingredients/nutrition facts; it will never match genuine literal evidence in other niches (e.g., a police report, a financial statement, a court document).
  - Why: For a true-crime or finance episode, manifest relevance reasons describing a real literal document (e.g., 'mugshot shows visible date', 'ledger lists transactions') will not satisfy LITERAL_EVIDENCE_RE, so the contextual-evidence treatment is never assigned even when the asset genuinely qualifies. This biases the tool to food episodes and forces per-niche regex edits, contradicting the requirement that shared tool code be unchanged across niches.

## build/tools/compile_storyboard.mjs -- 2026-08-05T21:36:02.186Z

- **[low, line 35] NECESSITY**: The mediaRows equality check in --verify is redundant with the finalSha256 and storyboardLockSha256 checks.
  - Why: In the verify condition, checking saved.finalSha256 === finalSha256 and saved.storyboardLockSha256 === lockSha256 already guarantees the storyboard and lock files are unchanged, so mediaRows (which are derived from final and lock) must be identical. The additional JSON.stringify comparison can only fail if the hash checks pass, which would require a SHA-256 collision, so this assertion cannot fail independently and duplicates an existing guarantee.

## build/tools/author_library_review.mjs -- 2026-08-05T21:36:10.884Z

- **[high, line 71] CORRECTNESS**: The merge at line 71 overwrites any existing library_review.json entry for a zero-candidate owned-library item with the auto-authored generic documented-miss verdict, silently discarding any manual review a human may have already written for that item.
  - Why: If a human previously hand-authored a detailed reason or a different verdict for an item that has zero local candidates, a subsequent run of this tool will replace that entry with the generic reason because items (which contains only zero-candidate documented-miss entries) is spread after existingItems, giving it precedence. This loses manual work, contradicting the tool's stated intent to never discard manual work.
- **[high, line 22] PORTABILITY**: The tool reads EPISODE but never uses it to locate per-episode files; it always reads hardcoded build/media_plan.json and assets/history/_review/library_inventory.json.
  - Why: Running the tool with an EPISODE argument such as EP001 while the current build/media_plan.json is from EP002 (or any other episode) will author documented-miss verdicts against the wrong plan and inventory, silently corrupting the review for the intended episode. The tool should incorporate EPISODE into the paths, e.g., build/<EP>/media_plan.json, but does not.
- **[low, line 4] PORTABILITY**: The comment references 'author_grocery_media_plan.mjs', a niche-specific tool name, which ties the pipeline to a grocery channel.
  - Why: This pipeline is intended to be generic across episodes and niches. The presence of a niche-specific tool name in shared tool code implies that the codebase itself is not fully generic and would need hand-editing to support a true-crime or finance channel, even though the code here is generic.

## build/tools/ec2_render.mjs -- 2026-08-05T21:36:11.688Z

- **[medium, line 114] correctness**: Unconditional copy of input-video.mp4 without existence check
  - Why: If a chapter lacks input-video.mp4, the script throws an ENOENT and the whole render fails, even though the chapter might be composited without a pre-existing video.
- **[low, line 116] correctness**: Asset reference regex does not strip query strings or fragments
  - Why: If an asset URL includes ?v=123 or #fragment, the captured path includes it, fs.realpathSync fails, and staging aborts for the whole chapter.

## build/tools/briefing.mjs -- 2026-08-05T21:36:12.016Z

- **[medium, line 77] Correctness**: Provider key names are interpolated into regular expressions without escaping, so keys containing regex metacharacters (e.g., '.', '+', '*') cause the check to match unintended strings.
  - Why: A key like 'API.KEY' would generate ^API.KEY=.+$ which matches 'APIXKEY=value', so a missing key could be reported as READY (or vice versa), silently hiding a configuration gap.
- **[medium, line 88] Silent data loss**: The try/catch around style-profile JSON parsing swallows all errors, so a malformed profile is silently omitted from the briefing output.
  - Why: If build/style_profiles/<file>.json is corrupt, the briefing does not list it and gives no warning; the user later hits a hard failure in storyboard.mjs, but the briefing gave no signal that the profile is unusable, violating the 'fail closed' ethos for a display step that should surface readiness.

## build/tools/audit_prose.mjs -- 2026-08-05T21:36:12.829Z

- **[high, line 67] portability**: Hard-coded German vocabulary (Platzhalter, einfügen, abgelehnt, etc.) in META_PATTERNS and VOICE_PATTERNS ties the tool to English/German-only channels.
  - Why: A French or Spanish channel would ship with production metadata on screen because these patterns would never match, defeating the gate's purpose.
- **[high, line 141] portability**: Hard-coded copy field list (orgDetail, sub, store, caption, copy, line1, line2, title, desc, body, quote) assumes a specific data.mjs schema.
  - Why: If an episode's viewer-facing text is stored under a different field name (e.g., 'description' or 'headline'), the gate silently skips it, allowing meta-prose to slip through.
- **[high, line 47] portability**: Hard-coded list of final.json/review.json keys (rationale, spoken_summary, reuseRationale, thematicReason, query, visual_intent) assumes a rigid producer schema.
  - Why: If the producer renames or adds fields (e.g., 'creativeSummary' instead of 'rationale'), those strings are never collected for cross-match, so verbatim production text on screen is not caught.
- **[medium, line 122] portability**: SVG reference regex only matches paths containing 'assets', 'brand', or 'branding' as the first component.
  - Why: An SVG stored under 'images/' or 'media/' would never be opened, so its text content and overflow heuristic are not checked, potentially leaving meta-vocabulary or overflow undetected.
- **[medium, line 60] correctness**: META_PATTERNS include generic words ('storyboard', 'candidate', 'variant') that can legitimately appear in viewer-facing content for certain topics.
  - Why: A documentary about filmmaking would show 'storyboard' on screen and be falsely flagged, blocking publication of an otherwise valid episode.
- **[low, line 87] dead code**: Unused variable `vbM` computed from an alternate viewBox regex.
  - Why: The result is never used; the code only relies on `vbW`. This is harmless but unnecessary work.

## build/tools/audit_crossref.mjs -- 2026-08-05T21:36:22.984Z

- **[high, line 77] correctness**: Number comparison is string-based after only stripping commas, so numerically equal values with different decimal precision (e.g., '1.5' vs '1.50') are treated as different, causing false failures.
  - Why: If a stat value is '1.5' and the script or transcript contains '1.50', the normalized strings differ ('1.5' vs '1.50') and the check fails, blocking an episode that actually has the number in the source.
- **[medium, line 49] correctness**: The entire script file is scanned for numbers, including non-spoken content like stage directions, so a stat can be falsely verified by a number that appears only in a stage direction or annotation.
  - Why: A script may contain a stage direction such as 'CUT TO: 30 seconds later' – if a stat says '30', the tool sees '30' in the script and passes, even though '30' was never spoken, allowing a fabricated stat to slip through.
- **[medium, line 44] correctness**: The fallback script search matches any file with 'script' in the name and the EP code, which could include research notes or other non-script documents that contain numbers, falsely verifying stats.
  - Why: If the canonical script is missing but a file like 'EP001_script_notes.md' exists in the root, it will be included as a script source, and any numbers in those notes (e.g., research data) would be added to sourceNumbers, allowing a fabricated stat to pass if it matches a number in the notes.

## build/tools/generate_image_ai33.mjs -- 2026-08-05T21:36:23.938Z

- **[medium, line 36] portability**: Hardcoded aspect ratio and resolution in image generation request.
  - Why: The tool forces every generated image to be 16:9 4K, ignoring any per-packet or channel-profile settings. To ship an episode that requires a different aspect ratio (e.g., 9:16 for shorts) or resolution, this shared tool must be hand-edited, violating the requirement that only per-episode data differ between runs.
- **[low, line 12] portability**: Usage error message hardcodes 'npm.cmd', a Windows-specific command.
  - Why: On Unix/macOS, running this tool would print a misleading command that uses 'npm.cmd' instead of 'npm', confusing users. The correct command should be platform-agnostic.

## build/tools/audit_sequence.mjs -- 2026-08-05T21:36:30.719Z

- **[medium, line 37] PORTABILITY**: Hardcoded LOCATION_WORDS array mixes English and German and is not configurable, tying the audit to a specific channel/niche.
  - Why: For a true-crime or finance episode, locations like 'courtroom', 'bank', 'classroom' are missing, so the same-location-keyword warn silently misses relevant adjacency. The German words (küche, krankenhaus, etc.) are inert for any non-German channel, and the list will need hand-editing for other niches, violating the requirement that shared tool code run unchanged across episodes.
- **[low, line 68] NECESSITY**: The consecutive-stills hard check is redundant with storyboard.mjs's validateBeats(), which already enforces the same rule using the same config value.
  - Why: The comment states that storyboard.mjs's validateBeats() already uses the same MAX_CONSECUTIVE_STILLS value. Since audit_sequence.mjs is wired into the lock and validateBeats() runs there as well, any violation is guaranteed to be caught earlier; this check can never be the first to fail and duplicates existing enforcement without adding a new guarantee.

## build/tools/chroma_key.mjs -- 2026-08-05T21:36:30.872Z

- **[high, line 126] correctness**: Self-verification only checks a lower bound on keyed fraction (>=3%), so severely over-keyed images pass as successful.
  - Why: A product fully or mostly matching the key color (e.g., a green apple on green background) will have near 100% of pixels keyed, keyedFraction=1.0, which passes. The output becomes fully or mostly transparent, and the pipeline continues as if the cutout is valid, silently losing the product. Also, a large key-colored object on a non-key background can exceed 3% and pass, producing a cutout with a hole in the object.

## build/tools/analyze_reference_videos.mjs -- 2026-08-05T21:36:31.777Z

- **[high, line 28] correctness**: sampleWindows first window uses fixed length 90 even for videos shorter than 90s, and for videos shorter than 60s all windows start at 0, causing the same cuts to be counted in multiple windows.
  - Why: For a 30s video, sampleWindows becomes [{0,90},{0,30},{0,30},{0,30},{0,30}]. sampledSeconds sums window.length (90+30+30+30+30=210) instead of the actual 30s decoded, so estimatedCuts is undercounted (cuts/210*duration vs /30). Also perWindowShots includes each cut in all overlapping windows, inflating the shot-length sample and skewing average/median shot seconds.

## build/tools/audit_all.mjs -- 2026-08-05T21:36:32.177Z

- **[high, line 310] CORRECTNESS**: Episode directory case sensitivity is handled inconsistently: the script explicitly supports case-insensitive episode dirs (e.g., Ep008 vs EP008), but the render-plan and snap attestation comparisons treat episode strings case-sensitively.
  - Why: When an episode directory is named with a non-uppercase prefix (e.g., videos/Ep008), `ep` becomes 'Ep008'. If render_plan.json or snap_report.json store the episode as 'EP008', the strict `!==` comparison fails, causing a false PROVENANCE FAIL and blocking an otherwise valid audit.
- **[low, line 60] NECESSITY / BLOAT**: The contrast-scanning block inside the `run()` helper is unreachable: it triggers only when `label` matches /hyperframes check/, but no call to `run()` in this file uses such a label.
  - Why: The conditional `if (/hyperframes check/.test(label))` is dead code, since all `run()` invocations use labels like 'LAYOUT', 'SPELLCHECK', etc. The hyperframes check runs via the separate async worker, which already scans for contrast. This adds confusion and is a maintenance burden.
- **[medium, line 450] PORTABILITY**: The tool-invocation ledger cross-check only inspects history_manifest.json, despite its comment stating it should cross-check all fetched tiers (pexels, pixabay, openmedia, archive, logos).
  - Why: If another episode or channel uses any of the other fetched source manifests, their entries are never verified against the invocation ledger. A hand-written or copy-pasted entry in those manifests would pass undetected, violating the gate's stated purpose and creating a provenance gap.

## build/tools/fetch_entity_inventory.mjs -- 2026-08-05T21:36:34.662Z

- **[high, line 156] CORRECTNESS**: Overwrites earlier entity inventory when two entities share the same section
  - Why: If the manifest contains multiple entities with the same `section` (e.g., two brands in the same product category), the loop assigns to `entities[entity.section]` repeatedly, silently discarding all but the last. The final `entity_inventory.json` then lacks candidates for the earlier entities, so `fetch_history_media.mjs` cannot warm-start from them and the inventory under-reports availability.

## build/tools/episode_metrics.mjs -- 2026-08-05T21:36:36.648Z

- **[high, line 130] portability**: The tool hardcodes niche-specific logic: it looks for productionClass values 'product-proof' and 'source-document', reports a fixed target band [40,60], and uses a marker string 'realBrandFootageSharePct' that only make sense for a product/grocery review channel.
  - Why: For a true-crime or finance episode, the media_plan.json will not define these production classes, so realBrandFootageShare() reports 0% or null, and the target band is meaningless. This forces hand-editing of shared tool code to ship a different niche, violating the requirement that build/tools/*.mjs remain niche-agnostic.
- **[medium, line 47] correctness**: lastStatus and lastAgent are taken from the last element of the 'attempts' array, but the array order is not guaranteed to be chronological because journal.active is an object whose values are iterated in insertion order, which may not reflect start times.
  - Why: If multiple active runs exist for the same stage (e.g., two concurrent attempts), the last one in the array might not be the most recently started attempt, so the reported lastStatus/lastAgent could be stale or incorrect.

## build/tools/audit_visual.mjs -- 2026-08-05T21:36:42.399Z

- **[high, line 139] correctness**: Luminance sampling averages over the entire crop region, which includes text pixels, so the measured 'background' luminance is a blend of text and background, not the true background.
  - Why: For a card with white text on a dark background, the average luminance is pulled up by the text, so the computed contrast ratio is lower than the real contrast, causing a false FAIL for a legible frame; conversely, dark text on light background can be pulled down, causing a false PASS for an illegible frame.
- **[high, line 49] portability**: Hardcoded regexes KNOWN_CHROME_IDS and KNOWN_MEDIA_IDS and the full-frame detection regex assume this producer's element naming conventions (bg-video, stinger, wash, rail, railfill, railknob, brvid, tkobr, sbmedia, hookmedia, closemedia).
  - Why: Any other channel or template uses different id/class names for the same functional elements (e.g., 'bgvideo', 'broll', 'media'), so these elements will not be recognized as known chrome/media and will be flagged as UNKNOWN FULL-FRAME TYPE, causing the gate to FAIL on every chapter for a valid production.
- **[medium, line 97] portability**: The broll-caption card type gets a hardcoded sampling rectangle (l:60, t:820, w:1150, h:110) that mirrors the exact CSS of this producer's .broll-caption class.
  - Why: If a different channel's b-roll caption uses a different position or size (say, centered, or full-width), the sampler will measure the wrong region (e.g., raw B-roll or the gradient fade), yielding a misleading contrast ratio and either a false FAIL or a false PASS.
- **[medium, line 135] portability**: Hardcoded FRAME_W=1920 and FRAME_H=1080, and the fullFrame check in parseFullFrameUnknowns (line 59) also hardcodes 1920px/100% and 1080px/100%.
  - Why: If any episode is rendered at a different resolution (e.g., 4K or square), the clamp/crop logic and the full-frame detection will be wrong: cards near edges will be cropped incorrectly, and full-frame elements with width:100% and height:100% will not be recognized as full-frame, so they will be skipped and not fail-closed.

## build/tools/audit_gate_security.mjs -- 2026-08-05T21:36:43.654Z

- **[high, line 113] correctness**: The scanner for untracked production targets only looks at the first non-flag token after the interpreter, so a flag that takes a value (e.g. `--config file.json`) will make that value be mistaken for the target and skip the real `build/...` target, leaving it unchecked.
  - Why: An untracked build script can be added to package.json and executed via a flag, bypassing the gate-tier check, because the audit fails to scan past flag arguments to the actual target.
- **[low, line 20] correctness**: The audit reads several critical files at the top (gate_integrity.mjs, stage_runner.mjs, etc.) and will throw a synchronous exception if any is missing, producing a stack trace instead of the expected JSON report with a `FAIL` status.
  - Why: If a required file is deleted or renamed, the audit cannot report the missing file as a finding; it crashes, which may be mistaken for a different failure in CI.

## build/tools/generate_image_pollinations.mjs -- 2026-08-05T21:36:48.058Z

- **[medium, line 62] data-loss**: No validation that packet.episode and packet.beatId are present before using them in the output filename.
  - Why: If a packet omits either field, the filename becomes 'undefined_undefined.jpg', causing collisions and silent overwrites across different packets.
- **[low, line 62] data-loss**: Output filename is not unique per generation (no seed or timestamp), so re-running with the same packet overwrites the previous image.
  - Why: Re-running the tool for the same episode/beat produces a different random seed but writes to the same path, silently replacing the earlier image.

## build/tools/audit_content_dupe.mjs -- 2026-08-05T21:36:50.349Z

_DeepSeek response was not valid JSON for build/tools/audit_content_dupe.mjs_


## build/tools/fetch_history_media.mjs -- 2026-08-05T21:36:51.570Z

- **[high, line 234] portability**: The entitySection extraction assumes beatId always contains "_shot" (".split("_shot")[0]"), tying this generic tool to the specific author_grocery_media_plan.mjs naming convention.
  - Why: If any episode's plan uses a different beatId format (e.g., a true-crime or finance channel that doesn't use the '_shot' suffix), entitySection resolves to the whole beatId or empty string, so entity_inventory.json lookups silently miss all pooled candidates, degrading sourcing coverage without any error.
- **[medium, line 179] correctness**: persistStripCandidate writes strip_progress.json with writeJson but never awaits it, and the shared stripProgress object is mutated before each write, so concurrent workers can lose updates.
  - Why: With STRIPS_CONCURRENCY=8, multiple workers call persistStripCandidate near-simultaneously; a later write can serialize a snapshot that lacks an earlier worker's entry, so strip_progress.json can become incomplete. On resume (materializeStrips reads this file), missing entries mean those candidates are re-materialized, wasting network/CPU time; in the worst case the file is left with only a subset of entries, undermining the checkpoint's purpose.

## build/tools/generate_sfx_ai33.mjs -- 2026-08-05T21:36:51.969Z

- **[medium, line 29] missing validation**: The manifest is written with `episode: plan.episode` without checking that `plan.episode` exists and is a non-empty string.
  - Why: If a plan file without an `episode` field is passed (e.g., produced by a buggy or nonstandard generator), the generated manifest will contain `episode: undefined`, which can break downstream consumers that expect a string ID.
- **[low, line 16] concurrency**: The loop processes each cue sequentially, awaiting the API call, poll, and download for each cue one at a time.
  - Why: All cues are independent I/O operations; running them serially increases wall-clock time linearly with the number of cues, and a large plan could take much longer than necessary, slowing the production pipeline without any correctness benefit.

## build/tools/audit_semantic_frames.mjs -- 2026-08-05T21:37:02.640Z

- **[medium] correctness**: The transcript file used for cue anchoring is not included in sourceHashes during frame extraction.
  - Why: If the transcript (videos/<EP>/build/transcript/audio.json) is modified after frame extraction, the verification step will not detect it because only final.json, data.mjs, and storyboard_lock.json are hashed. Since the beat windows are derived from the transcript, a changed transcript could lead to reviewing frames that correspond to different windows, yet verification would still pass.
- **[medium] portability**: Transcript parsing logic is duplicated from lib/transcript_cue.mjs instead of reusing it.
  - Why: The code manually parses segments/words from the transcript to derive cue start times, duplicating the canonical loadWords() logic. Any change to lib/transcript_cue.mjs (e.g., format handling) would need to be mirrored here, risking divergence and subtle bugs in a shared tool that must work across all episodes.
- **[medium] portability**: Regexes for parsing chapters and items from build/data.mjs are duplicated from pipeline.contract.mjs.
  - Why: The chapter and item parsing regexes are identical to those in pipeline.contract.mjs (as noted in the comment). If the data.mjs format ever changes, both files must be updated in sync; missing one update would cause a tool to silently fail or produce wrong results. This duplication is a known bug class in this repo.
- **[low] correctness**: The mtime freshness check can fail spuriously when the review sheet is touched without content change.
  - Why: The verification compares pass.mtimeMs < sheet.mtimeMs to enforce that the pass postdates the sheet. If the sheet's mtime is updated (e.g., by a backup or file sync) without changing its content, the hash check still passes, but this mtime check fails, causing a false verification failure. The hash check already catches content changes, making this redundant and potentially harmful.

## build/tools/lib/files.mjs -- 2026-08-05T21:37:03.754Z

- **[high, line 31] security**: assertInside uses path.resolve which does not resolve symlinks, allowing a symlink inside the root to point outside and bypass the containment check.
  - Why: If an attacker can place a symlink (e.g., scripts/EP001/evil -> /etc/passwd) inside the project root, assertInside(root, 'scripts/EP001/evil') would resolve to a path inside root and pass, but subsequent reads/writes via that path would access the external target, violating the security boundary.

## build/tools/lib/handoff_guard.mjs -- 2026-08-05T21:37:05.047Z

- **[high, line 32] race condition**: The read-modify-write of handoff_authorization.json is not atomic, allowing concurrent invocations to both pass the usedTools check and overwrite each other's updates.
  - Why: If two Guarded tools are invoked in parallel (e.g., by a parallel build step), both read the same grant file with usedTools not containing either scriptName. Both pass the check and each write a new grant with its own script appended. The last rename wins, so one tool's usage is lost, permitting that tool to be called again within the same stage and violating the one-use-per-token guarantee.

## build/tools/lib/production_ready.mjs -- 2026-08-05T21:37:08.073Z

- **[medium, line 5] portability**: Hardcoded preflight script 'preflight_documentary.mjs' ties the production-ready gate to the documentary niche.
  - Why: If the pipeline is run for a non-documentary episode (e.g., true-crime or finance), this function still invokes the documentary-specific preflight, which may contain niche-specific checks or omit others, forcing hand-editing of shared tool code to ship a different video.

## build/tools/lib/face_check.mjs -- 2026-08-05T21:37:10.692Z

- **[high, line 55] portability**: Default `maxFaceAreaFraction` is hardcoded to 0.10 instead of being read from per-episode config.
  - Why: The comment says the default matches the policy in `build/config/youtube_transformative_policy.json`, but the value is a literal. If an episode sets a different threshold (e.g., 0.15), any caller that omits the second argument will still use 0.10, leading to incorrect accept/reject decisions for face detection.

## build/tools/lib/batch_hash.mjs -- 2026-08-05T21:37:11.021Z

- **[medium, line 75] Necessity / Bloat**: computeItemHash recomputes the entire immutableBatchPayload for each call, building the full payload (all items and their candidates) even when only one item is needed. If a caller loops over many items to compare per-item hashes, this becomes O(n^2) work.
  - Why: A tool that calls computeItemHash for each item (e.g., to detect which items changed) will repeatedly construct the entire payload for all items, causing unnecessary CPU and memory usage. The cost is proportional to the number of items times the total payload size, which could be significant for large plans.

## build/tools/lib/freshness.mjs -- 2026-08-05T21:37:20.484Z

- **[high, line 19] correctness**: checkStampFreshness returns status "missing" when the JSON file exists but the freshness date field is absent, conflating a truly absent stamp file with a malformed one.
  - Why: A gate that treats "missing" as 'no stamp needed' (e.g., first run or optional stamping) will incorrectly pass when the stamp file exists but lacks the expected date field, allowing a stale or never-verified external dependency to go unchecked. This violates the fail-closed rule: a check that cannot evaluate its input should fail, not skip.

## build/tools/lib/llm_rate_tracker.mjs -- 2026-08-05T21:37:23.598Z

- **[high] correctness**: releaseReservation pops the last in-flight entry without verifying it matches the caller's reservation, so concurrent async tasks that reserve and finish out of order can leave one reservation leaked and another removed prematurely.
  - Why: If task A reserves (pushes A), task B reserves (pushes B), then A finishes and calls release, it pops B, leaving A's slot reserved even though A's call is done. A subsequent reserve check will see A's phantom reservation and may falsely rate-limit; if B fails without releasing, A's slot persists until process exit, permanently blocking that combo.

## build/tools/lambda_render.mjs -- 2026-08-05T21:37:24.741Z

- **[high, line 129] portability**: Hardcoded render defaults (quality high, 1920x1080, 30fps, chunk-size 60, max-parallel-chunks 4) are baked into the shared tool, making it specific to one channel's rendering policy.
  - Why: A different channel or episode may require a different resolution, frame rate, or chunking strategy (e.g. 24fps, 720p). These values cannot be overridden because the tool hard-fails on any flags (line 35), so the only way to change them is to edit this shared build tool, violating the requirement that only per-episode data differ.
- **[high, line 108] correctness**: The .mp4→webm conversion loop only processes top-level files in the staging directory, missing videos in subdirectories.
  - Why: If a chapter references a video in a subdirectory (e.g. <video src='videos/clip.mp4'>), that file is not in the top-level stageDir, so it is not converted to .webm. The HTML patching (line 120) still replaces the filename with .webm, but the .webm file doesn't exist, causing the Lambda render to fail (or hang) with a missing-file error.
- **[medium, line 78] portability**: The reference regex only captures paths under assets/fonts/vendor, so other relative paths (e.g. 'videos/input.mp4') are not staged for upload.
  - Why: The staging logic assumes all referenced assets live in those three directories. If a chapter uses any other directory structure (e.g. a 'media/' folder), the referenced file is not copied to the staging dir, causing the Lambda job to report a missing file. This makes the tool dependent on the project's specific asset layout.
- **[low, line 35] correctness**: The tool hard-fails on any '--' flag, yet later prints 'pass --keep-s3 to retain' (line 184), which is contradictory and misleading.
  - Why: A user seeing the cleanup message may try to run with --keep-s3 to retain the S3 object, but that flag causes an immediate hard exit (status 2) due to the flag check on line 35, so the option is not actually available. The message should be removed or the flag policy adjusted.

## build/tools/guard_snap.mjs -- 2026-08-05T21:37:25.210Z

- **[medium, line 38] error handling**: In reportValid(), the code assumes build/snap_report.json parses to an object; if it contains valid JSON that is not an object (e.g., null), accessing rep.episode throws a TypeError and crashes with an unhandled exception instead of a controlled die message.
  - Why: If snap_report.json contains exactly 'null' (e.g., a corrupt or empty state), the line 'if (rep.episode !== EP)' throws 'Cannot read properties of null (reading "episode")', so the guard fails with a raw stack trace rather than the intended diagnostic, violating the fail-closed doctrine with an unhelpful error.

## build/tools/lib/env.mjs -- 2026-08-05T21:37:26.173Z

- **[high, line 35] correctness**: Quoted values with an inline comment are not unquoted.
  - Why: For a line like KEY="secret" # comment, the else branch strips the comment but leaves the surrounding quotes intact, so the parsed value becomes '"secret"' instead of 'secret'. Callers then receive a credential with literal quote characters, causing authentication or other direct-use failures.
- **[medium, line 17] correctness**: Multi-line value continuation stops at any line containing a quote character, not just the true closing quote.
  - Why: If a quoted multi-line value contains an internal quote on a non-closing line (e.g. KEY="he said \"hi\"
more"), the loop terminates early because `rest.includes(q)` becomes true on that line, truncating the value and causing silent data loss.

## build/tools/generate_music_ai33.mjs -- 2026-08-05T21:37:29.276Z

- **[medium, line 33] portability**: Prompt hardcodes "Instrumental documentary underscore" as a fixed style prefix, which is not derived from the episode's channel profile and may be inappropriate for non-documentary niches.
  - Why: To ship a finance or true-crime video, an engineer would have to hand-edit this shared tool to change the genre style, violating the rule that only per-episode data should differ between runs.
- **[medium, line 73] performance**: Candidate generation loops over each cue and each index sequentially, awaiting API creation, polling, and download for every candidate before moving to the next, even though all these I/O operations are independent.
  - Why: A plan with 10 cues and 2 candidates per cue would make 20 sequential API round-trips and downloads, each potentially taking up to 45 minutes, turning what could be a parallel batch into many hours of serial wall-clock time.

## build/tools/lib/census_integrity.mjs -- 2026-08-05T21:37:35.042Z

- **[medium, line 25] Correctness - input validation**: verifyCensusFresh throws an unhandled TypeError on malformed census fields instead of returning error strings.
  - Why: If census.manifestBindings is not an array (e.g., a string) or any path field (census.plan, census.providerPreflight, etc.) is not a string, the for-of loop or path.resolve throws, crashing the verifier rather than returning a 'missing/changed/unbound' error. This violates the function's contract of returning an errors array and the fail-closed principle in a non-graceful way.

## build/tools/lib/media_review_ledger.mjs -- 2026-08-05T21:37:36.454Z

- **[high, line 88] race condition**: Ledger writes are read-modify-write without any lock, so concurrent processes can lose updates.
  - Why: Two beats running in parallel both read the same ledger file, each add/update their own entry, then both rename their temp files; the last rename silently discards the other's writes. If the two writes are for the same candidate+requirement key (e.g., a parallel re-review triggered by a cache miss), the retained verdict may be the opposite of what the other reviewer concluded, and a future run will replay that stale/wrong verdict because the ledger treats it as authoritative and skips a real review.

## build/tools/lib/plan_binding.mjs -- 2026-08-05T21:37:49.554Z

- **[medium, line 50] security**: Path traversal via symlink in supersession ledger: snapshotPath is only checked lexically against root, but fs.statSync and fs.readFileSync follow symlinks, so a symlink inside the repo pointing outside bypasses the root containment check.
  - Why: An attacker with write access to the repo (e.g., via a malicious commit) could add a ledger entry with fromSnapshot pointing to a symlink that resolves to an arbitrary file outside the repo. The code's startsWith check passes because the symlink path is under root; the file content is then read and its content hash compared, potentially bypassing the binding check or leaking file existence/hash information.

## build/tools/lib/stage_journal.mjs -- 2026-08-05T21:37:55.283Z

- **[high, line 78] correctness**: Lock file is never refreshed during the critical section, so a long-running mutate() can have its lock removed by another process after 120s, leading to concurrent write corruption.
  - Why: If a mutate() call (e.g., a stage that performs heavy work in fn) exceeds 120 seconds, another process waiting on the lock will see the lock as stale (mtime > 120s), delete it, and acquire a new lock while the first process is still active. Both will then write to stage_journal.json, causing lost updates or corrupt JSON.
- **[high, line 187] correctness**: stageTrustworthy() returns ok:true when a stage has an active, fresh run that is still in progress, incorrectly treating its output as trustworthy.
  - Why: The loop over active runs only returns false if the run is stale or dead. If a stage was started recently and is still alive (heartbeating), the function proceeds to check history. If the last history event is 'started' or 'running', it returns ok:true. This could cause a downstream consumer to trust a partial artifact produced by an unfinished run, e.g., a producer killed mid-write that flushes a valid but incomplete file.

## build/tools/llm_review_frames.mjs -- 2026-08-05T21:37:55.658Z

- **[high, line 32] bypassable independence check**: The independence check between producerRunId and reviewerRunId is skipped entirely when STAGE_RUN_ID is unset, since reviewerRunId becomes an empty string and the condition `reviewerRunId && sheet.producerRunId && reviewerRunId === sheet.producerRunId` evaluates to false.
  - Why: A user can run this tool manually without setting STAGE_RUN_ID, producing a PASS file that does not satisfy the independence requirement. This subverts the anti-rubber-stamp control, allowing the same run to be both extraction producer and reviewer undetected. The fail-closed principle demands that a missing required environment variable cause a hard failure, not a silent bypass.
- **[medium, line 52] hardcoded media mime type**: The tool hardcodes `mimeType: "image/png"` when sending the frame to the LLM, but it never checks the actual file format of `frame.frame`.
  - Why: If the frame extraction produces JPEG, WebP, or any other format (which is plausible for a generic pipeline), the LLM receives the binary with a wrong MIME type, potentially causing rejection, misprocessing, or hallucinated descriptions. The tool should infer the MIME type from the file extension or use a format-agnostic upload, and fail if the format is unsupported.

## build/tools/llm_draft_text.mjs -- 2026-08-05T21:38:00.362Z

- **[high, line 108] correctness**: Missing LLM call in runDocConsolidation: result is null so result.text throws TypeError, making --type doc-consolidation unusable.
  - Why: When running `node build/tools/llm_draft_text.mjs --type doc-consolidation ...`, the loop never invokes runLlmTask/callDraft; it directly reads result.text with result initialized to null, causing a crash before any consolidation happens.
- **[high, line 28] portability**: Hardcoded genre-specific language ('documentary', 'SCRIPT_RESEARCH_CONTRACT.md') in shared tool prompts ties the pipeline to one niche.
  - Why: The script-section and youtube-metadata prompts contain 'documentary' and reference a specific contract file; to ship a true-crime or finance episode, a developer must hand-edit these prompts, violating the requirement that tools run unchanged across niches.

## build/tools/lib/review.mjs -- 2026-08-05T21:38:01.234Z

- **[high, line 13] correctness**: reuseAllowed returns true whenever the asset already appears in the owners list, regardless of how many times it has been used, so MAX_ASSET_REUSE=3 is never enforced.
  - Why: With owners=[{name:'a'},{name:'a'},{name:'a'}] and name='a', the function returns true for a 4th use, allowing the same media to appear more than the permitted 3 times.
- **[high, line 27] correctness**: spacingAllowed skips the gap check for any previous owner with the same asset name, so adjacent or close reuse is never rejected.
  - Why: With owners=[{name:'a',position:1}], name='a', position=2, the condition o.name===name returns true, so the gap of 1 (< MIN_REUSE_GAP=4) is accepted, violating the spacing rule.

## build/tools/lib/http.mjs -- 2026-08-05T21:38:01.804Z

- **[medium, line 96] timeout scope**: The `timeoutMs` passed to `request()` only bounds the time to receive response headers; the body is streamed without any per-call timeout, relying solely on the global 15-minute `bodyTimeout` set on the undici dispatcher. This contradicts the comment claiming individual calls bound overall wait via `timeoutMs`.
  - Why: A caller using `download()` with a 60s timeout expects the entire download to abort after 60s, but if the server sends headers quickly and then stalls mid-body, the download can hang for up to 15 minutes, tying up resources and misleading the caller about the actual timeout.
- **[low, line 99] redirect override**: `request()` unconditionally sets `redirect: "follow"`, overriding any `redirect` option the caller passes. This prevents callers from controlling redirect behavior (e.g., to avoid following redirects to unintended hosts).
  - Why: A caller that needs to handle redirects manually (for security or to capture the final URL) cannot do so because their `redirect: "manual"` or `"error"` is silently replaced with `"follow"`, potentially causing the request to follow a redirect they wanted to intercept.

## build/tools/lib/provider_clients.mjs -- 2026-08-05T21:38:05.955Z

- **[high, line 42] correctness**: providerCacheFile cache key omits per-request options like youtubeMaxDurationSec, so cached results for one item are incorrectly reused for another item with different duration limits.
  - Why: For YouTube search, the result depends on item.youtubeMaxDurationSec. If item A (max=180) caches first, item B (max=300) will get the same cached result, permanently missing videos between 181-300s. If item A has 300 and item B 180, cached results include too-long videos that later fail at materialization.
- **[medium, line 65] portability**: RELEVANCE_STOPWORDS contains niche-specific vocabulary (e.g., 'grocery', 'aisle', 'shopping', 'consumer', 'food') that is not generic to all video niches, forcing hand-editing for different topics.
  - Why: For a finance or true-crime episode, these words are irrelevant, but if a food-related query contains them, they are stripped from relevance terms, causing false negatives and potentially accepting irrelevant results. The list must be manually pruned per niche, violating the run-unchanged requirement.
- **[low, line 305] portability**: Default youtubeMaxDurationSec of 180 seconds is a user-specific workflow choice that silently encodes one channel's preference into shared tooling.
  - Why: The comment says it matches the user's demonstrated manual workflow, not a generic default. For other channels/episodes that need longer source videos, the default would incorrectly exclude them unless every item explicitly overrides youtubeMaxDurationSec, which is easy to miss.

## build/tools/lib/render_fingerprint.mjs -- 2026-08-05T21:38:06.799Z

- **[high, line 21] Correctness**: Percent-encoded fragment references (e.g., `#` as `%23`) are not stripped, causing spurious missing-file errors.
  - Why: A valid HTML reference like `href="style.css%23theme"` is treated as a file literally named `style.css%23theme`; the split only occurs on literal `?` and `#`, so `%23` remains in the path, and fs.existsSync fails, throwing an error even though `style.css` exists.
- **[medium, line 11] Correctness**: Fingerprint only includes direct HTML references; assets referenced from included CSS files are not added.
  - Why: If index.html references `style.css`, then `style.css` references `image.png` via `url(image.png)`, and `image.png` changes without `style.css` changing, the fingerprint remains unchanged, so the render cache is not invalidated, yielding stale output.

## build/tools/lib/invocation_log.mjs -- 2026-08-05T21:38:07.110Z

- **[medium, line 25] NECESSITY/BLOAT**: The full O(n) chain validation is still performed on every mutate call, so the pipeline remains O(n^2) overall despite the comment claiming only tail validation.
  - Why: With hundreds of tool invocations during an episode run, each invocation re-walks the entire log via validateChain(log) at line 25, defeating the intended optimization in the comment and causing quadratic time growth.
- **[medium, line 34] CORRECTNESS**: The temp file name is based solely on process.pid, which can be reused after a crash, causing a stale temp file to trigger EEXIST and abort the write.
  - Why: If a previous process crashes after writing temp but before rename, a later process with the same PID will fail to open the temp file with flag 'wx', breaking the log write.
- **[low, line 22] CORRECTNESS**: The 30-second staleness threshold for the lock file can break mutual exclusion if a mutate operation takes longer than 30 seconds.
  - Why: If a processes holds the lock for more than 30 seconds (e.g., due to OS pause or slow filesystem), another process will consider the lock stale, remove it, and acquire it, leading to concurrent writes and possible ledger corruption.

## build/tools/lib/llm_limits.mjs -- 2026-08-05T21:38:09.659Z

- **[medium, line 50] correctness**: chunkWithOverlap silently accepts non-array input and returns [list] instead of failing, leading to downstream processing errors.
  - Why: If a caller passes a non-array (e.g., a string) to chunkWithOverlap, the early return produces an array containing that value as a single chunk. Subsequent code expecting an array of chunks will receive a single non-array element, causing incorrect iteration or crashes. This violates the repo's fail-closed principle; the function should throw on non-array input.

## build/tools/lib/entity_manifest.mjs -- 2026-08-05T21:38:10.926Z

- **[high, line 36] correctness**: ORDINAL_PREFIX regex strips leading adjectives like 'best', 'top', 'worst', 'safest' without requiring an ordinal number, mangling the derived subject.
  - Why: Any beat narration beginning with 'The best' (e.g., 'The best bread for toast is Rye') has 'The best' stripped, leaving 'bread for toast is Rye' as the subject, which is not the named entity. This will occur across all niches and corrupt the entity manifest for most episodes.
- **[medium, line 72] correctness**: selfDomain uses a loose substring match (compact.includes(name) || name.includes(compact)) that can attribute an unrelated host as the brand's own domain.
  - Why: For subject 'Apple' and citation host 'pineapple.com', name='pineapple' includes compact='apple', so it returns pineapple.com as Apple's domain. Similarly, subject 'Ace' and host 'racecar.com' would falsely match. This produces wrong logo-lane data silently when the override file is absent.
- **[medium, line 129] silent data loss**: The `exact` field is hard-limited to the first three visualAnchors, dropping any additional anchors that are required on screen.
  - Why: If a beat has more than three visualAnchors (e.g., a shot list of 5 required elements), the extra ones are silently omitted from the entity manifest. Downstream consumers expecting all anchors for the proof-shot check will miss required on-screen text, causing media-plan gaps without any error.
- **[low, line 112] edge case**: A non-first beat with empty narration (visual-only beat) will fail with a misleading error, as alignCue cannot match an empty string.
  - Why: If any beat after the first has no narration (e.g., a purely visual transition), opening is '', alignCue returns null, and the code throws 'opening sentence ... does not appear in the transcript', aborting the entire pipeline even though the beat is valid. The error message does not indicate the actual cause (missing narration).

## build/tools/lib/stage_context.mjs -- 2026-08-05T21:38:16.691Z

- **[medium, line 12] CORRECTNESS**: Age check assumes active.updatedAt/startedAt are date strings; if they are Unix timestamps (numbers), Date.parse returns NaN and the check always fails.
  - Why: If the writer of build/stage_journal.json stores timestamps as epoch milliseconds (a common format), Date.parse(number) converts to '1700000000000' which yields NaN, so age becomes NaN, the condition `age >= 0 && age <= 120000` is false, and requireStageContext exits even though the capability is valid.

## build/tools/lib/gate_integrity.mjs -- 2026-08-05T21:38:19.921Z

- **[high, line 109] portability**: Grocery-specific file names are hardcoded in GATE_FILES_HARDCODED and GATE_FILES_AUTO, tying the pipeline to the grocery niche.
  - Why: The pipeline is required to run unchanged for any niche (true-crime, finance, etc.), but the integrity manifest hardcodes grocery-specific files like 'author_grocery_media_plan.mjs', 'test_grocery_sourcing.mjs', 'prepare_grocery_episode.mjs', 'grocery_evidence_sources.json', and 'research_grocery_evidence.mjs'. Shipping a non-grocery episode would require hand-editing these lists, violating the portability requirement.
- **[high, line 206] correctness**: Reviewer tools (llm_review_media.mjs, llm_review_frames.mjs, llm_review_audio.mjs) are placed in the AUTO tier instead of HARDCODED, allowing them to be self-repinned without user approval.
  - Why: The design states that judges/validators must be HARDCODED and only producers may self-repin. By placing review tools in AUTO, an agent can modify these tools (which judge producer output) and auto-approve the change, silently weakening the checks. This violates the fail-closed integrity model.

## build/tools/media_library.mjs -- 2026-08-05T21:38:25.553Z

- **[high, line 28] portability**: The STOPWORDS set contains niche-specific vocabulary (food/cooking: 'kitchen', 'pantry', 'food', 'fresh', etc.) that is not generic across episodes.
  - Why: For a true-crime or finance episode, subject terms like 'pantry' or 'fresh' would be stripped by tagsFor(), causing findMatches() to miss relevant library entries. This hardcodes a particular niche into shared tool code and would require manual editing to support other content.
- **[medium, line 96] correctness**: In registerEntry(), when an existing file is found, timesReused is set to (existing.timesReused || 1) instead of incrementing.
  - Why: Re-registering the same file (e.g., for a different beat) should increment the reuse count, but if timesReused is already 2, it stays 2 instead of becoming 3. This corrupts reuse statistics used for tracking and reporting.

## build/tools/lib/sourcing_policy.mjs -- 2026-08-05T21:38:30.830Z

- **[high, line 18] portability/correctness**: QUERY_STOPWORDS contains domain-specific words like 'food' and 'kitchen' that strip core subject terms from queries.
  - Why: A query 'food review' is reduced to a single term ('review') and fails the `queryTerms.length < 2` check in validateSearchPasses, rejecting a legitimate query for the intended grocery pipeline; a true-crime query 'kitchen evidence' fails similarly. The stopword list hardcodes a niche vocabulary and violates portability.
- **[medium, line 30] portability**: QUERY_FILLER includes niche words like 'consumer', 'genuine', 'truthful' that are removed from query construction in shortQuery.
  - Why: A narrative phrase like 'genuine official report' would have 'genuine' and 'official' removed, degrading search results for a true-crime or other non-grocery episode; the list is not derived from per-episode data.

## build/tools/lib/transcript_cue.mjs -- 2026-08-05T21:38:36.009Z

- **[high, line 44] CORRECTNESS**: Segment word extraction uses `w.word` but AssemblyAI word objects use the `text` field, causing every word to be skipped and the transcript to be reported as having zero words.
  - Why: For any AssemblyAI-shaped transcript (the format this library is designed for), `seg.words` contains objects like `{ text, start, end }`. Accessing `w.word` yields `undefined`, so the `if (text)` guard filters out all words, `words` becomes empty, and `loadWords` throws 'transcript ... produced zero words', breaking every caller (author_grocery_media_plan.mjs, snap_timestamps.mjs, etc.) on the very first cue resolution.
- **[medium, line 81] CORRECTNESS**: Number-word equivalence is incomplete: only single words `one`..`twenty` and `thirty` are mapped, and multi-word numbers like 'twenty five' are tokenized into two tokens so they never match a digit string like '25'.
  - Why: Cues and transcripts are tokenized on whitespace. A cue 'Item 25' becomes `['25']`, while a transcript saying 'Item twenty five' becomes `['twenty','five']` which normalizes to `['20','5']`. Since `eq` only compares token-to-token, `'25'` never matches `'20'` or `'5'`, and the cue fails to resolve. Given the incident mentions up to a 194-beat storyboard, such ranked-list cues are common and this will cause hard failures.

## build/tools/preflight_documentary.mjs -- 2026-08-05T21:38:36.503Z

- **[high, line 15] PORTABILITY**: Hardcoded niche word 'Documentary' in error and fail messages (lines 15 and 24).
  - Why: A true-crime or finance episode would see 'Documentary provider preflight failed' and 'documentary configuration failure(s)' - the tool must be generic across niches.
- **[high, line 22] CORRECTNESS**: production_mode.json is only checked for existence, not required fields mode and episode.
  - Why: A file like {"mode":"preview"} passes preflight, allowing production without an episode identifier, violating fail-closed.
- **[medium, line 11] CORRECTNESS**: validateArchitecture(ROOT) runs before the diagnostic branch, so --diagnostic can still throw and never print its message.
  - Why: If validateArchitecture fails, the diagnostic mode exits before the intentional 'diagnostic only' message, defeating its purpose of a non-authoritative check.

## build/tools/llm_triage_candidates.mjs -- 2026-08-05T21:38:42.466Z

_DeepSeek response was not valid JSON for build/tools/llm_triage_candidates.mjs_


## build/tools/llm_review_audio.mjs -- 2026-08-05T21:38:46.909Z

- **[high, line 66] CORRECTNESS**: Hardcoded MIME type 'audio/mpeg' for all audio files regardless of actual format.
  - Why: The tool reads any audio file from the manifest/plan and sends it with mimeType 'audio/mpeg'. If the episode uses WAV, OGG, or another format, the LLM API will fail to process it or misinterpret the audio, causing a runtime error or incorrect review. This is a concrete failure for any non-MP3 audio file.
- **[medium, line 137] PORTABILITY**: Filter hardcodes the music generation mode to 'suno-generated', silently skipping cues with other modes.
  - Why: The music review pipeline only processes plan cues where row.mode === 'suno-generated'. If the channel switches to a different music generation service (e.g., 'udio-generated'), those cues are silently excluded from review, and the tool produces an incomplete review without any warning or error, compromising the pipeline's generality.

## build/tools/llm_draft_storyboard.mjs -- 2026-08-05T21:38:48.256Z

- **[high, line 102] correctness**: The synthesis prompt interpolates census.durationSec without validating it exists, so a missing field becomes 'undefined' in the LLM prompt.
  - Why: If the media census is malformed or lacks durationSec, the tool still runs and sends 'duration undefined s' to the LLM, which may then produce a review based on a nonsensical duration, silently corrupting the review draft.
- **[medium, line 67] portability**: The prompt hardcodes the format label 'documentary' (also 'documentary Lower-third/rank-card style' on line 87), assuming every episode is a documentary.
  - Why: For a true-crime or finance channel, 'documentary' is inaccurate and the style description is domain-specific, so this shared tool would need hand-editing to ship a different niche.
- **[low, line 120] necessity/bloat**: The loop awaits each chunk's LLM call sequentially though the chunk calls are independent.
  - Why: This serializes independent I/O, slowing the tool; the chunk calls could run concurrently with Promise.all to reduce wall-clock time.

## build/tools/prepare_grocery_episode.mjs -- 2026-08-05T21:38:50.707Z

- **[high, line 75] correctness**: Audio destination is hardcoded to 'assets/TH_Converted.mp3', causing cross-episode overwrites.
  - Why: If EP001 is prepared, then EP002 is prepared with --replace, the audio file is overwritten with EP002's audio, invalidating EP001's intake record checksum. Even without --replace, a second episode fails because the destination exists, forcing --replace and risking data loss.
- **[high, line 96] portability**: Channel name is hardcoded to 'Grocery Verdict' in the intake record and success message (line 121).
  - Why: To ship an episode for a different channel, this string must be edited manually, violating the requirement that only per-episode data differ. The tool should derive the channel from channel_profile.json or accept it as a parameter.
- **[medium, line 15] portability**: Gate integrity call and tool name hardcode 'prepare_grocery_episode.mjs', tying the tool to a specific niche.
  - Why: If the pipeline is reused for another niche (e.g., true-crime), this tool would need to be renamed and the gate call updated, and a new tool would have to be created for each niche. The file name and gate check should be generic or derived from configuration.

## build/tools/prepare_concat.mjs -- 2026-08-05T21:38:51.934Z

- **[high, line 28] correctness**: The tool hardcodes the provenance and fingerprint paths to a per-chapter subdirectory, but also allows render files to be top-level '<id>_rendered.mp4'. For chapters using the top-level layout, the subdirectory may not exist, causing 'render provenance missing' or a fingerprint failure.
  - Why: When a chapter's render is discovered via the second candidate (top-level file), the code still looks for 'chaptersRoot/<id>/render_provenance.json' and calls chapterFingerprint on that subdirectory. If the episode's render tool outputs only the top-level file, the directory doesn't exist, so the tool throws and the build fails immediately.

## build/tools/refresh_provider_docs.mjs -- 2026-08-05T21:38:56.425Z

- **[medium, line 30] dead code / incorrect main-module detection**: The main-module check has a broken first condition: `file://${process.argv[1]}` is not a valid file URL and never equals `import.meta.url`, so it is always false. The `endsWith` check is the only working guard, meaning if the script is renamed, the tool will not run even when invoked directly.
  - Why: If an operator renames `refresh_provider_docs.mjs` (e.g., to `refresh_docs.mjs`) for any reason, the `endsWith` check fails and the first condition is false, so the tool exits without refreshing docs, silently leaving reviewedAt stale.

## build/tools/llm_review_media.mjs -- 2026-08-05T21:38:56.455Z

- **[high, line 240] portability**: Prompt text hardcodes niche content: 'general adult grocery-shopping audience' and 'consumer-investigation documentary' make the tool specific to that niche.
  - Why: For a true-crime or finance episode, these strings are incorrect and would instruct the LLM with misleading scoring criteria, requiring manual code edits to ship a different video.
- **[high, line 310] correctness**: No validation that parsed JSON contains a valid scorecard object before use.
  - Why: If the model returns valid JSON but omits the scorecard or gives non-numeric fields, scoreCandidate(parsed.scorecard) throws an uncaught exception, aborting the entire --all run and losing all previously processed items.
- **[medium, line 370] performance**: Serial loop over candidate reviews within an item; each await blocks on the LLM call.
  - Why: When an item has multiple shortlisted candidates, each review is an independent LLM call, but they are awaited sequentially, adding latency. The tool already imports runWithConcurrency and could parallelize these calls without extra dependencies.

## build/tools/media_library_census.mjs -- 2026-08-05T21:38:56.564Z

- **[high, line 68] path traversal**: The walk function follows symlinked directories without verifying that the target remains inside the project root, allowing external directories to be inventoried.
  - Why: If any configured library root contains a symlink to a directory outside ROOT (e.g., /etc), the tool will traverse it and include its files in the inventory, leaking file names, sizes, and hashes.
- **[high, line 33] portability**: The compatible() function hardcodes a mapping of media types (map, document, sfx, ambience, foley) to concrete media kinds, which is specific to this pipeline's niche.
  - Why: A plan item with mediaType 'b-roll' or 'interview' would never match any actual kind (video/image/audio/document), so candidateIds will be empty, breaking inventory for other channels and causing downstream failures.
- **[low, line 39] correctness**: The inside() function flags a root symlink pointing to the project root itself as an escape, throwing even though that is not outside the project.
  - Why: A legitimate library root that is a symlink to ROOT would be rejected with the misleading error 'library root escapes project via symlink', causing the tool to fail unnecessarily.

## build/tools/preflight.mjs -- 2026-08-05T21:39:01.983Z

- **[high, line 168] PORTABILITY**: Hardcoded channel identifier 'TQP' in suite parity check name and comment ties the tool to a specific project.
  - Why: The check name 'suite parity with canonical (TQP)' and the comment 'parent TQP checkout' contain a literal channel label. Any other channel using this shared tool must hand-edit these strings, violating the portability requirement.
- **[medium, line 19] PORTABILITY**: Windows npx fallback uses a hardcoded path to npx-cli.js that may not exist on all Windows Node.js installations.
  - Why: The path 'node_modules/npm/bin/npx-cli.js' is constructed relative to process.execPath. On nvm-windows or portable Node.js installs, npm may be located elsewhere, causing spawnSync to fail and the doctor check to falsely fail even though npx is available.
- **[medium, line 115] CORRECTNESS**: Provider API key check requires length >= 10, rejecting valid shorter keys.
  - Why: A provider may legitimately issue a key shorter than 10 characters (e.g., a 6-character test key). The check `v.trim().length >= 10` would fail that key, causing preflight to report a missing credential even though the key is valid. It should check for non-empty only.
- **[high, line 157] CORRECTNESS**: Font availability regex only matches single-quoted URLs with a leading 'assets/fonts/' or 'fonts/' prefix.
  - Why: The regex `/src:url\('((?:assets\/)?fonts\/[^']+)'\)/g` does not match double-quoted URLs, paths without a leading 'assets/', or relative paths like '../fonts/'. If gen.mjs uses a different format, missing font files will not be detected, silently bypassing the no-fallback hard gate.

## build/tools/prepare_gpt_image_prompt.mjs -- 2026-08-05T21:39:02.225Z

- **[high, line 30] portability**: Hardcoded photorealistic documentary style in realism/negatives arrays ignores channel profile's visual style.
  - Why: For a finance channel whose profile specifies a clean 3D illustration style, the prompt will still demand 'photoreal documentary reconstruction' and forbid 'illustration', producing an image at odds with the channel's brand. Editing the tool per channel is required.
- **[high, line 50] portability**: Hardcoded aspect ratio and resolution (16:9 1920x1080) in the prompt, ignoring profile.target.
  - Why: If the channel profile sets target to e.g. '9:16 1080x1920' for Shorts, the prompt still forces 16:9 1920x1080, so the generated image won't match the required format. The value should be derived from the profile, not hardcoded.
- **[medium, line 18] correctness**: Placeholder regex over the entire brief JSON rejects legitimate scene descriptions containing 'TBD', 'TODO', or 'PLACEHOLDER' as ordinary words.
  - Why: A scene description like 'The character reads a TODO list on the desk' triggers the check even though the brief is fully resolved, throwing an error and blocking a valid episode. This is an unhandled edge case in natural language text.

## build/tools/refresh_capabilities.mjs -- 2026-08-05T21:39:07.152Z

- **[low, line 31] portability**: Hardcoded PRICING map ties tool to specific model names (deepseek-v4-flash, gemini-3.6-flash, etc.). A routing config using an unlisted model produces pricing:null in the output doc, which could break downstream cost consumers.
  - Why: If llm_routing.json is edited to use a model not in PRICING (e.g., 'deepseek-v5'), the written provider_capabilities.json will have pricing:null. Any tool that expects a numeric price (e.g., a cost estimator) may treat null as 0 or throw, and this file must be hand-edited to add the new model's pricing.
- **[low, line 55] bloat**: Serial loop probes each model sequentially, though probes are independent I/O operations.
  - Why: With N models, the tool takes sum of all probe latencies. Using Promise.allSettled would run probes concurrently, cutting total runtime roughly to the slowest probe, with no behavioral change to the fail-closed logic.

## build/tools/production_mode.mjs -- 2026-08-05T21:39:13.288Z

- **[low, line 58] NECESSITY / BLOAT**: Unreachable warning condition in the --reapprove-gates path.
  - Why: The guard at line 47 exits unless agent is exactly 'user', so the subsequent `if (agent !== "user")` at line 58 is always false and the warning can never execute.

## build/tools/register_generated_image.mjs -- 2026-08-05T21:39:14.329Z

- **[medium, line 27] correctness**: Incomplete packet validation: only episode, beatId, and prompt are checked, but the manifest entry also reads quality, historicalConstraints, sourceNotes, and priorMissEvidence without validation.
  - Why: A packet missing one of these fields (e.g., quality) will copy the image, then write a manifest entry with undefined values. Downstream tools like media:generated-register may choke on undefined quality or similar, and the file is already orphaned.
- **[medium, line 35] portability**: Disclosure text and duration are hardcoded as 'Recreated with AI' and 'entire beat' instead of being read from the channel profile's disclosure configuration.
  - Why: A different channel or niche wanting a different disclosure label (e.g., 'AI-assisted reconstruction') or a different exposure time (e.g., 'first 3 seconds') would require editing this shared build tool, violating the rule that only per-episode data differs between runs.

## build/tools/media_census.mjs -- 2026-08-05T21:39:15.389Z

- **[high, line 20] correctness/security**: Preflight expiry check uses Date.parse(preflight.expiresAt) without verifying the value is a valid date; an invalid or missing expiresAt yields NaN, making the comparison false and the check pass.
  - Why: If build/media_preflight_pass.json has an unparseable expiresAt (e.g. a typo or empty string), the preflight is accepted as uncompromised even though it cannot be verified, violating the fail-closed rule and allowing an expired/stale preflight to gate downstream work.
- **[medium] portability**: Hardcoded 6.05-second limit for credited commentary excerpts is not derived from any config or channel profile.
  - Why: A different YouTube channel or episode with a different fair-use or licensing policy would need to hand-edit build/tools/media_census.mjs to change this limit, rather than updating per-episode data under build/config/.
- **[medium] necessity/bloat**: Serial awaits of sharp(file).metadata() inside the per-item loop process generated images one at a time even though the reads are independent.
  - Why: For a large plan with many generated images, this unnecessarily stalls the census on sequential I/O; the calls could be issued concurrently (e.g. via Promise.all) to reduce wall-clock time without changing correctness.
- **[low] correctness**: The attestation check computes sha(path.join(REVIEW,'selections.json')) without first verifying the file exists; if selections.json is missing, the tool crashes with an opaque fs error instead of a clear census failure.
  - Why: An incomplete review stage (attestation present but selections.json deleted) causes an unhandled ERR_ENOENT at sha() rather than the intended 'independent media review attestation is missing...' diagnostic.

## build/tools/research_grocery_evidence.mjs -- 2026-08-05T21:39:15.849Z

- **[high, line 27] Portability**: Default user agent string hardcodes 'GroceryVerdict/1.0 research-agent', tying the shared tool to a specific channel/brand.
  - Why: If another channel runs this tool without setting DOCUMENTARY_USER_AGENT, the code will use a hardcoded brand name, requiring a hand-edit to ship a different video.

## build/tools/resolve_review_gaps.mjs -- 2026-08-05T21:39:19.283Z

- **[high, line 66] CORRECTNESS**: The check `record.outcome !== "selected"` prevents processing of items that actually need resourcing; review-quality gaps likely have outcome 'needsResourcing', so the script will never auto-resolve them.
  - Why: For a gap where no candidate cleared the review floor, the record outcome is likely 'needsResourcing', not 'selected'; the condition skips those, leaving the gap unresolved and the script reporting 'nothing to do' or leaving them in stillUnresolved.
- **[high, line 89] CORRECTNESS**: The script claims all configured providers were attempted without verifying that the already-fetched candidates actually cover all enabled providers, producing a false attestation.
  - Why: An item may have been searched with only one provider before a gap was recorded; the script converts it to documented-miss and sets allConfiguredProvidersAttempted:true, which verify_media_review.mjs may accept even though the search was incomplete.
- **[low, line 31] NECESSITY / BLOAT**: The `--episode` argument is declared but never used.
  - Why: Dead parameter; no functionality depends on it.

## build/tools/register_generated_media.mjs -- 2026-08-05T21:39:23.867Z

- **[high, line 31] fail-closed**: Dimension floor check silently skipped when policy missing width/height fields
  - Why: If generated_image_profile.json lacks minimumLandscapeWidth/minimumPortraitWidth/minimumLandscapeHeight/minimumPortraitHeight, widthFloor and heightFloor become undefined, so the comparisons with metadata.width/height evaluate false and no error is raised, allowing images of any size to be registered.
- **[medium, line 31] data-loss**: entry.name overwritten with item.manifestName which may be undefined
  - Why: If a plan item provides only a file and no manifestName, the file-based match succeeds and then entry.name = item.manifestName sets it to undefined, corrupting the manifest entry and potentially breaking downstream tools expecting a string.
- **[low, line 31] fail-closed**: Prompt length check uses lenient default when policy.minimumPromptCharacters missing
  - Why: The expression Number(policy.minimumPromptCharacters||80) defaults to 80, so a policy omitting the field still allows prompts of 80 chars; also 0 is treated as missing, using 80 instead of 0.

## build/tools/opencode_sweep.mjs -- 2026-08-05T21:39:26.672Z

- **[low, line 88] correctness: line number handling**: parseFindings misclassifies null/missing line numbers as 0 because Number(null) is 0 and Number.isFinite(Number(null)) is true.
  - Why: When the AI returns a finding without a line number (common for whole-file issues), the code sets line: null to line: 0, which could mislead humans and tools that interpret line 0 as a specific location, causing false attribution.
- **[medium, line 140] correctness: prompt injection through code block delimiters**: reviewFile wraps the file content in a markdown code block using triple backticks, so if the file itself contains a triple backtick sequence (e.g., inside a template literal), it prematurely closes the code block and corrupts the prompt sent to the AI.
  - Why: A subject file containing ``` (three backticks) anywhere in its text will break the fenced code block in the prompt. The AI may then misinterpret the remainder, produce malformed JSON, or fail to review the code correctly, causing false or missing findings.

## build/tools/register_credited_excerpt.mjs -- 2026-08-05T21:39:30.965Z

- **[high, line 56] race condition**: Manifest update is a non-atomic read-modify-write, so concurrent runs can lose entries.
  - Why: Two simultaneous invocations read the same existing manifest, each add their own entry, then each writes a temp and renames; the last rename overwrites the other, dropping one excerpt from the manifest.
- **[medium, line 42] portability**: Output resolution and frame rate are hardcoded (1920x1080, fps=30), and verification is hardcoded to the same in line 52.
  - Why: For a different channel or use case that requires a different output format, the script must be hand-edited instead of reading the value from per-channel data (e.g., channel_profile).
- **[low, line 30] portability**: Episode ID is enforced to match exactly /^EP\d{3}$/, which is a hardcoded format not derived from data.
  - Why: If any episode uses a different ID scheme (e.g., EP0001 or a season-prefixed ID), the script rejects it, forcing a code change for that episode.
- **[low, line 58] race condition**: The manifest temp file name is based only on process.pid; a stale file from a previous run with the same pid will cause a spurious failure.
  - Why: If a previous crash left `manifest.<pid>.tmp` and the same pid is reused, `fs.writeFileSync` with flag 'wx' throws, breaking the registration with no cleanup.

## build/tools/refresh_episode_cursor.mjs -- 2026-08-05T21:39:39.338Z

- **[high, line 210] portability**: Hardcoded 'npm.cmd' in exactCommand and nextAction makes the cursor command Windows-only.
  - Why: On Unix-like systems (macOS/Linux), running this tool yields an exactCommand and nextAction instructing agents to execute 'npm.cmd run history:strips', which fails because the executable is 'npm'. This breaks the pipeline on non-Windows environments.
- **[medium, line 161] portability**: Hardcoded default of 15% edit-handle reserve and comparison target of 4 per allocation encode one channel's choice.
  - Why: These constants are baked into shared tool code. A different channel or episode may require a different reserve percentage or comparison count, but changing them would require editing this .mjs file, violating the principle that only per-episode data should differ.

## build/tools/slice_episode.mjs -- 2026-08-05T21:39:45.746Z

- **[high, line 10] portability**: CHAPTERS is statically imported from ../data.mjs without verifying it belongs to the EPISODE_ID being processed, so running for a different episode can use the wrong chapter definitions.
  - Why: If build/data.mjs contains chapters for EP001 and the tool is invoked with EP002 (or EPISODE_ID from env), it will slice EP002 using EP001's chapter timings, producing wrong output. The script only extracts EPISODE_ID from the header of that file, but does not validate the exported CHAPTERS match.
- **[medium, line 91] correctness**: The output size threshold of 100,000 bytes is applied unconditionally, rejecting valid short slices especially in vo-only mode.
  - Why: A vo-only slice of a 2-second chapter at 128kbps is ~32KB, which is below 100,000 bytes, so the script will falsely report an empty output and abort, blocking an otherwise valid run.

## build/tools/slice_source.mjs -- 2026-08-05T21:39:54.219Z

- **[high, line 64] correctness**: The `-to` option is placed before `-i` in the ffmpeg command, which is non-standard and can cause ffmpeg to ignore the stop time, producing a clip from `-ss` to the end of the source.
  - Why: On ffmpeg versions that interpret `-to` as an input option or ignore it when before `-i`, the output duration does not match the requested interval, so `verify()` fails and the re-encode attempt also fails, causing the tool to exit non-zero without producing the intended clip.
- **[low, line 96] correctness**: The manifest file is read with JSON.parse without error handling; if the file is corrupt or empty (e.g., from a previous interrupted write), the script throws an uncaught exception instead of a clean diagnostic.
  - Why: If `build/slice_manifest.json` exists but is malformed JSON, `JSON.parse` throws and the process crashes with a stack trace, breaking the pipeline rather than failing closed with a clear message.

## build/tools/test_execution_blueprint.mjs -- 2026-08-05T21:39:54.661Z

- **[high, line 120] portability**: The episode-neutrality sweep only matches the literal 'EP001'; any hardcoded EP002/EP003/etc. passes the test.
  - Why: When a future episode hardcodes its own id (e.g. 'EP002') in build/tools logic, this test will not flag it, defeating the gate's purpose.
- **[medium, line 18] correctness**: stage.requires is only checked to be an array, not that each entry refers to a valid stage id.
  - Why: A stage with requires: ["S99"] where S99 doesn't exist would pass the test, allowing a broken execution map through.

## build/tools/sync_suite.mjs -- 2026-08-05T21:39:56.472Z

- **[high, line 16] PORTABILITY**: CANONICAL is a hardcoded absolute Windows path (C:\Users\munya\Desktop\TQP hyper).
  - Why: On any machine other than this specific user's Windows desktop, path.join(CANONICAL, ...) resolves to a non-existent directory, so the sync and any preflight check that reads this constant will fail or misbehave.
- **[medium, line 86] NECESSITY / BLOAT**: The entire sync loop is unreachable because SIBLINGS is empty; the early exit on line 83 makes lines 86 onward dead code.
  - Why: Since SIBLINGS is hardcoded to [], the for loop over SIBLINGS never executes, so the file-copy and package.json update logic is never run. This dead code adds maintenance burden and confusion without providing any behavior.

## build/tools/stage_status.mjs -- 2026-08-05T21:39:58.258Z

- **[medium, line 20] correctness**: The `drifted` logic treats a missing pin (pinnedHash null) as drift when AGENTS.md exists, falsely reporting that gated commands will refuse. It should treat null pin as 'not pinned' rather than 'drifted'.
  - Why: If build/gate_manifest.json exists but has no 'AGENTS.md' entry, liveHash is a hash, pinnedHash is null, so drifted=true. The tool prints 'DRIFTED -- gated commands will refuse', but gate_integrity would not refuse because AGENTS.md is not in the manifest. This misleads the user into unnecessary reapproval.

## build/tools/stage_runner.mjs -- 2026-08-05T21:39:58.408Z

- **[medium, line 90] portability**: Hardcoded stage name 'accepted-final-reset' in the close handler conditionally suppresses journal completion for any successful child exit if the journal's last completed stage is that name.
  - Why: If a different episode's pipeline does not define a stage with this exact name, the condition is never true, so the special case never triggers. Conversely, if a stage with this name exists but is not actually the final reset, a successful exit would bypass tracker.complete(), leaving the journal entry unmarked and confusing the next run.
- **[medium, line 16] correctness**: The tokenize() function mishandles escaped double quotes in package.json script strings, toggling quoted state on every bare double quote and throwing 'unterminated quote' for valid commands like `echo "hello"` when the script JSON contains backslash-escaped quotes.
  - Why: Any npm script containing a double quote inside a quoted argument (e.g. `node build/tools/stage_runner.mjs -- echo "a\"b"`) will cause approvedInvocation() to fail with an unterminated quote error, aborting the stage before it runs, even though the script is syntactically valid.

## build/tools/test_provider_contracts.mjs -- 2026-08-05T21:40:00.857Z

- **[medium, line 24] portability**: Hardcoded exception for pixabay provider in host check ties the shared tool to a specific provider.
  - Why: If the pipeline is used for a different project or the provider registry changes, this condition would need to be edited manually to remove or modify the pixabay exception, violating the rule that shared tool code must not contain per-provider hardcoding.
- **[medium, line 29] correctness**: JSON.stringify comparison of normalizedEnvelope is order-sensitive and type-sensitive, potentially causing false failures.
  - Why: If contracts.normalizedEnvelope is an object with the same keys (e.g., {candidates:..., totalAvailable:..., next:..., responseShape:...}) instead of an array, the string comparison will always differ from the expected array literal, causing the test to fail even though the contract is semantically correct. Also, if the order of array elements changes, it fails even if all required elements are present.
- **[low, line 22] correctness**: Host consistency check is skipped for endpoints that are not https.
  - Why: If any provider's contract.endpoint uses http:// (which might occur for internal/testing endpoints), the hostname and registry host mismatch will not be detected, allowing a configuration error to pass unnoticed. The check should apply regardless of the protocol.
- **[low, line 16] correctness**: No check that contracts exist only for providers in the registry; orphan contracts are silently ignored.
  - Why: A stale or erroneous provider_contracts.json could define a contract for a provider that has been removed from provider_registry.json. Since the loop iterates only over registry.providers, this orphan contract would never be validated or flagged, leaving inconsistent configuration undetected.

## build/tools/study_competitor.mjs -- 2026-08-05T21:40:07.196Z

- **[high, line 77] correctness**: Section boundaries for body and final_60s are miscomputed for videos shorter than 180s, producing empty sections and incorrect shot metrics.
  - Why: For a 120s video, body is defined as [120, max(120,60)] = [120,120] (empty) and final_60s as [max(120,60)=120, 120] (also empty). For a 150s video, final_60s becomes [120,150], only covering 30s instead of the last 60s. This causes cut-rate and shot-length stats to be null/absent for short videos, corrupting per-section DNA aggregates.
- **[high, line 137] portability / data loss**: The output file briefs/edit_dna_v2.json is overwritten on every run regardless of slug, so studying a second channel destroys the previous channel's DNA.
  - Why: Running the tool on Channel A writes briefs/edit_dna_v2.json; running it on Channel B writes to the same path. The Channel A DNA is permanently lost, so the pipeline cannot maintain per-channel edit DNA profiles without manual renaming.
- **[medium, line 45] portability**: Subtitle download languages are hardcoded to 'en.*,de.*', tying the tool to English/German channels.
  - Why: A channel in French or Japanese will never have its subtitles fetched even if they exist, and the user must edit the code to change the language list. This violates the requirement that only per-episode data should differ.
- **[low, line 48] security**: meta.id is interpolated into the filesystem path without sanitization, allowing path traversal if a YouTube video ID contained ../ or similar.
  - Why: Though YouTube IDs are currently alphanumeric, a crafted or history-changing ID could cause writes outside the intended briefs directory, potentially overwriting arbitrary files (e.g., if meta.id = '../../../etc/foo').

## build/tools/snapshot_regression.mjs -- 2026-08-05T21:40:10.990Z

- **[high, line 27] baseline collision**: Baseline directory is episode-independent, so running for a different episode overwrites the same baseline files (e.g., 'chapter1.png') and can incorrectly compare against another episode's snapshots.
  - Why: For EP001, a baseline for chapter 'intro_body' is saved to build/analytics/snapshot_baseline/intro_body.png. For EP002, the same path is used, so the new episode's render is compared against EP001's baseline, causing false drift or false clean results. Baseline must include the episode id (e.g., in a subdirectory) to keep episodes isolated.
- **[high, line 39] command injection**: On Windows, chapter names are passed to a shell via a manually built command string that only quotes whitespace, not shell metacharacters, allowing arbitrary command execution.
  - Why: If a chapter directory name contains characters like '&', ';', '|', '$', or backticks, they are interpreted by the shell because `shell:true` is used and only whitespace is quoted. A malicious or accidental name such as 'foo&calc.exe' would execute additional commands. This is a privilege escalation risk when the tool runs on untrusted directory listings.
- **[medium, line 115] fail-closed incomplete**: The tool only fails when zero beats are captured; if some beats error and others are clean, it exits successfully, masking incomplete validation.
  - Why: If one chapter fails to produce a snapshot (e.g., missing index.html or capture error), the loop pushes an error status and continues. The final check only fails if `checkedCount === 0`. With one error and two clean targets, the tool prints 'SNAPSHOT REGRESSION: 2 beat(s) checked, no unexpected drift.' and exits 0, whereas a fail-closed policy should fail whenever any target cannot be evaluated, because the regression claim is unverified for that beat.

## build/tools/verify_handoff_authorization.mjs -- 2026-08-05T21:40:13.876Z

- **[medium, line 7] correctness**: The script uppercases the command-line episode but compares it strictly to grant.episode without normalizing that value, so a lowercase grant will cause a false block.
  - Why: If requireHandoffOrDeclare returns an episode string in lowercase (e.g., 'ep001') and the argument is 'EP001', the strict inequality fails even though they are the same episode, blocking a valid handoff that should pass.

## build/tools/storyboard.mjs -- 2026-08-05T21:40:14.482Z

- **[medium] correctness**: literalness_limit is only checked for substance, not for valid values.
  - Why: The beat schema defines literalness_limit as one of exact_only|adjacent_allowed|metaphor_allowed, but the validator only requires a substantive string. An author can write "some words" and pass, yet downstream code expects a specific enum, causing logic errors or silent misinterpretation.
- **[medium] correctness**: nicheConfirmation.method is not validated against allowed set unless confidence is low.
  - Why: The schema requires method to be clear_from_script|explicit_user_input|competitor_edit_dna, but the code only enforces this when confidence is low. With high/medium confidence, an arbitrary method string (e.g. "guessed") passes, weakening the pass-0 gate that the method is meant to enforce.
- **[low] necessity**: Duplicate constant FRESH_FETCH_SOURCES re-declares the same set as FETCHED_TIER_SOURCES.
  - Why: FRESH_FETCH_SOURCES is defined later in the file with exactly the same members as FETCHED_TIER_SOURCES. Reusing the existing constant would avoid the duplication and prevent divergence if the tier list changes in the future.

## build/tools/sync_library_miss_binding.mjs -- 2026-08-05T21:40:20.281Z

- **[medium, line 57] CORRECTNESS**: inventory.batchHash and inventory.producerRunId are written to the doc without validating their presence in the inventory.
  - Why: If the inventory file lacks these fields (e.g., a schema change or an older version), the values become undefined and JSON.stringify omits them, leaving the synced doc without fields that downstream consumers may require, causing a runtime failure later (e.g., in media_census).
- **[low, line 55] NECESSITY / BLOAT**: The special case `(doc.candidateCount === 0 && freshCandidateIds.length === 0)` is redundant and unreachable as a separate condition.
  - Why: When both are zero, the first condition already holds ([] === []), so this extra OR condition never adds a true branch. It can be removed without changing behavior, trimming unnecessary code.

## build/tools/test_grocery_sourcing.mjs -- 2026-08-05T21:40:20.957Z

- **[medium, line 7] portability**: The test hard-codes grocery-specific content (baking soda, bread, croissant) in shared tool code, tying the pipeline to one niche.
  - Why: build/tools/test_grocery_sourcing.mjs is shared tooling, but its fixture and assertions are specific to a bread/grocery episode. To ship a true-crime or finance episode, either this test must be hand-edited or it misleadingly couples the tool to grocery content, violating the rule that only per-episode data should differ.

## build/tools/reset_episode.mjs -- 2026-08-05T21:40:22.107Z

- **[high, line 56] portability**: Hardcoded 'nanobanana_prompts_' file name pattern ties this shared reset tool to a specific channel/brand.
  - Why: Running this tool for a different channel (e.g., a true-crime or finance episode) would never match that file name pattern, so if the pipeline uses a differently-named prompts file it won't be removed, leaving episode-specific state behind — and the literal name must be hand-edited to ship another show.
- **[medium, line 12] necessity**: KEEP_INPUTS and PURGE_FINAL are hardcoded to false, making all branches depending on them unreachable dead code.
  - Why: The script purports to support redo and purge-final modes but the constants are constant, so the conditional checks (e.g., `if(KEEP_INPUTS...)` and `if(PURGE_FINAL...)`) never execute; this dead code adds maintenance cost and confusion.

## build/tools/triage_findings.mjs -- 2026-08-05T21:40:36.280Z

- **[high, line 195] correctness**: Whole-file sha256 is used to mark a sweep block as fixed, so any edit to the file—even one unrelated to the reported finding—suppresses that finding from the output.
  - Why: If a file is edited for any reason after the sweep, the sha256 no longer matches the state record, and `currentBlocks` increments `fixedSinceReview` and skips the block. A finding that was never addressed is then silently omitted from the current-findings list, so a developer can miss a real bug.

## build/tools/validate_architecture.mjs -- 2026-08-05T21:40:37.139Z

- **[high, line 11] portability**: Required files list hardcodes grocery-specific tool names.
  - Why: The `required` array includes `build/tools/research_grocery_evidence.mjs` and `build/tools/test_grocery_sourcing.mjs`. For a true-crime, finance, or any non-grocery episode, these tools will not exist, and the validation will throw `missing ...`, forcing the maintainer to edit this shared tool to ship a different video.
- **[medium, line 27] portability**: Hardcoded image provider route names in the validation logic.
  - Why: The check `imageProfile.routes?.["codex-in-house"]` and `imageProfile.routes?.["ai33-api"]` assumes these exact provider keys exist. A channel using different image generation services (e.g., a custom or third-party provider) will have different route names, causing the validation to fail with 'Codex in-house GPT Image 2 route or imagegen skill is missing' even though the architecture is correct for that channel.

## build/tools/storyboard_advisor.mjs -- 2026-08-05T21:40:44.623Z

- **[high, line 131] portability**: Hardcoded niche-specific vocabulary and theme query templates (OBJECT_WORDS, THEME_LEXICON, THEME_VISUALS) are baked into shared tool code, making the advisor unable to serve other channels/niches without editing these arrays.
  - Why: For a finance or gaming episode, these lexicons would produce irrelevant content suggestions (e.g., 'family struggling through a difficult dinner') and miss the actual subject matter, so a developer must hand-edit these arrays for every new niche shipment, violating the portability requirement.
- **[medium, line 75] portability**: Hook window is hardcoded to 30 seconds instead of being read from the style profile or channel profile, so the pacing advice silently assumes a single channel's hook rule.
  - Why: If a different channel's profile defines a different hook duration (e.g., 15s or 60s), the advisor will misjudge which beats are in the hook zone and give incorrect pacing-fit suggestions; there is no way to override 30s without editing this .mjs.

## build/tools/validate_script_package.mjs -- 2026-08-05T21:40:52.968Z

- **[high, line 12] correctness**: The placeholder regex includes the pattern <[^>]+> which matches any HTML-like tag, not just placeholders.
  - Why: A script containing a legitimate HTML tag (e.g., <br>, <i>) or a URL wrapped in angle brackets will be flagged as containing an unresolved placeholder, causing the validation to fail and blocking the package.

## build/tools/tts_ai33.mjs -- 2026-08-05T21:40:54.113Z

- **[high, line 30] correctness**: ABBREV_SENTINEL is set to a space character, so after sentence splitting, replaceAll(ABBREV_SENTINEL, '.') replaces every space in each sentence with a period, corrupting the narration text.
  - Why: Any script containing spaces (e.g., 'Dr. Smith') will become 'Dr.Smith' and every space becomes a period, producing garbled and unnatural TTS input.
- **[medium, line 65] necessity**: Serial awaits in the loop over independent TTS requests unnecessarily slow down synthesis.
  - Why: Each narration chunk is an independent API call; running them sequentially adds latency that could be avoided with concurrency, but no correctness issue.

## build/tools/validate_music_plan.mjs -- 2026-08-05T21:40:55.561Z

- **[high, line 43] portability**: Mode-specific validation is hardcoded for only 'suno-generated', 'owned-library', and 'silence'. The policy can declare other allowed modes, but the tool will not apply any mode-specific field checks for them.
  - Why: If a channel's music_scoring_policy.json introduces a new mode (e.g., 'licensed-library') with required fields defined in the policy, validateMusicPlan will only check the generic fields and never enforce the mode-specific requirements. To support the new mode, build/tools/validate_music_plan.mjs must be hand-edited, violating the requirement that only per-episode data differs.
- **[medium, line 67] portability**: Mixing and tempo limits are hardcoded (integratedLufs -35..-18, narrationDuckingDb -18..-4, tempo 30..220, narrationDensity low/medium/high). These should be driven by build/config/music_scoring_policy.json to allow per-channel customization.
  - Why: A channel with different loudness or tempo standards (e.g., a finance channel using quieter mixes) cannot change these ranges without editing the shared tool code. The policy file already contains mixDefaults, so the valid ranges should similarly come from the policy rather than being hardcoded.
- **[low, line 69] portability**: Hardcoded 'documentary' in an error message and a silence-reason regex containing niche-specific words ('impact', 'absence') assume a documentary-style narration.
  - Why: For a non-documentary channel (e.g., a true-crime channel), the error message 'must leave documentary narration headroom' is misleading, and a silence cue with reason 'quiet' would be rejected even if it is appropriate, forcing unnecessary plan edits or tool modification.

## build/tools/run_episode.mjs -- 2026-08-05T21:41:01.040Z

- **[medium, line 53] portability**: Episode ID regex requires exactly three digits, so episodes with different digit counts are rejected.
  - Why: If a per-episode dataset ever uses an ID like EP1 or EP1234, the script exits with a usage error and the pipeline cannot run without editing the source.
- **[low, line 228] correctness**: Final media verification trusts the recorded sha256 when file size and mtime match exactly, which can mask a file modification that preserves those metadata values.
  - Why: A corrupted or tampered final MP4 that retains the same size and mtime as the verified version would pass the freshness check, risking delivery of bad output.

## build/tools/verify_final_media.mjs -- 2026-08-05T21:41:04.404Z

- **[medium, line 36] race condition**: The shared pass file build/final_media_pass.json is written without any locking; concurrent verification of two episodes (e.g., parallel pipeline runs) will overwrite each other's pass data, losing one episode's verification result.
  - Why: If two episodes finish verification at roughly the same time, each creates a unique temp file but then renames over the same pass file atomically; the last rename wins, silently discarding the other episode's pass record. Downstream tools reading this file would then see only one episode's verification result, potentially causing incorrect gating or reporting.

## build/tools/state.mjs -- 2026-08-05T21:41:05.173Z

- **[high, line 116] correctness**: Regex uses `\b` after the subject, breaking when the subject ends with a non-word character (e.g., punctuation).
  - Why: For a step named 'fix!', startRe won't match the START line, so starts is empty and the hard gate refuses a legitimate 'done' with 'no STEP/RENDER START logged'. The same pattern in upsertChecklist (line 133) fails to match the existing checklist line, causing duplicate entries.
- **[high, line 169] portability**: Hardcoded 'canonical TQP hyper' in SUITE_LESSONS.md header binds the pipeline to a specific channel/project.
  - Why: When shipping a different channel, this content is incorrect and must be hand-edited; it belongs in per-episode/config data, not in shared build/tools/state.mjs.

## build/tools/test_architecture_regressions.mjs -- 2026-08-05T21:41:14.578Z

- **[high, line 120] portability**: Hardcoded channel name 'Wassup Doc' in assertion, along with other channel names, makes the test fail for any other YouTube channel.
  - Why: If the pipeline is used for a different channel, the assertion checks that sync_suite.mjs contains 'Wassup Doc' and not 'Webber hyper' or 'Herzchild hyper', forcing a code edit to ship a different video.
- **[high, line 229] portability**: Console log contains 'TQP' channel acronym, coupling the script's output to a specific channel.
  - Why: The success message prints 'TQP ARCHITECTURE REGRESSION PASS' which is channel-specific and would be incorrect for any other channel, requiring code change.
- **[medium, line 123] portability**: Hardcoded script name 'test:grocery' in allowedDirect set, implying a niche-specific test that may not exist for other channels.
  - Why: The package.json scan only permits certain scripts to run directly, including 'test:grocery'. For a non-grocery channel, this script likely would not be present, causing the test to fail until the set is edited.

## build/tools/wm_login.mjs -- 2026-08-05T21:41:15.736Z

- **[medium, line 18] correctness**: Incorrect escaping of dollar signs in setEnv: replacing each '$' with '$$$$' doubles every '$' in the written value.
  - Why: If a token contains a '$', the escaped value will contain two '$' for each one, corrupting the token when written to .env. The correct replacement is '$$'.
- **[medium, line 82] portability**: Hardcoded user-specific message about a past password incident printed for every user.
  - Why: The tool is shared across episodes/users, but always warns 'your password was previously shared in an AI chat', which is false for other users and ties the tool to one person's history; it should not be in generic code.

## build/tools/verify_generated_media.mjs -- 2026-08-05T21:41:17.866Z

- **[high, line 20] portability**: Scorecard thresholds and weights are hardcoded in the reviewer instead of read from build/config/generated_image_profile.json.
  - Why: To ship a different channel with different quality standards, a developer must hand-edit this shared .mjs tool, violating the rule that only per-episode data config should vary.
- **[medium, line 22] correctness**: Manifest update is not concurrency-safe: two simultaneous review runs can silently lose one run's approvals.
  - Why: Each run reads the original manifest, modifies entries, and writes via temp+rename; the last writer overwrites the other's changes, so a reviewer's approved entries disappear even though its attestation claims success.
- **[low, line 20] necessity**: sharp.metadata() is awaited serially for every item in a for-of loop.
  - Why: With many generated images each sharp call is independent I/O; running them sequentially extends runtime unnecessarily. Promise.all would preserve behavior and reduce wall-clock time.

## build/tools/validate_credited_excerpts.mjs -- 2026-08-05T21:41:18.114Z

- **[high, line 41] correctness**: Policy numeric fields (maximumClipSeconds, maximumTotalSecondsPerSourcePerEpisode, maximumEpisodeRuntimeShare) are used without validating they exist; if missing, comparisons with NaN silently pass, so limits are not enforced.
  - Why: If build/config/credited_excerpt_policy.json omits maximumClipSeconds, sourceDuration>Number(policy.maximumClipSeconds) becomes sourceDuration>NaN which is false, so overly long clips pass. The same failure applies to maximumTotalSecondsPerSourcePerEpisode (line 54) and maximumEpisodeRuntimeShare (line 57).
- **[high, line 49] portability**: Hardcoded check that video width exactly 1920 and height exactly 1080; this forces all credited clips to be 1080p regardless of policy.
  - Why: If a future episode uses 4K or 720p clips, this check will always fail, and the only way to fix it is to edit this tool. The policy should specify allowed resolutions instead.
- **[medium, line 17] portability**: Hardcoded regex /^EP\d{3}$/ for episode identifiers; this restricts episodes to exactly three digits and prefix 'EP'.
  - Why: Episodes beyond EP999 or with a different naming scheme (e.g., EP1000 or EP-001) will be rejected, and the tool must be hand-edited to accommodate them.
- **[low, line 13] portability**: Hardcoded Windows-specific path to ffprobe-static (win32/x64/ffprobe.exe); on non-Windows platforms this won't exist and will silently fall back to system ffprobe.
  - Why: On Linux/macOS, the tool will not use the bundled ffprobe-static and may use a different ffprobe version, leading to inconsistent behavior between environments. The path should be platform-aware.

## build/tools/verify_sfx_review.mjs -- 2026-08-05T21:41:18.345Z

- **[medium, line 1] correctness**: Review file is not verified against the manifest being reviewed; an obsolete review can pass.
  - Why: If the manifest is regenerated (e.g., new audio file paths) but cue names remain the same, a previously approved review (with scores 8-10) would still pass because the tool only checks that each cue has a review entry, not that the review's producerRunId or manifest hash matches the current manifest. This can approve SFX that were never actually auditioned in their current form.

## build/tools/storyboard_cycle.mjs -- 2026-08-05T21:41:20.749Z

- **[low, line 76] redundant check**: The lock function checks that hash(read(FINAL).beats) equals hash(last.storyboard?.beats), and then later checks the full storyboard hash (which includes beats). The first check is redundant.
  - Why: The full storyboard hash comparison already covers beats, so the earlier beats-only check adds no additional protection. It duplicates the guarantee and is waste.
- **[medium, line 67] race condition / data loss**: In the lock function, if reading the lock file throws (e.g., a transient I/O error), stale is set to true and the lock file is removed, potentially deleting a valid lock.
  - Why: A momentary filesystem read error could cause the removal of a lock that is actually still in effect, allowing another process to proceed concurrently and break mutual exclusion, leading to conflicting writes or state corruption.

## build/tools/verify_transcript_sync.mjs -- 2026-08-05T21:41:21.712Z

- **[high, line 99] Fail-open on missing storyboard**: When build/storyboard/final.json does not exist, the gate prints a skip message and passes instead of failing.
  - Why: The tool is designed as a fail-closed truth gate, but a missing storyboard (a production error) causes the storyboard cross-check to be skipped, so a render could proceed without verifying storyboard timing sync.
- **[medium, line 91] Hook beats not checked despite claim**: The comment says beats are grouped by item/hook/safe prefix, but the grouping only handles item and safe prefixes, ignoring hook beats.
  - Why: If hook beats drift in timing, they won't be cross-checked against the transcript, potentially allowing a desync to go unnoticed and affecting scene placement.

## build/tools/validate_media_plan.mjs -- 2026-08-05T21:41:23.216Z

- **[high, line 144] portability**: Hardcoded factor 0.38 and thresholds for b-roll floor are calibrated to EP021 pantry items and will not generalize to other episodes.
  - Why: For a different episode with different segment timing, the estimate may be too low (gate passes but audit fails later) or too high (rejects valid plans), requiring per-episode hand-tuning.
- **[medium, line 89] portability**: Hardcoded HOOK_MIN_ALLOCATIONS=5 based on a specific episode's hook window (107.6-60.8) will not adapt to varying hook durations.
  - Why: A longer hook window may require more than 5 distinct allocations while a shorter one may need fewer; the fixed constant will either under-require or over-require for other episodes.
- **[high, line 113] correctness**: B-roll floor check is skipped entirely when build/data.mjs does not exist, violating the fail-closed policy.
  - Why: If data.mjs is missing, the plan passes validation even though the check cannot be evaluated, allowing under-provisioned b-roll that will fail later in audit_layout.mjs.

## build/tools/verify_narration_review.mjs -- 2026-08-05T21:41:32.035Z

- **[high, line 1] path traversal**: The manifest and review paths are resolved but not restricted to the project root; only the audio file is checked with inside().
  - Why: An attacker who can control --manifest could point it to an arbitrary file (e.g., /etc/foo.json). The script will read it, and if it passes validation, overwrite it with status approved, and also create an attestation file outside the project. This enables unintended file modification outside the pipeline workspace.

## build/tools/verify_library_review.mjs -- 2026-08-05T21:41:34.278Z

- **[low, line 50] repeated work**: The INVENTORY file is re-read and re-hashed for every item in the loop, and path.relative(ROOT, PLAN) is recomputed each time, despite being constant for the run.
  - Why: For a plan with many owned-library items, this causes avoidable redundant disk reads and SHA-256 computations, slowing the tool. The values should be hoisted before the loop.

## build/tools/youtube_meta.mjs -- 2026-08-05T21:41:55.257Z

- **[high, line 104] Correctness**: The transcript attestation requires engine === "assemblyai-v2" and non-empty segments[], making the whisper.cpp adapter (lines 110-111) unreachable and causing a hard fail when a whisper-format transcript is selected.
  - Why: If build/th_audio.wav.json (listed as a candidate at line 99) exists with the whisper.cpp format {transcription:[{offsets:{from,to},text}]}, it will fail the attestation check at line 104 because engine is not "assemblyai-v2", so the adapter intended to handle it never runs and the pipeline exits with HARD FAIL.
- **[low, line 124] Necessity / Bloat**: The else branch that logs "transcript ... has no segments[] — SRT skipped" is unreachable because the attestation at line 104 guarantees segments[] is non-empty.
  - Why: Since the attestation at line 104 throws if segments is missing or empty, segs.length is always > 0 at line 112, so the else at line 124 never executes; the check is dead code.

## build/tools/briefing.mjs -- 2026-08-06T20:43:09.823Z

- **[low, line 107] CORRECTNESS**: Default count of 24 named text effects is hardcoded when specs list is empty, misleading the agent.
  - Why: If the animate-text skill is installed but its assets/specs directory is empty or missing, specs.length is 0 and the log prints '24 named text effects' even though none are actually available. An agent relying on the briefing may believe 24 effects exist and not search for the actual (probably fewer) effects.

## build/tools/author_stock_shortlist.mjs -- 2026-08-06T20:43:16.459Z

- **[medium, line 198] CORRECTNESS**: The code pads the shortlist with already-claimed ids (via `pool = unclaimed.length ? unclaimed : deduped`) even when it records a convergence gap, contradicting the comment's stated intent to "not silently pad" and "record the beat in shortlist_gaps.json instead."
  - Why: When `unclaimed` is empty but `deduped` contains candidates already at the reuse cap, the shortlist for that beat includes over-cap candidates. These will later be rejected by verify_media_review.mjs, causing the beat to fall short of the review floor. The gap file is written, but this run still submits an invalid shortlist, and the next run's re-search is needed to correct it. The comment explicitly says to record the gap instead of padding, so the code does not follow its own design.

## build/tools/audit_text.mjs -- 2026-08-06T20:43:30.615Z

- **[medium, line 91] correctness**: Spellcheck passes when no chapter HTML files are found, violating fail-closed principle.
  - Why: If chaptersDir exists but contains no subdirectories with index.html, the chapters array is empty, the loop never runs, seen.size is 0, and the script prints 'SPELLCHECK PASS' and exits 0. This means a misconfigured or empty chapters directory would silently skip the check instead of failing.

## build/tools/audit_css_risk.mjs -- 2026-08-06T20:43:31.291Z

- **[high, line 49] correctness**: HTML comments are not stripped before scanning inline styles, so commented-out markup with style attributes triggers false positives.
  - Why: A chapter that contains a commented-out snippet such as <!-- <div style='position:absolute;bottom:0'> --> or <div style="white-space:nowrap;width:100px"> will be matched by the element scans and may be flagged for the anti-patterns, even though the content is not rendered. This can cause the gate to fail on clean output.
- **[medium, line 45] correctness**: The single-quoted style regex can match style='...' inside other double-quoted attributes, leading to false 'unanalyzable' reports.
  - Why: For an element like <div data-tooltip="style='color:red'" style="color:blue">, the regex /<\w+[^>]*\bstyle='([^']*)'/ will match the style='...' inside the data-tooltip attribute and emit a single-quoted style warning, even though the actual style attribute is double-quoted and perfectly analyzable. This causes a false FAIL and misleads the reviewer.

## build/tools/author_library_review.mjs -- 2026-08-06T20:43:31.566Z

- **[high, line 89] correctness**: When the inventory batch changes, stale existing entries (including hand-authored reviews for items with real candidates) are retained in the merged document, contradicting the stated intent to regenerate rather than carry forward superseded verdicts.
  - Why: If a previous run authored a review for item X under batch B1 (e.g., a manual review for 2 candidates), and the inventory now has batch B2 with 3 different candidates, this tool does not remove X's entry (since X is not auto-authored this run) and keeps it via `{ ...existingItems, ...items }`. The stale review is written to library_review.json, and verify_library_review.mjs will treat it as a valid verdict for the new batch, allowing the gate to pass without a fresh review.

## build/tools/audit_gate_security.mjs -- 2026-08-06T20:43:31.707Z

- **[high, line 117] correctness**: Untracked-target scanner captures the first build/-prefixed token regardless of whether it is a flag value, producing false positives for legitimate config-file arguments.
  - Why: A package script such as `node --config build/config/settings.json build/tools/run_episode.mjs` will be parsed: the first build/ token is `build/config/settings.json` (not the actual script), and because that file is not in the integrity tiers, a false UNTRACKED-PRODUCTION-TARGET finding is raised, failing the gate for a correct setup.
- **[medium, line 44] necessity**: Static GATE-PIN-DIRECT check duplicates the later live DIRECT-PIN-PROBE and can yield misleading failures when the source pattern is formatted differently despite correct enforcement.
  - Why: The regex expecting `requireStageContext(...)` in gate_integrity.mjs will fail if the call is written with different quoting or spacing, even when the code correctly requires a stage capability. The dynamic probe that follows is the real test; the static check adds noise and can flag a correct implementation, while a vulnerable implementation missed by the regex would be caught by the probe anyway.
- **[medium, line 70] necessity**: Static ARBITRARY-STAGE-CHILD check duplicates the live ARBITRARY-STAGE-PROBE and is equally brittle against reformatting.
  - Why: The check requires specific tokens `/npm_lifecycle_event/` and `/approvedInvocation/` in stage_runner.mjs; a correct allowlist implemented with different variable names or a different but safe structure would fail this static check, while the dynamic probe would correctly pass. The static check thus causes false positives that the dynamic probe already covers.
- **[low, line 133] correctness**: spawnSync probes have no timeout, so if a probed module unexpectedly blocks or prompts for input, the audit hangs indefinitely.
  - Why: The `pinProbe` and `arbitrary` probe spawn child Node processes without a `timeout` option. If gate_integrity.mjs or stage_runner.mjs is changed to read from stdin or otherwise block, the audit will never complete, leaving CI stuck rather than failing the check.

## build/tools/audit_layout.mjs -- 2026-08-06T20:43:36.178Z

- **[high, line 30] portability**: Hardcoded Windows-only paths for ffprobe and ffmpeg binaries
  - Why: FFPROBE_PATH and FFMPEG_PATH point to node_modules/.../win32/.../ffprobe.exe and ffmpeg.exe. On macOS/Linux these paths don't exist, so execFileSync fails for every media probe, making mediaDur/mediaDim return null and causing multiple gates (B-ROLL WINDOW, SLICE DRIFT, ILLUS RES) to false-fail or be unable to run.
- **[high, line 320] portability**: Default staleStrings list contains episode-specific food/honey phrases
  - Why: The literal array ['3,000 year-old honey','30 year storage','honey egypt','year-old honey found','honey found still edible','beans can'] bakes in content from a food/honey episode. Any other episode or channel that doesn't override staleStrings in audit_rules.json will be checked against these irrelevant phrases, causing false failures or missing real stale content.
- **[medium, line 60] portability**: Default faceRect hardcodes this channel's talking-head framing
  - Why: FACE = { x1:580, x2:1340, topHalf:540, maxW:540 } is the default for all channels. A different channel whose host is centered, off-center, or uses a different captions layout will have overlay cards that trigger FACE-ZONE failures even though they don't cover the host's face, unless the operator remembers to override faceRect in audit_rules.json. There's no automatic derivation from channel profile.
- **[medium, line 370] necessity**: GATE 2B (broll-tint opacity check) is now redundant with GATE 2D (contrast check)
  - Why: The comment on GATE 2D explicitly says it replaces the old broll-tint-opacity proxy, and GATE 2B still executes. GATE 2B only verifies a CSS gradient stop, not actual rendered contrast, while GATE 2D performs the real WCAG contrast check. Failing GATE 2B always means genuine contrast issues are already caught by GATE 2D, making GATE 2B's separate failure impossible without GATE 2D also failing. This is duplicated overhead.

## build/tools/credentials_status.mjs -- 2026-08-06T20:43:37.536Z

- **[high, line 16] correctness**: The check for WIKIMEDIA_ACCESS_TOKEN on line 16 is unreachable because that name is not included in the names array, so the status command never reports it as INVALID.
  - Why: When the Wikimedia access token is invalid, the loop skips it because it's not in the names list, so the user does not see its status in the output; only the error message is printed if the token is present and invalid, but the table misses the entry.
- **[medium, line 10] portability**: Hardcoded list of credential names duplicates the provider registry's keys, leading to maintenance drift and false missing alerts for providers not used in a given run.
  - Why: If a provider is removed from the registry, its keys still appear in this hardcoded list, so the status shows MISSING for them. If a new provider is added, this list must be manually updated to include its keys, otherwise its status is omitted. This ties the tool to a specific set of providers instead of deriving from the registry.

## build/tools/audit_sequence.mjs -- 2026-08-06T20:43:40.845Z

- **[medium, line 44] portability**: Default location keyword list is hardcoded English+German health/home vocabulary, silently encoding a recipe/health channel's domain for any channel that doesn't override it.
  - Why: For a true-crime or finance channel that omits timeline.locationKeywords in build/config/storyboard_intelligence.json, the default list lacks their keywords (e.g., 'courtroom', 'trading floor'), so same-location adjacency warnings go undetected, silently weakening the audit for non-health channels.

## build/tools/audit_readability.mjs -- 2026-08-06T20:43:43.639Z

- **[high, line 60] CORRECTNESS**: The regex that extracts the card type captures the class of the inner div, not the card's own type class, so cards are misclassified and omitted from the audit.
  - Why: For typical card HTML like <div class="card statc"><div class="statc-content">…</div></div>, the pattern /<div class="card(?: [\w-]+)?"[^>]*>\s*<div class="([a-z][\w-]*)/ captures 'statc-content' instead of 'statc'. Since 'statc-content' is not in DEFAULT_READABLE or the geometry JSON, the card is treated as non-readable, so its dwell time and overlap are never checked. This allows an unreadably short or overlapping card to pass the gate.
- **[high, line 24] PORTABILITY**: READ_CPS, READ_PAD, and READ_FLOOR are hardcoded in this tool and duplicated in build/gen.mjs's readHold().
  - Why: These values encode a reading-speed profile that is channel-specific. To ship a video for a different audience (e.g., a finance channel) where reading speed differs, an operator must hand-edit both this file and gen.mjs. The duplication is also a drift risk: if one file is updated and the other isn't, the audit will disagree with the producer and fail spuriously.
- **[high, line 33] PORTABILITY**: DEFAULT_READABLE is a hardcoded set of card types that is specific to this production's card system.
  - Why: If a future episode (or a different channel) introduces a new card type not listed here and not added to build/audit_geometry.json, that card is silently treated as non-readable and never checked for dwell time or simultaneous overlap. Adding a new type requires editing this tool, violating the rule that only per-episode data should change.
- **[high, line 47] PORTABILITY**: isChrome() uses hardcoded regex patterns for chrome element ids/types (rail, bug, grain, tint, cc-bar).
  - Why: These patterns match this production's naming conventions for decorative chrome. A different episode or channel might use different identifiers (e.g., 'watermark', 'lowerthird', 'logo') for chrome elements. Those elements would not be filtered, so they would be counted as readable cards, triggering false dwell-time and simultaneous-overlap failures, and causing the gate to reject valid content without any hand-editing of this tool.

## build/tools/audit_render_signature.mjs -- 2026-08-06T20:43:47.231Z

- **[high, line 113] PORTABILITY**: Accent-count regexes hard-code exact numeric parameters (x:-140, duration:0.22, opacity:1,x:-6,duration:0.001) duplicated from gen.mjs. Any future change to those transition parameters in gen.mjs will cause the audit to silently undercount firings and pass a budget violation.
  - Why: If gen.mjs changes the whip-pan or glitch tween values (e.g., x:-140 to x:-150, or duration:0.22 to 0.2), the regexes will no longer match. Since the audit is the independent reviewer, it will report 0 firings even though the episode still fires accents, letting a budget violation through undetected.
- **[medium, line 47] CORRECTNESS**: The `positive` validator uses Number(value) without a type check, so boolean true is accepted as 1. A profile file with a ceiling set to `true` would be silently interpreted as 1s.
  - Why: For example, `{"cutPacing": {"bodyMedianMaxSec": true}}` passes validation because Number(true) = 1, which is positive and finite. The ceiling becomes 1s, causing every body median to fail the audit. This is a silent, incorrect override instead of the intended hard fail on a malformed value.
- **[medium, line 63] CORRECTNESS**: The profile loader does not require `cutPacing` and `accentBudget` to be objects; if they are primitive numbers or booleans, the override is silently ignored and the built-in defaults are used, violating the stated fail-closed contract.
  - Why: If a profile file contains `"cutPacing": 42`, the code accesses `doc.cutPacing?.[key]` which yields `undefined` for all keys, so defaults are used. Later, `Object.keys(42)` returns `[]`, so no unknown-key error is thrown. The channel intended to override the ceilings but the override is silently discarded, allowing the default (possibly mismatched) ceilings to apply.

## build/tools/audit_crossref.mjs -- 2026-08-06T20:43:50.371Z

- **[medium, line 48] fail-closed violation**: Transcript text is extracted assuming JSON has a `segments` array property; if the transcript file is itself an array (a plausible format), `transcript.segments` is undefined, so `transcriptText` becomes empty and the tool silently falls back to script-only matching, potentially flagging stats that are actually spoken in the transcript as unverified.
  - Why: When a transcript JSON is an array of segment objects (e.g., [{text: "..."}, ...]), `transcript.segments` is undefined, so `(transcript.segments || []).map(...)` yields an empty string. The tool then only uses numbers from the script, so any stat value that appears only in the transcript (but not the script) will be reported as 'UNVERIFIED STAT' and the gate fails, even though the stat is legitimate. This contradicts the fail-closed policy: an unevaluable input should cause a hard failure, not silent skipping.

## build/tools/cutout.mjs -- 2026-08-06T20:43:51.429Z

- **[medium, line 155] portability**: Hardcoded chroma-spill threshold (0.15) and comment referencing Ep005 / light-cream canvas tie this shared tool to a specific episode; next episode with different background color may require hand-editing the threshold.
  - Why: For a true-crime or finance episode with a different canvas color, the 0.15 threshold could fail or pass incorrectly, and the code comment explicitly references a past episode's defect, indicating it was tuned for that episode rather than derived from per-episode data.

## build/tools/fetch_entity_inventory.mjs -- 2026-08-06T20:44:00.197Z

- **[high] portability**: Hardcoded YouTube 'review' query appended to entity subject at the literal-subject rung, tied to a specific channel's search style ('wonderbread review').
  - Why: For a non-grocery/non-product-review channel (e.g. true-crime or finance), appending 'review' to every entity subject is wrong and would need to be hand-edited per channel; this should be read from per-episode data or channel profile instead.

## build/tools/audit_visual.mjs -- 2026-08-06T20:44:03.446Z

- **[medium, line 81] CORRECTNESS**: Full-frame detection in parseFullFrameUnknowns only matches `inset:0` for position, missing elements styled with `top:0; left:0; right:0; bottom:0;`.
  - Why: If the video producer emits full-frame timed elements using the expanded top/left/right/bottom form (common in CSS) instead of the `inset` shorthand, the gate will not classify them as full-frame, so unknown types can ship without being audited, recreating the exact silent-skip hole this gate is meant to close.
- **[medium, line 172] CORRECTNESS**: Semantic evidence hashing assumes the pass/review files exist whenever audit_semantic_frames.mjs exits 0; a missing file throws an uncaught ENOENT and crashes the tool instead of failing closed.
  - Why: If the semantic script returns 0 but fails to write build/semantic_qa_pass.json or build/semantic_qa/<EP>/review_sheet.json (e.g., due to a race or internal bug), the visual auditor will crash with a stack trace, exiting non-zero via uncaught exception rather than producing the expected FAIL stamp and error message. This also bypasses the `anyFail` bookkeeping.
- **[low, line 116] NECESSITY / BLOAT**: The `warns` array is declared and included in results but never populated or printed; it is dead code.
  - Why: Every `warns` array stays empty across all code paths, so the `for (const w of r.warns)` loop in the output is unreachable. This adds a misleading output line (showing `!` entries) that can never fire, and the empty array is carried through `results` and written to the stamp, costing a little clarity and a little I/O for no benefit.

## build/tools/episode_metrics.mjs -- 2026-08-06T20:44:06.747Z

- **[high, line 126] PORTABILITY**: realBrandFootageShare() hardcodes grocery-specific production classes ('product-proof', 'source-document') and a fixed 40-60% target band, making the metric meaningless for non-grocery niches (e.g., true-crime) and requiring hand-editing to ship a different video.
  - Why: The function assumes every media_plan.json has productionClass values specific to grocery product proof; for a different niche those classes won't exist, so the metric will silently report 0% or null, and the hardcoded [40,60] band is a per-channel policy that would have to be manually changed per episode/niche.

## build/tools/deepseek_sweep.mjs -- 2026-08-06T20:44:11.643Z

- **[low, line 125] correctness**: parseFindings assumes the DeepSeek response JSON is an object; if the API ever returns the literal JSON null, parsed.findings throws a TypeError instead of being handled as an unparseable response.
  - Why: If DeepSeek returns 'null' (valid JSON) for any reason, JSON.parse yields null and the next line throws, wrapping the actual cause in a generic TypeError and preventing the intended 'parse error' path. The function should check that parsed is a non-null object before accessing .findings.

## build/tools/author_storyboard_draft.mjs -- 2026-08-06T20:44:13.302Z

- **[high, line 111] portability**: Hardcoded food-specific evidence cue regexes in DEFAULT_LITERAL_EVIDENCE tie the shared tool to the food/grocery niche.
  - Why: On a true-crime or finance channel that has not supplied its own motionGrammar.evidenceCues in its style profile, these defaults never match real evidence phrasing (e.g., 'case number is legible'), so contextual-evidence treatment is never applied and the tool silently falls back to thematic/food vocabulary—requiring hand-editing of a gated tool to ship a different niche.
- **[medium, line 152] correctness**: Motion-treatment run counter (_runState.count) is never reset on non-image beats because motionTreatmentFor is only called with isImage=true.
  - Why: The function's reset branch `if (!isImage) { _runState.count = 0; }` is unreachable. A video or designed-scene beat between image beats does not reset the counter, so a later image beat may be treated as part of the same consecutive run and receive an alternate motion treatment (e.g., detail-push/lateral-drift) that was meant to break monotony within a truly consecutive run, causing visually inconsistent motion on beats that are not actually consecutive images.

## build/tools/ec2_render.mjs -- 2026-08-06T20:44:14.592Z

- **[high, line 85] portability**: Episode ID parsed via hardcoded regex /[\\/](EP\d{3})[\\/]/i, forcing a specific episode naming convention.
  - Why: Any channel using a different episode ID format (e.g., S01E01, FIN-001) will fail to extract an episode ID and the render will be rejected or mislabeled, requiring code edits to support a different naming scheme.
- **[medium, line 82] portability**: FPS hardcoded to 25 in verifyCloudRender and in the userData render command, not derived from per-episode data.
  - Why: If a channel requires a different frame rate (e.g., 30fps), both the verification check and the worker's render command must be edited manually; the pipeline is not data-driven for this format choice.
- **[medium, line 158] correctness**: URL regex for CSS url() does not handle double-quoted URLs, causing `realpathSync` to fail on paths that include a double quote.
  - Why: A CSS rule like `url("assets/font.woff")` will match the capture group with a leading double quote, so `fs.realpathSync` looks for a filename starting with `"`, resulting in an ENOENT error and aborting the staging step.
- **[low, line 200] correctness**: Staging and tar creation run before the `try` block, so if `stageChapter` or `tar` throws, local temporary files/dirs are left behind.
  - Why: If an invalid chapter (e.g., missing slice file) throws during staging, the `.ec2stage-*` directory and `.ec2job-*.tar.gz` are never cleaned up, leaking disk space on repeated failures.

## build/tools/lib/batch_hash.mjs -- 2026-08-06T20:44:15.602Z

- **[medium, line 17] hash instability**: hashJson uses JSON.stringify without key-sorting, so the SHA-256 depends on object key insertion order.
  - Why: If any tool rewrites candidates.json or the items object with a different key order (e.g., alphabetical sorting, or object key reordering during serialization), the batchHash will change even though the semantic content is identical. Since this hash is used to refuse downstream stages, this can cause hard failures with 'Candidate batch changed' on unchanged data.
- **[low, line 49] dead code**: computeItemHash is exported but not imported by either of the two callers (fetch_history_media.mjs, resolve_review_gaps.mjs); it is explicitly described as a 'foundation' for future work.
  - Why: The comment says 'foundation for migrating individual check sites to per-item staleness' implying it is not yet used. Unused exported functions add maintenance cost and bloat to a repo already suspected of having many tools; either wire it up or remove it.

## build/tools/generate_image_pollinations.mjs -- 2026-08-06T20:44:16.620Z

- **[high, line 43] input validation**: Prompt packet is not checked for a non-empty prompt field before being encoded into the request URL, so a malformed packet missing 'prompt' will silently proceed with 'undefined' as the prompt.
  - Why: If a prompt packet lacks the 'prompt' field, the script still runs and passes the literal string 'undefined' to the Pollinations API, producing a garbage image that will fail downstream verification or corrupt the task cache with an invalid output.

## build/tools/lib/ai33_client.mjs -- 2026-08-06T20:44:16.787Z

- **[medium, line 60] correctness**: outputUrls only matches URLs ending with audio extensions; URLs without a file extension (e.g., a redirect or signed URL with a query string) will be silently missed.
  - Why: If the AI33 API returns an audio link without an extension (e.g., https://cdn.example.com/audio/12345?download=1), deepFind's regex will not match it, so the pipeline will skip that output, producing a video missing audio.

## build/tools/audit_prose.mjs -- 2026-08-06T20:44:23.475Z

- **[high, line 20] correctness**: Final.json and review.json are optional; if they are missing the cross-match check is silently skipped instead of failing closed.
  - Why: The audit only pushes an error when the file exists but fails to parse. If build/storyboard/final.json or review.json is absent, production-metadata cross-matching never runs and the audit can pass despite the condition it exists to detect. This violates the fail-closed rule for a reviewer gate.
- **[medium, line 58] portability**: Overly generic production-voice patterns such as \brejected\b and \bcandidate\b match ordinary viewer-facing words unrelated to production metadata.
  - Why: A true-crime episode showing the caption 'The defendant rejected the plea deal' would be flagged as PRODUCTION VOICE, as would a finance video mentioning 'candidate stocks'. These patterns require per-niche editing of shared tool code, which breaks the requirement that build/tools/*.mjs run unchanged across episodes and channels.

## build/tools/audit_content_dupe.mjs -- 2026-08-06T20:44:29.196Z

- **[high, line 58] fail-closed violation**: The audit silently ignores card-host divs that lack data-start or data-duration attributes, so such overlays are never checked for content duplication.
  - Why: If gen.mjs emits a card-host div without data-duration (or if a new card type omits it), the regex won't match it, the card is never added to the list, and the audit passes even when that overlay duplicates text with another on-screen overlay. This violates the fail-closed rule: the audit cannot evaluate those cards, so it should throw/fail, not skip them.
- **[medium, line 81] fail-closed violation**: The audit reports PASS for a chapter when it parses zero cards, without verifying that the expected HTML structure is present.
  - Why: If the chapter HTML is malformed or the producer changes the markup so that no card-host divs match, the audit finds 0 cards and reports '0 clashes' and exits 0. This means a regression in the output format would go unnoticed, and duplicates could ship. The audit should assert that it found at least the expected number of overlay cards (or at least that the expected structure exists) and fail otherwise.
- **[medium, line 19] portability**: The isChrome() function hardcodes a regex of overlay type names ('rail|bug|grain|tint|cc-bar|cc_') that are specific to this production pipeline.
  - Why: For a different episode, niche, or channel, the chrome elements (e.g., logos, lower thirds, captions) may have different class or id names. The hardcoded list would not exclude them, causing false positives (flagging legitimate overlays as duplicates) or false negatives if other chrome elements are not excluded. This ties shared tool code to one pipeline's internal naming and would have to be hand-edited to ship a different video.

## build/tools/generate_sfx_ai33.mjs -- 2026-08-06T20:44:37.681Z

- **[medium, line 10] PORTABILITY**: Hardcoded episode ID format validation /^EP\d{3}$/i ties the tool to a specific naming convention (e.g., EP001).
  - Why: If a channel uses a different episode ID format (e.g., 'EP1', 'episode-001', 'ID1234'), the tool will reject the plan, requiring a code edit to ship a new episode. The pattern is not derived from per-episode data or config.
- **[low, line 25] NECESSITY / BLOAT**: Serial await of independent API calls and downloads inside the loop over plan.cues.
  - Why: Each cue's post, poll, and download are independent I/O operations. Processing them sequentially adds wall-clock time proportional to the number of cues; with many cues this is noticeably slower than concurrent execution, which is both feasible and allowed by the rules.
- **[low, line 15] CORRECTNESS**: promptInfluence is only checked for finiteness, not clamped to a valid range (likely 0..1).
  - Why: A producer could supply a value like 2.5 (finite) which would be passed to the ElevenLabs API; the API may reject it or produce unexpected output, causing a hard failure or a silently wrong result. The code clamps duration but not promptInfluence, leaving an unhandled edge case.

## build/tools/lib/census_integrity.mjs -- 2026-08-06T20:44:38.534Z

- **[medium, line 7] duplication**: Local sha() re-implements sha256File exported by plan_binding.mjs and files.mjs
  - Why: The repo rules treat duplicated utilities as a bug: this copy can diverge from the canonical implementations, and any hashing change would need to be made in three places. Import sha256File from the existing libs instead.

## build/tools/gemini_key_status.mjs -- 2026-08-06T20:44:43.961Z

- **[medium, line 18] correctness**: The sort comparator for keyNames uses `Number(a.split("_").pop()) || 1`, which maps the base key (GEMINI_API_KEY) and any key with a numeric suffix that evaluates to falsy (e.g., GEMINI_API_KEY_0) to the same sort key (1). This makes the ordering of such keys non-deterministic, so the array index used to pair keys with their usage entries in the ledger can change between runs, causing the status r
  - Why: If a deployment has both GEMINI_API_KEY and GEMINI_API_KEY_0, the sort will not impose a stable order, and the keyIndex used to index into usage.combos may point to the wrong key's entries, so the printed limits and last-used times are incorrect, potentially hiding a key that is over its RPD ceiling.

## build/tools/audit_semantic_frames.mjs -- 2026-08-06T20:44:44.131Z

- **[high, line 37] Correctness**: If build/storyboard/final.json exists but has an empty beats array, the tool proceeds with zero beats, writes an empty review sheet, and --verify passes with zero reviews.
  - Why: A malformed or empty final.json (e.g., beats: []) would result in zero frames, zero verdicts, and a successful --verify pass, silently bypassing the coverage requirement.
- **[medium, line 96] Correctness**: The chapters array is not sorted by start time, so the find fallback logic can select the wrong chapter for a midpoint.
  - Why: If build/data.mjs lists chapters out of order, the find condition may match a later chapter that appears earlier in the array, or the fallback comparisons with chapters[0] and chapters[chapters.length-1] may pick incorrect boundaries, leading to extraction from the wrong render.mp4.
- **[medium, line 96] Correctness**: The extracted midpoint is not clamped to the selected chapter's [start, end) range, so ffmpeg may receive a seek time outside the chapter file's duration.
  - Why: If a beat's timing data is inconsistent with chapter boundaries (e.g., midpoint beyond last chapter end), mid - ch.start can exceed the chapter video length, causing ffmpeg to fail or extract an unintended frame.

## build/tools/generate_music_ai33.mjs -- 2026-08-06T20:44:44.135Z

- **[high, line 105] data-loss/portability**: Selected audio files and the music manifest are written to fixed global paths (assets/audio/music/<cue-id>.mp3 and assets/audio/music/music_manifest.json) with no episode qualifier; running for a new episode silently overwrites the previous episode's assets and manifest.
  - Why: If two episodes reuse cue ids (e.g. 'cue_001'), the second run overwrites the first episode's selected audio and removes its manifest, losing the record of what music was chosen. The pipeline is supposed to run unchanged for any episode, so all outputs must be per-episode.

## build/tools/analyze_reference_videos.mjs -- 2026-08-06T20:44:45.866Z

- **[low, line 56] portability**: Hardcoded analysis parameters (scene threshold 0.30, onset multiplier 0.18, sampling fractions) are silently baked into the tool instead of being derived from per-episode config or channel profile.
  - Why: If a different channel/episode requires a different scene-change threshold (e.g., fast-cut vs. slow-cut content), the tool would have to be hand-edited. The rule requires such choices to come from data (build/config/* or channel_profile.json), not code.

## build/tools/lib/face_check.mjs -- 2026-08-06T20:44:50.637Z

- **[high, line 59] correctness**: In anyPresenterStyleFace, a missing or non-numeric maxFaceAreaFraction in detector output is silently treated as 0, passing any threshold, violating fail-closed behavior.
  - Why: If detect_faces.py for any reason omits maxFaceAreaFraction (e.g., output format change, per-file processing error), the image is treated as not having a presenter-style face and passes, potentially allowing a policy-violating face through without evaluation.

## build/tools/lib/freshness.mjs -- 2026-08-06T20:44:54.661Z

- **[low, line 30] race condition**: stampFreshness does a non-atomic read-modify-write of the stamp file, so concurrent writers can clobber each other's extra fields.
  - Why: If two importers (e.g., preflight.mjs and refresh_provider_docs.mjs) run simultaneously and both call stampFreshness on the same file, they each read the original doc, merge their own extra data, write separate temp files, and the last rename wins—silently losing one process's extras.

## build/tools/lib/llm_limits.mjs -- 2026-08-06T20:44:55.320Z

- **[low, line 85] CORRECTNESS**: chunkWithOverlap returns [[]] for an empty input list instead of []
  - Why: If a caller passes an empty list (e.g., no storyboard beats for an episode), chunkWithOverlap returns a single chunk that is itself an empty array, which downstream review code may treat as one valid item and attempt to process, causing a spurious failure or erroneous behavior instead of cleanly handling an empty input.

## build/tools/lib/files.mjs -- 2026-08-06T20:44:55.592Z

- **[medium, line 66] correctness**: assertInside incorrectly rejects all paths when the project root is the filesystem root.
  - Why: When root resolves to the filesystem root (e.g. '/' on POSIX or 'C:\' on Windows), base becomes that root and `${base}${path.sep}` becomes '//' or 'C:\\'. Then a path like '/foo' does not start with '//', so the check `resolved.startsWith(base + sep)` is false and assertInside throws even though the target is clearly inside the root. This would break any caller that legitimately passes the filesystem root as the containment root, causing false failures and aborting the pipeline.

## build/tools/lambda_render.mjs -- 2026-08-06T20:44:56.183Z

- **[high, line 78] Error handling / state logging**: Several failure paths exit without recording the render as failed in the state log, leaving the pipeline state stuck at 'start'.
  - Why: If staging finds a missing referenced asset (line 78) or the ffmpeg WebM conversion fails (line 89), the script calls process.exit(1) but never invokes stateLog with '--status fail'. Similarly, the ffprobe call on line 131 uses execFileSync without a try/catch, so a non-zero exit (e.g., ffprobe not installed or corrupt file) throws an uncaught exception and the script terminates without updating the state. The state machine then never sees a 'fail' and assumes the render is still in progress.
- **[medium, line 100] Portability**: Render parameters (quality=high, width=1920, height=1080, fps=30, max-parallel-chunks=4, chunk-size=60) are hardcoded in the defaults array, encoding one channel's policy with no way to override via per-episode or per-channel data.
  - Why: To ship a video for a different channel that requires a different resolution (e.g., 1440p) or a different fps (e.g., 24fps), the tool would have to be hand-edited. The comment states these are fixed policy, but the policy is channel-specific and should be read from build/config/ or the channel profile rather than baked into shared tool code.
- **[medium, line 33] Portability**: The fallback path for the AWS CLI hardcodes a Windows MSI location ('C:\Program Files\Amazon\AWSCLIV2\aws.exe').
  - Why: On non-Windows operating systems, if the aws CLI is not on PATH, the script tries to execute a Windows executable that does not exist, causing a hard failure. The fallback should be OS-agnostic, e.g., search common Unix paths or use a configurable env var.
- **[low, line 148] Portability**: The episode ID extraction regex requires exactly three digits (EP\d{3}).
  - Why: If an episode ID has more than three digits (e.g., EP0010) or a different format, the regex fails to match, causing a HARD FAIL (line 149). This ties the tool to a specific episode ID schema and would need editing to support a different numbering convention.

## build/tools/lib/episode_mode.mjs -- 2026-08-06T20:44:57.895Z

- **[high, line 17] portability**: Hardcodes channel-specific asset file names ('assets/TH.mp4' and 'assets/TH_Converted.mp3') in shared tooling; a different channel with different naming would be misdetected as 'missing'.
  - Why: A new channel using e.g. 'assets/host.mp4' or 'assets/voiceover.mp3' would cause resolveEpisodeMode to return 'missing', breaking all consumers that rely on this central mode detection and forcing a maintainer to hand-edit this library to ship that channel.

## build/tools/lib/production_ready.mjs -- 2026-08-06T20:45:06.407Z

- **[low, line 6] Unvalidated scope parameter**: The scope parameter only distinguishes exactly 'providers' from anything else; any other value silently behaves as 'full'.
  - Why: A caller passing a scope like 'provider' or 'PROVIDERS' will get a full preflight instead of the intended provider-only check, potentially bypassing a stricter check and causing unexpected behavior.

## build/tools/guard_snap.mjs -- 2026-08-06T20:45:10.104Z

- **[high, line 48] correctness**: Item announcement regex does not allow for quotes around the announce value in data.mjs, so it will always falsely report a mismatch when data.mjs uses quoted strings (standard JS object syntax).
  - Why: When snap_report.json contains an announce like 'The fox' and data.mjs has `announce: "The fox"`, the regex `announce:\s*The fox` does not match because of the leading quote, causing the guard to abort even though the data matches. This makes the guard unusable for any episode and forces a false hard failure.

## build/tools/lib/gate_integrity.mjs -- 2026-08-06T20:45:17.373Z

- **[high] portability**: Hardcoded grocery-specific tool file names in GATE_FILES_HARDCODED and GATE_FILES_AUTO (e.g., author_grocery_media_plan.mjs, test_grocery_sourcing.mjs, prepare_grocery_episode.mjs, research_grocery_evidence.mjs) tie the pipeline to a single niche.
  - Why: Shipping a true-crime, finance, or other non-grocery episode would require removing or replacing these tools, but they are part of the HARDCODED gate baseline, forcing a human reapproval for what should be a per-episode variation. The pipeline is supposed to run unchanged for any niche, with only per-episode data differing.

## build/tools/lib/handoff_guard.mjs -- 2026-08-06T20:45:29.268Z

- **[low] portability**: Error message instructs user to run 'npm.cmd run run:episode -- EPXXX', a Windows-only command, which will not work on Unix-like systems.
  - Why: On Linux/macOS, when the guard blocks a direct tool invocation, the user is told to use 'npm.cmd', which fails to execute (command not found), causing confusion and preventing the user from following the mandated wrapper to run an episode.

## build/tools/lib/invocation_log.mjs -- 2026-08-06T20:45:29.868Z

- **[medium, line 28] correctness**: Stale lock removal can cause a race condition if a mutation takes longer than 30 seconds.
  - Why: If a process holds the lock for >30s (e.g., a huge log file takes time to read/parse), another process will consider the lock stale, remove it, and acquire it. Both then read the same original log, append their own entries, and rename temp files. The last rename wins, silently losing the other invocation entry and corrupting the hash chain.

## build/tools/lib/llm_rate_tracker.mjs -- 2026-08-06T20:45:38.487Z

- **[high, line 98] Correctness**: TPM retryAfterMs in checkAvailability only waits for the oldest token entry to expire, which is insufficient when that entry's token count is small and the total remains at/above the limit.
  - Why: If the token limit is 1000 and the per-minute window has entries with tokens 100, 900, and 100 (total 1100), the oldest entry expires after 60s but leaves 1000 tokens still in the window, so the limit is still reached. The function returns a retryAfterMs based on the oldest entry, causing the caller to retry too early and still receive 429s.
- **[high, line 196] Correctness**: reserveIfAvailable uses '>' instead of '>=' when checking the TPM limit, so it allows a call when the tokens already used exactly equal the limit.
  - Why: If tokensThisMinute is 1000 and limits.tpm is 1000, checkAvailability would block, but reserveIfAvailable returns true (with estimatedTokens=0), allowing an extra call that will overshoot the TPM ceiling and likely trigger a 429.
- **[medium, line 27] Correctness**: Window filters use '>=' rather than '>', so an entry exactly at the boundary (now - window) is counted as inside the window even though it expires at that instant.
  - Why: An entry recorded exactly RPD_WINDOW_MS ago (e.g., t = now - 60000) is included in withinDay/withinMinute. If it pushes the count over the limit, nthOldestExpiry computes an expiry at now, so checkAvailability returns retryAfterMs=0, causing a busy-loop retry with no actual wait.
- **[low, line 15] Correctness**: readUsage performs a stat then a read; a concurrent write between these can associate the new file's content with an outdated mtime in the cache.
  - Why: If another process replaces the file between fs.statSync and fs.readFileSync, the cache is primed with the new doc but the old mtime. A later read with the same mtime would incorrectly use the old cached doc, serving stale rate-limit data until the mtime changes again.

## build/tools/final_acceptance.mjs -- 2026-08-06T20:45:40.358Z

- **[high, line 11] portability**: Episode ID regex hardcodes exactly three digits (EP\d{3}), so any episode with a different digit count (e.g., EP1234) is rejected and the tool refuses to run.
  - Why: If a channel has more than 999 episodes or uses a different ID format, the script finds no matching argument, sets EP to '', and the final acceptance cannot proceed without hand-editing the regex.
- **[medium, line 54] correctness**: The final reset completion uses TEMP as evidence, but TEMP was already deleted by the preview step, so the stage journal records a missing evidence file.
  - Why: In the RESET phase, preview() deletes TEMP after reading it. Then spawnReset() for the actual reset calls tracker.complete({evidence:[TEMP]}) with TEMP non-existent, which can cause a stage-journal error or lost audit trail.
- **[low, line 31] correctness**: spawnSync for ffprobe is not wrapped in try/catch; if ffprobe is not found, it throws an uncaught exception instead of producing a controlled failure message.
  - Why: If ffprobe is not installed and not in the candidate paths, FFPROBE falls back to 'ffprobe' and spawnSync throws ENOENT, crashing the script with a stack trace rather than the intended 'ffprobe could not validate' message. The gate still fails, but in an uncontrolled way.

## build/tools/lib/claims_schema.mjs -- 2026-08-06T20:45:41.670Z

- **[high, line 146] correctness**: Editorial-integrity check for audio moments uses beat.sourceIds (IDs) instead of the actual cited source text to determine if an event is established, so it cannot correctly validate the rule.
  - Why: For an audio moment with an event sound like 'gunshot', the function builds `citedText` from the beat's source IDs (e.g., 'src_123') and then tests whether the term appears in that ID string. This will usually be false even when a cited source actually describes the event, causing a false rejection; conversely, a source ID containing the term (e.g., 'shot_1') would falsely pass. The check must look at the content of the cited sources, which is not available to this function.
- **[medium, line 163] correctness**: The regex for the 'established' check uses `\b${hit}` without a trailing word boundary, so it matches any word that begins with the event term, potentially declaring an event established when it isn't.
  - Why: For example, an event sound term 'shot' will match the word 'shotgun' in narration or cited text, allowing a 'shot' sound to be used over footage where no actual gunshot occurred, violating the editorial-integrity rule. The check should use `\b${hit}\b` to match the whole word only.

## build/tools/lib/render_fingerprint.mjs -- 2026-08-06T20:45:42.216Z

- **[high, line 20] correctness**: The @import alternative of the regex captures 'url(' instead of the actual file when a CSS @import uses url(), causing a spurious missing-file error.
  - Why: For a CSS rule like @import url("theme.css");, the regex alternation matches the @import pattern and captures group 3 as 'url(' (the capture stops at the opening quote). This ref is not skipped by the http/data/#/%23 prefix check, so it is resolved to a path like /.../url( which does not exist, and fs.existsSync() fails, throwing 'references missing local render input: url(' and breaking the build for any chapter that uses this valid CSS syntax.

## build/tools/fetch_history_media.mjs -- 2026-08-06T20:45:47.597Z

- **[medium] data-loss / incremental-reuse defeat**: buildCandidates unconditionally deletes shortlist.json, selections.json, review_attestation.json, misses.json, candidate_failure.json, and strip_progress.json at the start of the run, even when the plan and the items' sourcing keys are unchanged and candidates are reused from the prior batch. This throws away already-performed review work (shortlist and selections) and forces a full manual re-revi
  - Why: If a user runs --candidates again after having built a shortlist and selections (e.g., to fetch candidates for a newly added item while the rest of the plan is unchanged), the tool reuses unchanged candidate records (reusedCount>0) but still deletes the existing shortlist.json, selections.json, and review_attestation.json. The subsequent --strips and --apply steps require those files to reference the new batchHash, so the reviewer must re-inspect and re-pick every item, including ones that were already fully reviewed and whose candidates are byte-identical. This is avoidable rework and can los

## build/tools/lib/provider_clients.mjs -- 2026-08-06T20:45:48.116Z

- **[high, line 85] PORTABILITY**: RELEVANCE_STOPWORDS contains niche-specific food/grocery terms (grocery, aisle, supermarket, food, pantry, shopping, shopper, etc.) that are not generic across all video niches.
  - Why: For a true-crime or finance episode, a query like 'grocery store robbery' would have 'grocery' and 'store' stripped from relevance terms, degrading the relevance-scoring against candidates that do mention those topics. This list must be hard-edited for each niche instead of being derived from per-episode data, violating the rule that shared tool code must be episode-agnostic.
- **[low, line 243] NECESSITY / BLOAT**: The audio mediaType list ["audio","sfx","ambience","foley"] is duplicated inline in three places (internetArchive, openverse, freesound).
  - Why: If a new audio subtype is added, all three spots must be updated consistently. Hoisting this to a single constant (e.g., const AUDIO_TYPES = [...] near the top) would avoid divergence. Same pattern applies to media-type regexes repeated across providers.

## build/tools/lib/entity_manifest.mjs -- 2026-08-06T20:45:48.996Z

- **[high, line 39] CORRECTNESS**: ORDINAL_PREFIX only recognizes numbers up to twenty, so list items numbered above that are not stripped from the beat's opening sentence.
  - Why: An episode with more than 20 items (e.g., a top-25 grocery list) will have an opening like 'Number twenty-one, ...' and the regex will not match it, leaving 'Number twenty-one, ...' as the derived subject. This causes the media plan to target the wrong entity and likely fails downstream matching.
- **[medium, line 58] CORRECTNESS**: firstSentence truncates at the first punctuation followed by whitespace, which can cut sentences short on abbreviations.
  - Why: A sentence beginning 'Dr. Smith' will be truncated to 'Dr.' for cue alignment. The transcript likely contains the full sentence, so the cue 'Dr.' either will not be found (causing a hard failure) or will match the wrong occurrence, leading to incorrect beat boundaries.

## build/tools/lib/http.mjs -- 2026-08-06T20:45:53.027Z

- **[high, line 197] race condition / hang**: When stream.write() returns false and the write stream later errors (e.g. ENOSPC), the code awaits the 'drain' event which never fires, hanging the download forever.
  - Why: If a disk-full error occurs mid-chunk, stream.write may return false, the promise waits for 'drain', but the error event is only captured by streamError without rejecting the promise, so the loop never advances and the file is never removed.
- **[medium, line 182] unhandled invalid content-length**: Invalid content-length header (non-numeric) becomes NaN, causing the truncation check on line 214 to be skipped.
  - Why: If a server sends a non-numeric content-length, the download can be silently truncated and still pass the length equality check, reaching downstream ffprobe/sharp with a corrupt file.
- **[low, line 227] dead code**: The check 'if (lastError) throw lastError;' is unreachable because the loop either breaks on success (setting lastError to null) or throws on failure.
  - Why: This line can never be executed, so it is misleading dead code that implies a fallback path that doesn't exist.

## build/tools/lib/structure_envelope.mjs -- 2026-08-06T20:45:53.563Z

- **[medium, line 82] correctness**: The hard constraint bounds (constraint.minFraction/maxFraction) are not validated to be within [0,1] or to satisfy minFraction <= maxFraction. When invalid bounds are supplied, the clamp can produce a resolved position outside the valid fraction range.
  - Why: If a configuration file contains a typo such as maxFraction: 1.4 or minFraction > maxFraction, a script position may be clamped to a value >1 or <0 (e.g., floor=1.2 clamps any at<1.2 to 1.2). Since positions are treated as fractions of runtime, downstream consumers will receive an out-of-range value, corrupting ordering checks and any runtime calculations.

## build/tools/lib/plan_binding.mjs -- 2026-08-06T20:45:57.270Z

- **[medium, line 40] correctness**: normalizeItem only strips the timing phrase from `narrativeContext` and `intendedUse`, and only when it appears at the start of the string. Any other item field carrying that prose (e.g., `description`, `notes`, `rationale`) or a non-leading occurrence will not be normalized, so a timing-only edit will change the content hash and cause planBindingValid to reject an otherwise-valid record.
  - Why: If a plan item has a `description` like 'The shot appears At 3-5 seconds with a close-up', a timing correction changes the content hash, so a record stamped with the old planContentSha256 fails validation and the supersession ledger cannot help unless a snapshot exists. This forces a full re-source/re-review, exactly the waste this module exists to prevent.

## build/tools/lib/provider_essentiality.mjs -- 2026-08-06T20:45:59.326Z

- **[medium, line 114] correctness**: loadDegradedProviderIds does not reject stamps missing a schemaVersion, violating its documented contract to return an empty set for old-format stamps.
  - Why: When a stamp file has no schemaVersion property (e.g., from an earlier tool version), the condition `stamp.schemaVersion < 3` evaluates `undefined < 3` as false, so the early return is skipped. If such a stamp also has a future expiresAt and a valid degraded array, it will be accepted and its degraded provider list used to suppress providers in the current run, even though the format is old and may be incompatible.

## build/tools/lib/review.mjs -- 2026-08-06T20:46:00.652Z

- **[high, line 9] correctness**: reuseAllowed returns true immediately if the asset name already appears in owners, so it never enforces MAX_ASSET_REUSE
  - Why: After an asset has been used MAX_ASSET_REUSE times, this function still allows a further use because the condition only checks presence, not the count. This defeats the intended cap on asset reuse.
- **[high, line 24] correctness**: spacingAllowed skips the spacing check for owners with the same name, so it always returns true
  - Why: The condition `o?.name === name` causes same-name owners to be treated as 'allowed', so the MIN_REUSE_GAP check never executes for the asset being evaluated. This allows adjacent repeats, violating the spacing requirement.

## build/tools/lib/scene_router.mjs -- 2026-08-06T20:46:02.777Z

- **[high, line 93] correctness**: In satisfies(), a non-array object spec is treated as a nested object requirement, so a spec like {type:'number'} checks value.type instead of the value's type, defeating the type check.
  - Why: If designed_scene_kinds.json uses a requirement like "viewerCount": {type:'number'} for a kind, that kind will never be eligible because value.type is undefined, lowering completeness to 0 and possibly forcing an unwanted fallback.

## build/tools/llm_draft_text.mjs -- 2026-08-06T20:46:04.209Z

- **[high, line 107] silent data loss on consolidation failure**: If every consolidation pass returns a draft shorter than MIN_ACCEPTABLE_CHARS, the loop never updates `current`, so after the loop the original source is written to the output file as a 'consolidated draft' with no indication that no consolidation occurred.
  - Why: When a model repeatedly produces over-aggressive trims (or empty output) across all CONSOLIDATION_MAX_PASSES attempts, `current` remains equal to `source`. The final writeFileSync then copies the input file verbatim to the draft output path, and the success log reports a draft was written. A human editor expecting a consolidation receives the unchanged source, silently defeating the tool's purpose and risking accidental overwrite of the real draft with the original.

## build/tools/lib/script_shape.mjs -- 2026-08-06T20:46:12.843Z

- **[high, line 83] Correctness**: In countClaims, for fields with a non-'each' cited requirement, the fallback `hasSourceId(claims)` allows a claim to be counted as cited if the claims object has a sourceId, even when the claim itself has none. This violates the contract that an uncited structured claim is invalid and can inflate turn weight.
  - Why: If a beat's claims block contains a `sourceId` at the top level but an individual claim field (e.g., `stat`) lacks its own `sourceId`, the claim is counted as cited. This lets unsourced assertion drive structure, and is inconsistent with the 'each' branch which requires per-item sourceIds. Example: claims = { sourceId: 'src1', stat: { value: 10, label: 'x' } } — `stat` has no sourceId but is counted cited.
- **[low, line 181] Bloat**: In the sentiment-inversion check, polarity for each beat is recomputed from narration tokens inside the loop for every i>0, repeating tokenization and lookup for the previous and current beat each time, leading to O(n^2) work instead of precomputing once.
  - Why: For an episode with many beats, this triples tokenization work unnecessarily. The polarity per beat could be computed once and stored, then the sign comparison done in constant time per beat.

## build/tools/lib/scene_bindings.mjs -- 2026-08-06T20:46:24.227Z

- **[medium, line 54] Portability**: Hardcoded announce window constants (ANNOUNCE_LEAD_SEC=1.5, ANNOUNCE_TRAIL_SEC=3.0) are tuned to a specific episode's pacing, as the comment says they were 'measured on the first full episode'. This encodes one channel's timing choice.
  - Why: For another episode or channel with different announce-to-beat timing, the window may be too tight or too loose, causing rank bindings to appear incorrectly or not at all. To adjust, a developer must hand-edit this .mjs file, violating the rule that only per-episode data should differ.
- **[low, line 125] Portability**: The `brands` binding requires at least 3 brands (`named.length < 3` returns undefined). This is a hardcoded editorial threshold not derived from any channel profile or per-episode data.
  - Why: An episode that legitimately involves only 1-2 brands will never bind `brands`, making any scene kind that depends on it ineligible even if the content is appropriate. The threshold may need to be changed per episode/channel, but it is fixed in code.
- **[low, line 117] Correctness**: The scriptBeat lookup uses `find` with `beatId.startsWith(b.id + '_')`, which can match the wrong beat if one beat id is a prefix of another (e.g., 'item09' and 'item09_2').
  - Why: If a script beat id is a prefix of another and appears earlier in the array, a scene beat id like 'item09_2_shot' will match 'item09' instead of 'item09_2', causing the wrong `claims` to be used and leading to incorrect bindings (e.g., wrong quote, stats, or places).

## build/tools/lib/stage_journal.mjs -- 2026-08-06T20:46:31.054Z

- **[high, line 230] correctness**: stageTrustworthy reports a stage as trustworthy when it is still in progress for the same process
  - Why: If a process sets STAGE_RUN_ID to its own run and calls stageTrustworthy before completing, the active-run check is skipped and the history (which only has 'started') is not failed/interrupted, so it returns ok:true, allowing consumption of a half-written artifact.

## build/tools/llm_draft_storyboard.mjs -- 2026-08-06T20:46:31.175Z

- **[high, line 74] portability**: Prompt hardcodes 'documentary episode' as the genre label in both chunkPrompt and synthesisPrompt, making the tool non-portable to non-documentary niches.
  - Why: Shipping a finance, true-crime, or other niche episode would feed the model a genre that misrepresents the content, skewing review expectations (e.g., tension/momentum criteria framed for documentary).
- **[high, line 89] portability**: Prompt hardcodes 'HyperFrames' and 'Lower-third/rank-card style' — product/brand-specific visual style and terminology not read from per-episode data.
  - Why: For any channel not using HyperFrames or a lower-third/rank-card design, the model is told the approved designed-scene style is exactly that, which is a channel-specific design choice that must be derived from build/config/channel_profile.json, not baked into shared tool code.
- **[low, line 127] performance**: Serial awaits in the chunk-processing loop over independent LLM calls; chunks are independent and could run concurrently via the already-imported runWithConcurrency.
  - Why: On a 194-beat episode split into multiple chunks, this runs each LLM call sequentially, adding latency linear in chunk count. runWithConcurrency from lib/llm_limits.mjs is imported but unused.

## build/tools/normalize_backdrops.mjs -- 2026-08-06T20:46:41.372Z

- **[high, line 75] correctness**: Original file is deleted before the temp file is renamed, causing data loss if the rename fails.
  - Why: If fs.renameSync throws (e.g., permission, disk full, cross-device), the original file has already been removed, and spec.file still points to the old path, leaving the library referencing a missing file.
- **[medium, line 58] correctness**: Extension replacement only handles .mov and .mp4; other input extensions would result in an output file with the wrong extension.
  - Why: If a backdrop is .webm or .mkv, the replace does nothing, so outRel is the original filename and the temp file is renamed to it, producing an .mkv file that actually contains H.264 MP4 data, confusing any consumer that relies on the extension.

## build/tools/llm_triage_candidates.mjs -- 2026-08-06T20:46:45.932Z

- **[high, line 70] correctness**: Unhandled errors from fetchWithSizeCap or runLlmTask abort the entire concurrent run, losing all completed work despite the incremental flush.
  - Why: A transient network failure (e.g., timeout) in fetching a preview (fetchWithSizeCap) or an LLM API error that throws (instead of returning a fallback) will reject the promise, propagate to the outer run, and call process.exit(1) at the bottom. Because the outer loop is concurrent, a single failing item kills the whole tool after potentially many items have already been flushed to disk, forcing a restart and re-billing. The code explicitly handles fallback results but not thrown errors.
- **[low, line 28] portability**: System prompts hardcode "documentary beat" and "b-roll/image candidates", which are genre-specific terms that may not apply to other niches.
  - Why: The prompts are used for every episode regardless of channel. For a true-crime or finance video, referring to a "documentary beat" and "b-roll" is a stylistic assumption that would need hand-editing to ship a different genre, violating the requirement that shared tool code be niche-agnostic. The terms are not read from per-episode data.

## build/tools/lib/env.mjs -- 2026-08-06T20:46:51.555Z

- **[medium, line 67] security**: validateWikimediaAccessToken parses the JWT payload but never verifies the token's cryptographic signature, so a forged token with valid claims passes.
  - Why: If an attacker can write to .env (e.g., via a compromised repo or CI), they can craft a token with aud, iss, nbf, and exp set to expected values, and it will pass this check. Tools that gate on this function will treat the token as valid and proceed, even though Wikimedia's API would reject it due to the invalid signature.

## build/tools/media_library.mjs -- 2026-08-06T20:46:52.091Z

- **[high, line 28] portability**: STOPWORDS set hardcodes a niche vocabulary (food/cooking terms like 'kitchen', 'jar', 'bottle', 'food', 'fresh') that is not generic. This would wrongly exclude subject tags for other niches.
  - Why: For a true-crime episode, a beat may be 'kitchen murder scene' where 'kitchen' is the key subject noun, but it is in STOPWORDS and will never be indexed or matched, causing verified library assets to be silently missed.
- **[medium, line 105] correctness**: When an identical file is registered again, the dedupe branch returns without ensuring the cached file exists. If the cached file was deleted (e.g., by reset_episode or manual cleanup), the entry remains but points to a missing file.
  - Why: If the media file under build/media_library is removed while the index still has its entry, re-registering the same source bytes will take the existing-entry branch and return, never copying the file again. Later findMatches() skips the entry because fs.existsSync fails, and any attempt to use it causes an error.
- **[low, line 128] bloat**: recordReuse() is exported but has no callers. The dedupe branch of registerEntry() already increments timesReused, making recordReuse dead code.
  - Why: No code path invokes recordReuse, so it is pure bloat and its maintenance cost is not justified. Confirmed by the comment inside registerEntry noting 'recordReuse() has no callers'.

## build/tools/lib/sourcing_policy.mjs -- 2026-08-06T20:46:56.792Z

- **[medium, line 175] correctness**: Literal-subject validation fails for short subject words when the intent source also contains longer terms
  - Why: When intentSource contains a short subject (e.g. 'dog') plus other longer words, meaningfulTerms(intentSource) drops the short word, so intentTerms is non-empty and the code skips the minLen=1 fallback. A query that includes the short subject (e.g. 'dog running fast') then has no term in intentTerms and is falsely rejected, blocking legitimate media sourcing.

## build/tools/lib/media_review_ledger.mjs -- 2026-08-06T20:46:59.071Z

- **[low, line 115] duplication**: The mkdir-based lock logic in withLedgerLock duplicates the same primitive used by lib/gate_integrity.mjs; if that shared logic is ever fixed, this copy will go stale.
  - Why: Two independent implementations of the same atomic-lock pattern can drift (different timeout, different error handling), and a fix to one will silently leave the other out of sync, potentially causing different behavior under contention.

## build/tools/plan_structure.mjs -- 2026-08-06T20:46:59.102Z

- **[high, line 88] portability**: Hardcoded fractional window for mid-roll re-hook (0.2–0.85) conflicts with profile-specified ranges.
  - Why: If a channel profile defines midRollReHook as '10-15%', the envelope is [0.1,0.15] but the constraint demands at least 0.2, making the section impossible to satisfy; reconcileStructure will flag a problem, and the planner cannot place the mid-roll where the profile requires, forcing a manual edit.
- **[medium, line 59] portability**: Fallback values for coldOpenMaxSec (20s) and firstPayoffMaxSec (90s) are hardcoded and not derived from the channel profile.
  - Why: If a profile omits these numeric fields, the planner silently uses 20 and 90 seconds, which may not match the channel's typical pacing (e.g., a channel with 60s cold opens would get too-tight constraints), producing incorrect plans for episodes of that channel.
- **[medium, line 56] correctness**: Regex for parsing midRollReHook only matches a single percent sign at the end, missing common formats like '20%-40%'.
  - Why: If a profile sets midRollReHook to '20%-40%', the regex fails, midRollRange becomes null, and the mid-roll re-hook section is silently omitted even though a valid range exists in the profile data.

## build/tools/llm_review_audio.mjs -- 2026-08-06T20:46:59.763Z

- **[high, line 105] portability**: Prompt hardcodes 'documentary voiceover', tying the generic review tool to a single niche.
  - Why: For a non-documentary episode (true-crime, finance, cooking), the reviewer prompt tells the model it's reviewing a documentary, which can bias evaluation and must be hand-edited to ship other content.
- **[high, line 189] portability**: Prompt hardcodes 'documentary cue' in the music review prompt.
  - Why: Same as above: the tool is meant to be channel-agnostic; this string would need per-episode editing.
- **[high, line 193] correctness**: Music review fabricates 'rejected' entries for candidates it never listened to.
  - Why: For each cue, the tool reviews only the first candidate (rows[0]) and then marks the next 3 as rejected with a generic failure dimension without hearing them, so the selections.json contains unreliable rejection data that downstream verify tools may trust.

## build/tools/media_library_census.mjs -- 2026-08-06T20:47:00.054Z

- **[high] correctness**: Overlapping or nested configured roots cause the same media file to be walked, hashed, and listed multiple times in the inventory.
  - Why: If config.roots contains both "assets/media" and "assets/media/photos", files under photos are discovered twice, producing duplicate rows in document.files and duplicate candidateIds in item.candidateIds. This inflates the inventory, corrupts plan-binding hashes, and can make the same asset appear as multiple distinct candidates. The walk() function performs no deduplication by canonical path.

## build/tools/measure_media_geometry.mjs -- 2026-08-06T20:47:01.963Z

- **[high, line 152] CORRECTNESS**: Pipeline fails if any file discovered in the media roots is unmeasurable, even if unused.
  - Why: An orphaned or corrupt file in assets/stock is swept, probed, fails, and added to unmeasured, causing exit(1) at line 238, halting the build for an asset that is never referenced.
- **[medium, line 69] PORTABILITY**: Hardcoded media root paths tie the tool to this project's directory structure.
  - Why: The list [assets/history, assets/stock, assets/illus, assets/cutouts, assets/generated, assets/maps] is not derived from per-episode data or configuration; a different channel or episode layout would require editing the tool to change the paths.

## build/tools/prepare_concat.mjs -- 2026-08-06T20:47:13.948Z

- **[medium, line 16] correctness**: No check for duplicate chapter IDs in CHAPTERS array.
  - Why: If data.mjs contains two chapters with the same id (e.g., both id='intro'), the loop will process both and produce two entries with identical ids in the manifest, leading to duplicate chapter references in the final concat and downstream tools.
- **[low, line 38] correctness**: Missing validation that chapter.start and chapter.end are numeric and present.
  - Why: If a chapter entry lacks start/end or they are non-numeric, expected becomes NaN. The check `Math.abs(duration - NaN) > 0.35` is always false (since NaN comparisons are false), so the duration mismatch passes and expectedSeconds is written as NaN into the manifest, corrupting subsequent arithmetic and downstream processing.

## build/tools/opencode_sweep.mjs -- 2026-08-06T20:47:14.447Z

- **[high, line 201] cache-key omission**: The cache key only hashes file content and the brief (REPO_CONVENTIONS + CONTEXT_VERSION), not the per-file context pack (contextFor output) that the review actually uses.
  - Why: The per-file context is derived from the repo index, which changes when any other file changes. If a previously reviewed file's content and CONTEXT_VERSION stay the same, it will be skipped on the next run even though its context pack (e.g., a newly imported module) has changed, causing the tool to miss findings that depend on those new connections.
- **[medium, line 134] truncation handling**: The check only throws when finish_reason is 'length' and content is empty; a truncated but non-empty response is accepted as-is.
  - Why: A long file or a model running out of tokens can return a partial JSON that parses successfully but omits later findings. The tool silently accepts it as a complete result, leading to missing findings and a false sense of coverage.

## build/tools/llm_review_frames.mjs -- 2026-08-06T20:47:19.820Z

- **[high, line 70] security**: Path traversal check only compares string paths, not real paths, so a symlink inside the project root can point to an arbitrary file outside and be read.
  - Why: If a review_sheet.json contains a frame path like 'build/semantic_qa/EP001/link.png' where link.png is a symlink to /etc/passwd, the check passes because the resolved path starts with ROOT, but fs.readFileSync reads the target, exfiltrating sensitive data to the LLM.
- **[medium, line 74] portability**: Hardcoded MIME type 'image/png' for all frames without verifying the actual file type.
  - Why: If frame extraction produces JPEG or any format other than PNG for a given episode or input video, the LLM request sends a wrong MIME type, causing the request to fail or produce nonsensical results. This ties the shared tool to an implicit assumption that the extractor always outputs PNG.
- **[low, line 69] robustness**: Empty frame path is not rejected; it resolves to the project root and causes an unhandled error when attempting to read the directory as an image.
  - Why: If a review_sheet.json has a frame entry with frame: "", the code passes the escape check (framePath === ROOT), then fs.existsSync(ROOT) is true, and fs.readFileSync(ROOT) throws 'EISDIR', crashing the process with a stack trace instead of a clean error message.

## build/tools/prepare_gpt_image_prompt.mjs -- 2026-08-06T20:47:21.248Z

- **[medium] Correctness**: Unvalidated optional arrays `requiredElements` and `prohibitedElements` can cause a TypeError when they are not arrays.
  - Why: If a brief has `requiredElements` or `prohibitedElements` as a string (e.g., from a hand-edited brief), the code calls `.join` on a string, throwing a TypeError and crashing the tool. The tool validates `factualConstraints` as an array but not these optional arrays.

## build/tools/refresh_capabilities.mjs -- 2026-08-06T20:47:39.831Z

- **[low, line 76] performance**: Probing each model sequentially instead of concurrently delays the refresh when many models are routed.
  - Why: If routing.tasks lists many models, the loop awaits each probe in turn, so total time is the sum of all probe latencies (each up to 30s timeout). Using Promise.allSettled would reduce total time to the slowest probe.

## build/tools/register_credited_excerpt.mjs -- 2026-08-06T20:47:39.998Z

- **[high, line 66] race condition**: Concurrent registrations can lose an entry because the manifest read-modify-write is not atomic.
  - Why: Two processes reading the same existing manifest, each add different entries, then write to unique temp files and rename. The second rename overwrites the first, silently dropping the first entry.
- **[medium, line 66] portability**: Manifest rename fails on Windows because fs.renameSync does not overwrite an existing file.
  - Why: On Windows, if manifest.json already exists, the rename call throws EEXIST, crashing the registration. The code does not remove the old manifest first, unlike the video output file.
- **[medium, line 42] portability**: Output encoding parameters (1920x1080, 30fps, preset medium, crf 18) are hardcoded.
  - Why: These force a single resolution, framerate, and quality profile for every episode regardless of channel preferences. To ship a different video format, the tool would need to be hand-edited, which violates the requirement that shared tooling runs unchanged for any channel.
- **[medium, line 18] portability**: ffmpeg/ffprobe paths include platform-specific .exe and win32 subpaths.
  - Why: On non-Windows systems these paths do not exist, so the tool falls back to system commands that may not be installed. This ties the tool to Windows and can produce a runtime failure on other platforms.
- **[low, line 57] correctness**: Policy validation only checks maximumClipSeconds; it does not ensure creditOverlay.defaultPosition exists.
  - Why: If build/config/credited_excerpt_policy.json is missing creditOverlay.defaultPosition, the tool crashes at manifest entry creation after encoding and verification, wasting computation. This should be validated upfront.

## build/tools/stage_status.mjs -- 2026-08-06T20:47:47.344Z

- **[high, line 3] unhandled edge case**: The script calls readStageJournal(root) without error handling; if the stage journal file is missing, it throws and aborts before printing the AGENTS.md gate-pin status.
  - Why: On a fresh checkout or before any stage is initialized, the journal file does not exist. Since readStageJournal throws when the file is absent, the entire script crashes, so the session-start gate status is never displayed and `npm run resume` fails, defeating the tool's purpose.

## build/tools/research_grocery_evidence.mjs -- 2026-08-06T20:47:51.739Z

- **[high, line 14] portability**: Hardcoded to grocery/food niche via fixed source-config path 'build/config/grocery_evidence_sources.json' and food-only API integrations (USDA FoodData Central, openFDA Food Enforcement); cannot run unchanged for any other channel/niche.
  - Why: A finance or true-crime episode would query irrelevant food APIs and produce empty/misleading evidence, and the tool would have to be hand-edited to point at different sources or be replaced entirely.

## build/tools/register_generated_image.mjs -- 2026-08-06T20:47:53.814Z

- **[medium, line 17] PORTABILITY**: Hardcoded model/content-type strings (gpt-image-2, ai-reconstruction, documentary reconstruction) tie this shared registration tool to a single image pipeline, so shipping a different niche or model requires editing this .mjs file.
  - Why: If the pipeline is extended to another video genre or a different image model, this tool rejects valid packets and writes incorrect manifest entries (engine/modelFamily/sourceType are also hardcoded on line 43) until hand-edited.
- **[low, line 38] NECESSITY / BLOAT**: Dead code: the ext variable's fallback to path.extname(input) or a default is unreachable because the format is already validated to be png/jpeg/webp at line 20, so formatExt[metadata.format] is always defined.
  - Why: The guard at line 20 ensures metadata.format is one of the three mapped keys, so the ||path.extname(input)||.. fallback can never execute; it should be removed to reduce confusion.

## build/tools/stage_runner.mjs -- 2026-08-06T20:48:01.520Z

- **[high, line 72] correctness**: In the close handler, the terminalReset branch returns without calling tracker.complete, tracker.park, or tracker.fail, leaving the stage's active journal entry open.
  - Why: When code===0 and the terminalReset condition holds, the runner exits early without closing the tracker entry. Subsequent stages will see an active stage in the journal, causing the pipeline to believe a previous stage is still running, and a rerun may fail or misbehave.

## build/tools/slice_source.mjs -- 2026-08-06T20:48:03.790Z

- **[high, line 65] CORRECTNESS**: ffmpeg --to option is placed before --i, so it is parsed as an input option and rejected; both stream-copy and re-encode attempts fail.
  - Why: Both ffmpeg invocations put -to before -i (e.g. -ss 120 -to 165 -i src). -to is an output option and is invalid before -i, so ffmpeg exits with an error and the script always dies, making any slice impossible.
- **[medium, line 54] CORRECTNESS**: When ffprobe fails to read source duration, the interval bounds check is skipped, allowing out-of-range or negative intervals to proceed.
  - Why: If srcDuration is null (ffprobe failure), the condition srcDuration != null is false, so inSec < 0 or outSec > srcDuration are not checked, violating fail-closed policy. A negative inSec or outSec beyond source length can then be passed to ffmpeg, potentially producing garbage or unintended output.

## build/tools/preflight.mjs -- 2026-08-06T20:48:05.510Z

- **[high, line 147] portability**: Preflight requires genre-specific style profile files (true_crime.json, documentary.json, explainer.json) that are not relevant to every channel.
  - Why: A channel that doesn't produce true-crime or documentary content would still be forced to have these files, otherwise preflight fails even though the environment is correctly configured for their niche.
- **[high, line 178] portability**: ASSEMBLYAI_API_KEY is hardcoded as a required credential, tying the pipeline to a specific transcription provider.
  - Why: If a channel uses a different transcription service or does not need AssemblyAI, preflight will fail because the key is not set, even when all other provider keys are resolved from provider_registry.json.
- **[high, line 90] correctness**: On Windows, when doctor --json fails to parse, the fallback only checks FFprobe, Chrome, Memory, and Disk, ignoring any other required checks doctor would have reported.
  - Why: If doctor's required checks include other environment prerequisites (e.g., network, npm registry, git config), preflight can pass on Windows even though those checks would fail, violating the fail-closed policy.
- **[low, line 134] bloat**: The 'skill currency checked within the last 7 days' check is redundant with the live 'skills current (GitHub)' check that always runs in this same preflight.
  - Why: The stamp is only written when the live check passes, so the outcome of the stamp check always matches the live check. It adds no distinct failure detection and can be removed without weakening the preflight guarantees.

## build/tools/refresh_episode_cursor.mjs -- 2026-08-06T20:48:07.960Z

- **[high, line 167] portability**: Hardcoded documentary-specific config file name and a default 15% video handle reserve that silently applies when the file is absent.
  - Why: The tool reads 'build/config/documentary_sourcing_policy.json' and falls back to 15% if the file is missing. For a non-documentary channel (e.g., true-crime, finance), the filename is misleading and the default silently encodes one channel's choice, violating the rule that per-channel policy must come from data, not code.
- **[medium, line 65] correctness**: Plan items without allocationId/beatId/name are silently skipped, and items with non-finite timelineStartSec/EndSec are later filtered out, dropping them from the allocation list.
  - Why: If a media plan item is missing a valid allocation key or its timeline fields are missing/malformed, the item is silently excluded from `primary`. This undercounts allocations, skews the acquisition budget (gap/overlap, target counts), and the operator is never told that part of the plan is unrepresented in the cursor.

## build/tools/preflight_media_sources.mjs -- 2026-08-06T20:48:09.063Z

- **[high, line 88] portability**: NARA probe hardcodes the niche search query 'Project Blue Book' and its associated type filter.
  - Why: For any episode not about Project Blue Book (e.g., true-crime or finance), this string literal must be hand-edited in build/tools/preflight_media_sources.mjs to ship that video, violating the rule that per-episode content live only in data files.
- **[high, line 96] portability**: Logo.dev probe hardcodes the brand search query 'OpenAI'.
  - Why: The probe's query is a specific company name; a different episode/brand would require editing this tool, and it is not read from per-episode data.
- **[high, line 97] portability**: Brandfetch probe hardcodes the domain 'brandfetch.com' in the request URL.
  - Why: The URL embeds a specific brand's domain; this ties the probe to one brand and must be changed for any other brand, instead of being a parameter.
- **[high, line 98] portability**: Klipy probe hardcodes the client_key 'tqp-hyper'.
  - Why: The client key is a product-specific identifier; if the pipeline is used for a different product or client, this must be hand-edited, and it is not sourced from configuration.

## build/tools/slice_episode.mjs -- 2026-08-06T20:48:14.135Z

- **[low, line 21] NECESSITY**: Redundant import of readFileSync from 'node:fs' — fs is already imported as a whole, and fs.readFileSync works the same.
  - Why: No functional difference; the separate import is bloat. Could be removed and use fs.readFileSync instead.
- **[low, line 123] NECESSITY**: Redundant dynamic import of execFileSync — it is already imported at the top of the file.
  - Why: AUTO-LOG block re-imports the same function despite it being in scope; the dynamic import adds no value and could be replaced with the existing top-level import.

## build/tools/prepare_grocery_episode.mjs -- 2026-08-06T20:48:20.468Z

- **[medium, line 92] Portability**: The placeholder-check regex `<[^>\r\n]{2,80}>` matches any angle-bracket expression, not just placeholders, so it will reject valid script content that uses '<' and '>' in other contexts (e.g., math or comparisons).
  - Why: A script for a finance or technical channel containing a phrase like 'a < b and c > d' would trigger this check and fail with 'script contains unresolved placeholders', even though the text has no placeholder. This is a false positive caused by an overbroad pattern that is not derived from per-episode data and would break on legitimate scripts for other niches.

## build/tools/snapshot_regression.mjs -- 2026-08-06T20:48:25.308Z

- **[medium, line 32] duplication**: The MAD_THRESHOLD constant is duplicated from audit_all.mjs's NEAR-DUPE threshold instead of being imported from a shared lib.
  - Why: The comment explicitly says it matches audit_all.mjs's NEAR-DUPE threshold. If the threshold is changed in one place, the other becomes stale, causing inconsistent behavior between the NEAR-DUPE gate and this regression check. This is a known bug class in the repo.

## build/tools/test_execution_blueprint.mjs -- 2026-08-06T20:48:27.830Z

- **[medium, line 93] CORRECTNESS**: The check for ALTO rejection uses `providers.includes("alto[_-]?xml")` with a string literal, but the actual code likely uses a regex pattern like `/alto[_-]?xml/i`, so the literal string will not appear in the file and the gate will always pass even when the rejection logic is missing.
  - Why: If provider_clients.mjs fails to reject ALTO word-coordinate pseudo-images (e.g., by not including a regex that matches this pattern), the string 'alto[_-]?xml' will not appear in the file. The current gates condition sees the literal string as absent and incorrectly passes, allowing a potentially unsafe adapter to be accepted.

## build/tools/register_generated_media.mjs -- 2026-08-06T20:48:28.040Z

- **[low, line 11] duplicate-logic**: Local `sha` helper duplicates `sha256File` from lib/plan_binding.mjs, which is already imported for stamping.
  - Why: Two implementations of the same SHA-256 file hashing burden maintenance; if the canonical method changes, this copy can silently diverge and produce inconsistent hashes for the same file.
- **[medium, line 32] correctness**: Manifest entry lookup returns the first match without detecting ambiguity, so if a plan item provides only one identifier (e.g., only `file`) and the manifest has multiple rows with the same value, the wrong artifact can be registered.
  - Why: A corrupted or duplicative manifest with two rows claiming the same file would cause a file-only plan item to match the first row, silently registering a stale or incorrect image while still passing all floor checks.

## build/tools/storyboard_advisor.mjs -- 2026-08-06T20:48:33.968Z

- **[high] PORTABILITY**: Hardcoded niche-specific lexicons (OBJECT_WORDS, THEME_LEXICON, THEME_VISUALS) are baked into shared tool code, tying it to a health/aging channel.
  - Why: For a finance or true-crime episode, none of the ObjectWords (medicine, doctor, wheelchair, etc.) or ThemeVisuals queries (family struggling through dinner) would apply, so the content-suggestion feature would produce irrelevant guidance and would have to be hand-edited to ship a different niche.
- **[medium] PORTABILITY**: Duplicated constants WORDS_PER_SEC, THCEILING, and HOOK_WINDOW_SEC are hardcoded rather than imported from a shared module (audit_layout.mjs uses the same values).
  - Why: If the default pacing or ceiling changes in audit_layout.mjs, this advisor silently drifts from the enforced values, creating a maintenance hazard across the pipeline.

## build/tools/state.mjs -- 2026-08-06T20:48:34.199Z

- **[medium, line 80] Correctness**: 2-minute staleness timeout on stage journal entry can reject legitimate --auto completions for long-running stages.
  - Why: If a producer tool (e.g., render_chapter) runs longer than 2 minutes and stage_runner does not heartbeat the journal, the active entry's updatedAt becomes stale, validInternalAuto returns false, and a valid --auto 'done' is refused with exit 4.

## build/tools/render_chapter.mjs -- 2026-08-06T20:48:36.599Z

- **[medium, line 269] duplicate check**: The contrast regex scan duplicates the exit-code check of `hyperframes check`, which already fails on contrast violations.
  - Why: When a contrast violation exists, `hyperframes check` exits non-zero, so `hardFail` is already true; the regex scan only adds a custom message, not a new failure. Removing it would not weaken the gate.
- **[low, line 181] dead code**: The `expected == null` condition in `durOk` is always false because `expected` is validated to be finite and positive earlier, making that part of the OR dead.
  - Why: If `expected` were null, the script would have already exited at the `!Number.isFinite(expected)` check, so this branch is unreachable and misleading.
- **[low, line 168] dead code**: The `if (expected != null)` guard around the input duration probe is always true because `expected` is guaranteed non-null at that point.
  - Why: The guard is redundant; the probe always runs. This adds a misleading conditional that can never be false.

## build/tools/test_grocery_sourcing.mjs -- 2026-08-06T20:48:41.379Z

- **[high, line 36] portability**: Hardcoded episode/product identifiers ('ep021', 'item14') and grocery-specific search queries, fixture data, and log messages tie shared tool code to a specific episode and niche.
  - Why: To ship a different episode (e.g., true crime or finance), these literals must be hand-edited, violating the requirement that build/tools/*.mjs run unchanged for any niche. The test also embeds per-episode content such as 'baking soda' and 'croissant' in assertions, which belongs in per-episode data files, not shared tools.

## build/tools/study_competitor.mjs -- 2026-08-06T20:48:46.499Z

- **[high, line 116] correctness**: Preserving the previous study overwrites an existing completed per-channel DNA file without checking if it is already populated, causing silent data loss.
  - Why: If a user studies channel A and completes only the per-channel file (study_A/edit_dna_v2.json) but not the fixed-path template (briefs/edit_dna_v2.json), then later studies channel B, the code copies the template (still a fresh empty template from A) over study_A/edit_dna_v2.json, destroying the completed DNA. The copy is unconditional whenever priorSlug differs from the current slug.
- **[low, line 45] portability**: Default subtitle language filter is hardcoded to 'en.*,de.*', tying the tool to English/German channels.
  - Why: A French, Japanese, or any non-English/German channel gets no auto-subtitles unless the user manually passes --sub-langs; the script then proceeds with missing transcript data, silently degrading the analysis.

## build/tools/storyboard_cycle.mjs -- 2026-08-06T20:48:46.739Z

- **[high, line 78] correctness**: Stale-lock detection treats a missing/unreadable census file as evidence that the lock is stale, deleting a lock that may still be in force.
  - Why: In lock(), if CENSUS does not exist, currentCensusHash is set to null, so stale becomes true for any lock with a non-null censusHash. A transient census absence (e.g., file temporarily moved or deleted) then causes the lock to be silently removed, allowing a second process to proceed concurrently and corrupt the cycle state. The comment explicitly says only a provably stale lock should be removed; this case is not provably stale, so it must refuse rather than delete.

## build/tools/transcribe_aai.mjs -- 2026-08-06T20:48:49.268Z

- **[high, line 143] CORRECTNESS**: Polling loop has no timeout; if the AssemblyAI job never reaches a terminal state, the script hangs forever without telling the user.
  - Why: If the API job gets stuck in 'queued' or 'processing' (server-side issue), the while(true) loop polls indefinitely, so the pipeline blocks with no error message, violating the file's own 'STOP and tell the user' doctrine.
- **[medium] PORTABILITY**: Hardcoded episode-name regex /videos[\/](Ep\w+)[\/]/ assumes all episodes are named 'Ep' followed by word characters; a different naming convention breaks the state-log subject.
  - Why: If an episode is named e.g. 'S01E01' or 'Season1', the regex won't match, so the state.log subject falls back to a less specific string, losing the episode association. This is a hardcoded convention in shared tool code that must be hand-edited to support other episode naming.

## build/tools/resolve_review_gaps.mjs -- 2026-08-06T20:49:00.548Z

- **[high, line 163] correctness**: Incrementing rung beyond the fallbackLadder length when the ladder already ends with 'generated-last' breaks the invariant fallbackLadder[rung-1]===tier, causing hard failures in downstream stages.
  - Why: If a plan item already has 'generated-last' as its terminal rung and later gets a review-quality gap, the script increments rung without appending a new rung, so rung points past the array. fetch_history_media.mjs then asserts fallbackLadder[rung-1]===tier and fails with an opaque schema error, as previously seen with hook_shot014_stock.

## build/tools/validate_credited_excerpts.mjs -- 2026-08-06T20:49:00.939Z

- **[high, line 52] fail-open**: Runtime share check is silently skipped when build/media_plan.json is missing or does not match the episode.
  - Why: If an episode is specified but media_plan.json is absent (e.g., in a fresh checkout or a tool failure), the gate does not enforce maximumEpisodeRuntimeShare, violating the fail-closed principle. A producer could exceed the allowed share without detection.
- **[medium, line 33] portability**: Default allowed frame resolutions hardcoded to 1920x1080, a channel-specific contract, used when policy lacks allowedResolutions.
  - Why: For a channel delivering 4K or vertical video, omitting allowedResolutions in the per-episode policy silently defaults to 1080p, causing compliant excerpts to be refused or, worse, allowing 1080p-only validation for a channel that actually needs a different contract. The gate should require the policy to specify resolutions, not embed a default.
- **[medium, line 45] correctness**: Policy array/object fields are not validated for type; a malformed policy can cause incorrect pass/fail behavior.
  - Why: For example, if policy.allowedRightsBasis is a string instead of an array, `(policy.allowedRightsBasis||[]).includes(entry.rightsBasis)` performs substring matching, so an entry with rightsBasis 'fair' could pass when only 'fairUse' is allowed. Similarly, requiredFields as a string iterates over characters. This can silently weaken rights enforcement.
- **[low, line 48] portability**: Episode format regex hardcoded to ^EP\d{3}$ (e.g., EP001).
  - Why: If a channel uses a different episode ID scheme (e.g., EP0001, EP-1), the gate rejects it and forces a hand edit. However, this is likely a global pipeline convention, so severity is low.

## build/tools/test_sfx_library.mjs -- 2026-08-06T20:49:02.109Z

- **[high, line 62] dynamic role coverage gap**: Dynamic cue call sites are collected but never checked; rolesToCheck only includes static roles and default literals, so any unbound role referenced via a variable not captured by the default regex escapes detection.
  - Why: If gen.mjs calls cue(roleFromConfig) where roleFromConfig is not assigned a literal default matching the sfxRole/role pattern, the test never extracts that role, so it will not verify it is bound to an approved cue. A phantom or unbound role could reach render and cause a runtime failure that this gate was designed to prevent.
- **[medium, line 51] false positive from comments**: The regexes used to extract static roles and default roles will match occurrences inside comments or string literals, not just actual code, causing the test to fail on roles that are not actually used.
  - Why: If a developer writes a comment like // cue("oldRole") or // sfxRole = "temp" in gen.mjs, the test will claim those roles are resolved by gen.mjs and require them to be bound, blocking a legitimate change even though the roles are never used at runtime.

## build/tools/storyboard.mjs -- 2026-08-06T20:49:11.929Z

- **[high] correctness**: Runtime share and visual-sequence calculations double-count media when a beat has both a main media object and segments. Both are included in the runtime map and visualSequence, so the same timeline interval can be summed multiple times, inflating percentage shares and artificially lengthening same-kind streaks.
  - Why: A beat with media spanning the full beat and segments with their own media (both allowed by validation) will have its duration added for both the main media and each segment. For example, if the main media and a segment are both images, the image runtime share can exceed the beat duration, potentially tripping the sameVisualTypeRuntimeShareMax or sameVisualTypeConsecutiveMax ceilings and blocking a valid storyboard.
- **[high] correctness**: Designed-scene beats are not assigned a distinct 'designed' visual kind in the pattern-fatigue analysis, contrary to the comment claiming they participate with their own mediaType. The kind computation falls through to beat.type or 'other', so designed scenes are not properly separated, breaking the intended accounting and possibly merging them with other visual types.
  - Why: In the visualSequence generation, a designed-scene beat (sourceType 'designed-scene', no file) has media.mediaType undefined, so the kind is computed as media.source || beat.type || 'other'. This means consecutive designed scenes may be misclassified as the same kind as adjacent stills or cards, skewing the streak and share checks and potentially causing false negatives or positives.

## build/tools/snap_timestamps.mjs -- 2026-08-06T20:49:14.414Z

- **[high, line 92] correctness**: Number equivalence in `canon`/`eq` does not handle multi-word spoken numbers (e.g., "twenty one"), so auto-cues like "number 21" fail to match when the host says the number as two words.
  - Why: For an episode with 21+ items (or any number spoken as two words), the auto-cue for an item without an explicit `cue:` will never match in the transcript. The script fails with 'cue not found' and exits, breaking the pipeline for such episodes.
- **[medium, line 216] correctness**: Legacy nearest-word snap ignores all timestamps < 3 seconds (and > MAX_T), so a `// [EST]` line with a small timestamp is silently left unsnapped.
  - Why: If a SPECIAL/RECAP entry has a timestamp like 2.5s, it is filtered out by `if (v < 3 || v > MAX_T)` and never patched. The data.mjs line keeps the stale draft time, and no failure is raised, leading to an inaccurate timestamp that the audit may or may not catch.
- **[low, line 175] correctness**: In the time-warp block, only the first `start:`/`end:` pair on a line is re-anchored to preserve original duration; any additional pairs on the same line remain independently warped and can stretch.
  - Why: A line with multiple inline objects (e.g., `{start:10,end:15,start:20,end:25}`) would only have its first pair's end recomputed, leaving the second pair's end stretched by the warp. This is rare but possible, and would produce a window longer than originally authored.

## build/tools/verify_handoff_authorization.mjs -- 2026-08-06T20:49:17.428Z

- **[medium, line 13] correctness**: Case-sensitive comparison of grant.episode vs uppercased expected
  - Why: If the handoff stores the episode in lowercase, the check fails even though the same episode was passed, blocking an authorized operation.

## build/tools/tts_ai33.mjs -- 2026-08-06T20:49:17.831Z

- **[high, line 30] correctness**: ABBREV_SENTINEL is a space character, so every space in the script is replaced with a period after sentence splitting, corrupting the narration text.
  - Why: The sentinel is defined as a literal space (" ") instead of an uncommon control character. When a protected abbreviation like "Dr." becomes "Dr " and later restoreAll(ABBREV_SENTINEL,".") runs, all spaces in the sentence become periods (e.g., "This is Dr Smith" becomes "This.is.Dr.Smith"), producing garbled TTS output.
- **[medium, line 29] portability**: The abbreviation regex hardcodes an English-only list (Dr, Mr, Mrs, etc.) and is applied unconditionally, tying the tool to English narration.
  - Why: The profile includes a language field, but the tool never selects a language-specific abbreviation set. If a different language (e.g., Spanish, French) is used, the regex will either miss language-specific abbreviations (causing unwanted sentence splits) or incorrectly match false positives, breaking narration chunking. This must be data-driven from the profile or configuration, not hardcoded in shared tool code.

## build/tools/validate_architecture.mjs -- 2026-08-06T20:49:19.670Z

- **[high, line 14] portability**: Required file list includes 'build/tools/research_grocery_evidence.mjs', a tool name tied to a grocery/research niche.
  - Why: A true-crime or finance channel would not have this tool, so architecture validation would fail unless that specific file exists, forcing hand-editing for a different niche.
- **[high, line 16] portability**: Required file list includes 'build/tools/test_grocery_sourcing.mjs', another grocery-specific tool name.
  - Why: Same as above: this hardcoded filename would break architecture validation for any non-grocery episode/channel.
- **[high, line 69] portability**: Secret-scanning regex hardcodes env var names (AI33_API_KEY, EUROPEANA_API_KEY, DATA_GOV_API_KEY, etc.) that are specific to this pipeline's data sources.
  - Why: A channel using different providers' keys (e.g., OPENAI_API_KEY) would not have its keys detected, so the secret scan silently misses secrets, and the list must be hand-edited for each niche.
- **[high, line 83] portability**: Success message hardcodes 'GPT Image 2' in the output string.
  - Why: If a channel uses a different image generator, the output incorrectly claims GPT Image 2 routes were verified, misleading operators.
- **[high, line 18] portability**: Required config file 'build/config/documentary_profile.json' includes the niche keyword 'documentary'.
  - Why: A non-documentary channel would need to create a file with that exact name, otherwise validation fails, tying the pipeline to the documentary format.

## build/tools/triage_findings.mjs -- 2026-08-06T20:49:22.718Z

- **[medium, line 98] correctness**: The summary line reports byFile.size as the number of files with current findings, but when a --severity filter is used, files with no matching lines are still counted, overstating the file count.
  - Why: Running with --severity high when only some files have high severity causes the final output to say 'across N file(s)' where N includes files that printed no findings, misleading the user about the scope of results.

## build/tools/verify_generated_media.mjs -- 2026-08-06T20:49:25.859Z

- **[high, line 1] error handling**: sha(file) can throw on a directory path (empty or directory entry.file), crashing the whole review instead of reporting the item as invalid.
  - Why: If an entry.file is missing/empty or points to a directory (e.g., 'assets'), path.resolve(ROOT, entry.file) resolves to a directory, fs.existsSync returns true, and sha(file) calls fs.readFileSync on a directory, which throws an uncaught error, terminating the tool before any error is accumulated.
- **[high, line 1] error handling**: scoreCandidate(sc,"image") is called even when sc is undefined or malformed, which may throw an error and crash the tool instead of accumulating a refusal.
  - Why: When a scorecard is absent or missing (sc undefined), the dimension-floor loop already pushes an error, but the code then unconditionally calls scoreCandidate(sc,"image"), and if that function throws on undefined input, the entire review crashes with an unhelpful error instead of reporting the item as failed and continuing to collect other errors.

## build/tools/test_provider_contracts.mjs -- 2026-08-06T20:49:34.002Z

- **[low, line 30] CORRECTNESS**: The endpoint host check assumes placeholders only appear in the path, but a placeholder in the host (e.g., https://{region}.api.example.com) gets replaced with "search", producing a hostname that will never match the registry host and causing a false failure.
  - Why: If a provider contract declares an endpoint with a host placeholder, the replacement yields a hostname like 'search.api.example.com' instead of the actual host pattern, so the comparison against provider.host fails even though the contract is valid. The tool would incorrectly reject the configuration.

## build/tools/verify_final_media.mjs -- 2026-08-06T20:49:37.049Z

- **[medium, line 27] portability**: Hardcoded video resolution 1920x1080 instead of reading from per-episode or channel config.
  - Why: If the pipeline is reused for a channel or episode that outputs a different resolution (e.g., 4K), this check will incorrectly fail and the script must be hand-edited. The expected resolution should be derived from build/config/channel_profile.json or per-episode data, not baked into a shared tool.

## build/tools/validate_script_package.mjs -- 2026-08-06T20:49:39.082Z

- **[high, line 31] correctness/unhandled edge case**: Loop over beatsList assumes each element is an object; if any beat is null, accessing `beat.id` throws a TypeError and aborts before aggregated errors are reported.
  - Why: If beats.json contains `"beats": [null]` or entries of non-object type, the script crashes with an uncaught exception instead of reporting the validation errors, violating fail-closed behavior and leaving the user without actionable diagnostics.
- **[high, line 32] correctness/unhandled edge case**: Loop over sourcesList assumes each element is an object; if any source is null, accessing `source.id` throws a TypeError and aborts before aggregated errors are reported.
  - Why: If sources.json contains `"sources": [null]`, the validation crashes instead of reporting that sources.json is malformed. The normalization to arrays does not guard against null or primitive elements, so the tool fails to produce its intended error report.
- **[low, line 18] correctness/false positive**: Placeholder regex does not exclude all valid HTML tags (e.g., `<h1>`, `<video>`, `<table>`), so a script containing such markup is falsely flagged as containing unresolved placeholder text.
  - Why: A script.md or narration.txt that legitimately includes HTML headings or media tags (e.g., `<h1>Title</h1>`) will trigger `PLACEHOLDER_RE` and block the entire package, even though there is no placeholder. The exclusion list only covers a subset of inline tags, and the regex will treat many structural tags as placeholders.

## build/tools/test_architecture_regressions.mjs -- 2026-08-06T20:49:41.469Z

- **[high, line 125] PORTABILITY**: Hardcoded show name "Wassup Doc" in sync_suite.mjs check ties pipeline to one specific channel.
  - Why: If the pipeline ships a different episode/channel, this assertion fails because it requires the sync suite to contain 'Wassup Doc' and forbids 'Webber hyper' or 'Herzchild hyper'. This is per-show content that must be data-driven, not baked into a shared tool.
- **[high, line 102] PORTABILITY**: Forces the documentary sourcing policy profile to exactly "documentary-evidence-first".
  - Why: The build/config/documentary_sourcing_policy.json is per-episode data; asserting it must have this exact profile prevents any non-documentary episode (e.g., true-crime, finance) from shipping, since its profile would differ. The tool should read the actual profile, not enforce a specific one.
- **[high, line 18] PORTABILITY**: Hardcodes that the 'nara' provider must be enabled and required in the provider registry.
  - Why: The provider registry is per-episode data. If an episode does not use NARA, this assertion fails, breaking the pipeline for that episode. The test should not enforce a specific provider's activation status in shared tooling.
- **[medium, line 169] PORTABILITY**: Forces the production model ceiling to exactly "sonnet-low".
  - Why: skill_routing.json is per-episode data; a different channel might use a different model ceiling (e.g., 'sonnet' or 'haiku'). Asserting this specific value prevents any channel that chooses a different ceiling from running. The test should validate the ceiling is one of allowed tiers, not mandate a single value.
- **[medium, line 85] CORRECTNESS**: shell:true scan only matches literal `true` or `process.platform`, missing variable-based assignments.
  - Why: A file setting `shell: someVar` where someVar evaluates to true (e.g., `shell: (process.platform === 'win32')`) would bypass the scan, allowing shell:true to slip through undetected despite the repo's no-shell:true policy. The regex should also catch variable references that resolve to true.

## build/tools/verify_sfx_review.mjs -- 2026-08-06T20:49:44.309Z

- **[high, line 25] Correctness**: Attestation's manifestSha256 is computed after modifying the manifest, so it records the hash of the post-approval file rather than the manifest that was actually reviewed.
  - Why: A downstream verifier comparing the attestation's manifestSha256 to the current manifest will see a mismatch, causing a false rejection or breaking the binding guarantee. The review binds to the original hash, but the attestation references a different one.

## build/tools/validate_media_plan.mjs -- 2026-08-06T20:49:55.656Z

- **[high, line 126] correctness**: B-roll floor check is skipped entirely if build/data.mjs does not exist, allowing a plan to pass without the b-roll coverage validation.
  - Why: If build/data.mjs is missing (e.g., not generated by a prior step), the `if (fs.existsSync(dataMjsPath))` block is not entered, so no b-roll floor check runs, and the plan is accepted even if it has insufficient b-roll allocations, violating the fail-closed rule.
- **[medium, line 102] correctness**: Hook window span silently ignores hook items with missing/invalid timelineStartSec/timelineEndSec, potentially under-measuring the window.
  - Why: If some hook_*/subscribe_ask beats have non-finite timing, they are filtered out; if at least one beat has valid timing, the span is computed from the remaining beats, which may be narrower than the true hook window, so the required allocation count (hookMinAllocations) is too low and the plan passes when it shouldn't.
- **[low, line 29] necessity**: Per-item fallbackLadder validation duplicates the per-allocation chain validation of ladder order and rung placement.
  - Why: The chain-level check (lines 47-53) already verifies that the ladder is non-empty, unique, respects registry order, and that the tier at each rung matches the ladder prefix; the per-item check at line 29 repeats these checks on every item, so any failure would also be caught by the chain check, making the per-item check redundant work.

## build/tools/verify_library_review.mjs -- 2026-08-06T20:50:03.672Z

- **[medium, line 43] CORRECTNESS**: Candidate IDs that do not match any file in the inventory are silently removed by filter(Boolean), potentially letting a review pass without considering those candidates.
  - Why: If inventory.files is missing a file for a candidateId referenced by a plan item, candidates.pop() removes it. For a documented-miss item, the check that reviewed.length === candidates.length then passes with fewer reviews, missing a candidate that should have been reviewed. This violates fail-closed behavior.
- **[high, line 84] CORRECTNESS**: The manifest cleanup only removes entries for plan items that exist in this run and flip to non-selected; entries for items removed entirely from the plan remain stale.
  - Why: noLongerSelectedNames only includes names from current plan.items. If a prior owned-library item is removed from the plan, its entry in library_manifest.json is not in noLongerSelectedNames and not in selectedEntries, so it is kept. If there are no selected entries and no manifestChanged, the manifest is not rewritten, leaving a stale 'selected' asset that downstream consumers may trust.

## build/tools/wm_login.mjs -- 2026-08-06T20:50:06.379Z

- **[medium, line 23] security**: The .env file is written without explicitly setting restrictive file permissions, so it defaults to the process umask (typically 0644), leaving live Wikimedia tokens world-readable on multi-user systems.
  - Why: An attacker with local access to the machine can read WIKIMEDIA_ACCESS_TOKEN and WIKIMEDIA_REFRESH_TOKEN from .env and use them to impersonate the user or access the Wikimedia Enterprise API.
- **[low, line 47] security**: The password is passed as a command-line argument, making it visible in the process list to any local user.
  - Why: While the tool is intended to be user-run, a password on the command line can be observed with `ps` during the brief moment the process runs, leaking the password to other users on the same host.

## build/tools/verify_media_review.mjs -- 2026-08-06T20:50:07.041Z

- **[high, line 61] Correctness**: Historical owners are stored as plain label strings instead of objects with a position, so spacingAllowed cannot enforce MIN_REUSE_GAP for assets picked in earlier batches.
  - Why: 
- **[medium, line 78] Correctness**: The selected-item shortlist size cap only activates when shortlistDoc is read (i.e., when there is at least one documented miss); if a batch has no documented misses, an unbounded selected shortlist is never checked, permitting excessive --strips materialization.
  - Why: 

## build/tools/verify_music_review.mjs -- 2026-08-06T20:50:24.229Z

_DeepSeek response was not valid JSON for build/tools/verify_music_review.mjs_


## build/tools/verify_transcript_sync.mjs -- 2026-08-06T20:50:31.150Z

- **[high, line 101] correctness**: Type mismatch in storyboard group lookup: groups map uses numeric keys (via Number()) but lookup uses it.n directly, which may be a string.
  - Why: If ITEMS[].n is a string (e.g., "1" or "101"), groups.get(it.n) will not find the numeric key, causing a false 'no matching item' failure even when a beat group exists, blocking render for episodes that define n as a string.

