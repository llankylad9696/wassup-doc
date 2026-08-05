FILE: build/tools/lib/stage_journal.mjs
  FALSE POSITIVE: DeepSeek "ESCR typo" claim is wrong -- source reads `error?.code !== "ESRCH"` (correct spelling); model misread the code.
  FALSE POSITIVE: OpenCode TOCTOU lock race is an inherent, accepted tradeoff of the retry-based lock (comment already documents fail-safe intent); not a new bug.
  FALSE POSITIVE: OpenCode "fd not closed" claim -- close happens before rmSync and is wrapped in try/catch by design; reviewer's own analysis was speculative.
  FALSE POSITIVE: OpenCode isAlive EPERM/EACCES false-negative is explicitly the documented fail-safe behavior ("assume alive, fail safe" comment on that exact line).
  FALSE POSITIVE: OpenCode "history trim off-by-one" (slice(-499)) is consistent, intentional cap sizing, not a bug.
  FIXED: extracted the 120000ms stale-heartbeat threshold (previously the literal 120000 duplicated 3x in this one file: renderStatus, beginStage, stageTrustworthy) into a single STALE_MS constant, removing the in-file copy-drift risk the repo's own house rules call out as the most common failure class.

FILE: build/tools/llm_draft_text.mjs
  FIXED: arg() now treats a flag present with no following value the same as the flag being absent (returns fallback instead of undefined), preventing `path.resolve(ROOT, undefined)` crashes on missing --brief/--input/--out values.
  FIXED: YouTube-metadata JSON parsing now strips a leading/trailing ```json code fence before JSON.parse, since LLMs commonly wrap JSON replies in markdown fences.
  FIXED: doc-consolidation loop no longer accepts an empty/near-empty LLM response as a successful pass (real data-loss bug: an empty string satisfied the tolerance check and would silently overwrite the source doc) -- rejects too-short candidates and keeps the prior draft, and refuses to write a fully empty file after all passes.
  FALSE POSITIVE: "prompt says 'down to N chars' even when source is already shorter" -- cosmetic wording only, no functional bug (loop already breaks immediately since current.length <= target*1.15 is already true).
  FALSE POSITIVE: "--targetChars NaN" -- Number() on a missing/invalid value already produces a broken-but-non-crashing run (comparisons resolve false, loop exhausts 3 passes and reports NOT REACHED); not silent, not data-lossy, low value to special-case.

FILE: build/tools/llm_review_media.mjs
  FIXED: totalCostUsd in reviewAll's --all loop now accumulates cost from failed reviewItem() calls too, not just successful ones -- previously spend on items that opened/scored candidates but ultimately failed underreported the true total cost shown in the run summary.
  FALSE POSITIVE: "recordLedgerVerdict called without await" -- the function is a plain synchronous function (`export function recordLedgerVerdict`), not async; there is nothing to await.
  FALSE POSITIVE: "rightsVerdict falls back to stale candidate.license instead of self-healing" -- this mirrors the established, intentional pattern already used in lib/review.mjs's licenseAllowed() (fall back to the already-known value only when the fresh recompute is itself uncertain/"review-required"), not a regression.
  SKIPPED: low-severity cache-key/reporting nits already addressed by the fix above.

FILE: build/tools/media_library.mjs
  FIXED: registerEntry() now merges subjectTags/mustShow into an existing entry when the same file bytes are re-registered under a different subject, instead of discarding the new metadata -- real bug: a reused file's new subject tags were previously silently lost, so future findMatches() calls for that subject would never surface the file.
  FIXED: findMatches()'s existence check now resolves entry.localFile against CANONICAL_ROOT (matching removeEntry()'s own pattern) instead of the ambient process.cwd(), avoiding a false "file missing" result if the tool is ever invoked from a different working directory.
  SKIPPED: symlink-based path-traversal in removeEntry() -- index.json is an internally-produced, trusted file within this pipeline's threat model, not adversarial input; out of scope for a minimal fix here.
  SKIPPED: non-atomic read-modify-write race across concurrent processes -- a repo-wide pattern (same shape as gate_integrity.mjs, invocation_log.mjs, etc.), not specific to this file; not fixing in isolation here.

FILE: build/tools/preflight_documentary.mjs
  FIXED: narration_profile.json read is now wrapped in try/catch so a missing/malformed file produces the intended "FAIL Narration profile" message and failure count instead of an uncaught JSON.parse exception with a raw stack trace.

FILE: build/tools/prepare_gpt_image_prompt.mjs
  FIXED: --brief with a missing value no longer throws a raw TypeError from `path.resolve(ROOT, undefined)` before the usage message can print; value-presence is now checked before resolving the path.
  FIXED: added an explicit Array.isArray check on brief.factualConstraints so a non-array (e.g. a string) fails with a clear "must be an array" error instead of crashing later at `.join("; ")`.

FILE: build/tools/refresh_capabilities.mjs
  FIXED: checkFreshness() now treats an unparseable/invalid checkedAt timestamp as a hard "fail" instead of silently falling through to "ok" (NaN comparisons were always false, so a corrupted stamp passed the freshness gate) -- genuine fail-closed violation per this repo's own house rule.

FILE: build/tools/register_credited_excerpt.mjs
  FIXED: added an explicit numeric validation of policy.maximumClipSeconds at load time -- previously a missing/non-numeric value made `duration > Number(undefined)` (NaN) always false, silently disabling the clip-length cap for both the pre-encode and post-encode duration checks.
  SKIPPED: stale-.tmp-file-blocks-future-runs via wx+pid reuse -- same low-probability, repo-wide temp-file pattern used elsewhere; not fixing in isolation.
  FALSE POSITIVE: OpenCode's retainSourceAudio/no-audio-stream finding was self-retracted by the reviewer ("Not a correctness bug per se. Reconsider.").

FILE: build/tools/render_chapter.mjs
  FIXED: real ordering bug -- the mandatory `hyperframes check` QA gate ran BEFORE the assets/fonts/vendor junctions were created (junction creation lived only inside renderOne(), which runs after the check loop), so a chapter's first-ever check on a fresh checkout could run without those shared resources in place. Extracted junction creation into ensureChapterJunctions() and now call it before both the check loop and the render loop.
  FIXED: implemented the documented-but-missing RENDER_QUALITY env override (comment claimed "RENDER_QUALITY env still overrides both ways" but the code never read it) -- now honors RENDER_QUALITY when it is one of the CLI's valid tiers (draft|standard|high), falling back to the existing auto-selected quality otherwise.
  VERIFIED: --gpu is still passed through to every `npx hyperframes render` invocation (line with `"--gpu"` in the render args array), per project CLAUDE.md requirement.
  FALSE POSITIVE: fs.symlinkSync(..., "junction") POSIX-incompatibility -- this repo/machine is Windows-only per its own environment; not a real defect for this codebase's actual target platform.
  FALSE POSITIVE: durOk string-vs-number "expected" comparison -- expected is validated with Number.isFinite() earlier in the same function with a hard exit on failure, so it is always a real number by the time durOk runs; a string value in the manifest would already have hard-stopped.
  SKIPPED: command-injection via quoteShellArg on the audited npx.cmd shell:true exception -- this is the exact documented, audited pattern build/tools/CLAUDE.md tells other files to copy from this file; chapter dir paths are internally generated, not adversarial input.
  SKIPPED: OpenCode's "state writes after contract refusal" finding was submitted incomplete/garbled (comment cuts off mid-sentence), impossible to verify as a concrete bug.

FILE: build/tools/resolve_review_gaps.mjs
  FIXED: guarded the per-gap loop so a gap whose candidatesDoc record has outcome "selected" but a missing/empty candidates array is now routed to stillUnresolved instead of crashing on `record.candidates.length`.
  FIXED: arg() now treats a flag present with no following value the same as absent (returns the default instead of undefined/NaN) -- previously `--max` with no value made the small-gap threshold NaN, silently disabling the systemic-gap-count guard and mass-converting all gaps to generated fallback.
  FALSE POSITIVE: "--episode documented but unused" is real but cosmetic (dead CLI flag, no functional/safety impact) -- left as-is, out of scope for a bug-fix pass.
  FALSE POSITIVE: "stillUnresolved not written back" -- reviewer's own analysis concluded this is likely intentional/harmless (shortlist_gaps.json is unchanged in that scenario anyway).
  FALSE POSITIVE: "batchHash re-sync invalidates unrelated selections' staleness signal" -- this is extensively, deliberately documented in-line (2026-07-31 stale-state incident fix comments) as the correct behavior, not a regression.
  SKIPPED: hardcoded provider list in classify() possibly duplicating a lib/ constant -- no such shared constant actually exists in build/tools/lib/*.mjs (verified via grep); speculative finding, nothing to fix.

FILE: build/tools/generate_image_ai33.mjs
  FIXED: Model auto-discovery used .find() and took the first regex match with no ambiguity check, despite the error message claiming "unambiguous". Now collects all matches, dedupes ids, and only proceeds when exactly one unique model id matched; otherwise throws listing what matched.

FILE: build/tools/generate_sfx_ai33.mjs
  FIXED: durationSeconds/promptInfluence were passed through Number() with no validation, so a non-numeric plan value silently became NaN sent to the API. Now throws a clear plan-validation error for non-finite values.
  FIXED: Cue output filenames were derived only from safeName(cue.name) with no collision check, so two cues colliding after normalization would silently overwrite each other's .mp3/.task.json while the manifest listed both as distinct. Now tracks used names and throws on collision.
  FALSE POSITIVE: "global output collision across runs" (fixed manifest/output path with no per-episode namespace) -- this pipeline processes one episode at a time and reset_episode.mjs wipes generated media between episodes; not a real cross-run hazard given that architecture.

FILE: build/tools/lib/ai33_client.mjs
  FIXED: download() unconditionally attached the AI33 xi-api-key header to whatever URL the API returned, including third-party CDN/output URLs, leaking the credential off-domain. Now only attaches the header when the download URL's host matches the configured API base.
  FALSE POSITIVE: "503 status strict-equality retry bug" -- http.mjs sets error.status = response.status directly from fetch's Response.status, which is always a number, so === 503 is correct.
  FALSE POSITIVE: "postForm can't carry nested model_parameters object" -- postForm already JSON.stringify()s any non-string field value before setting it on FormData, so aspect_ratio/resolution are not dropped.
  SKIPPED: "empty status string polls until timeout instead of fail-closed" -- the loop does still fail (throws a timeout error) rather than silently passing; it's a slow-fail not a silent-pass, judged not worth the scope-expanding change to add a distinct terminal-sentinel check.

FILE: build/tools/lib/episode_mode.mjs
  FIXED: sliceBasename() mapped every mode other than "vo-only" (including "missing") to "input-video.mp4", silently hiding a truly missing episode source. Now only maps "vo-only"/"talking-head" explicitly and throws for "missing"/unknown modes. Verified all 6 call sites pass resolveEpisodeMode(root).mode, so this correctly surfaces as a fail-closed error instead of a false slice name.

FILE: build/tools/lib/freshness.mjs
  FIXED: A stamp file that failed JSON.parse, or whose parsed value was not an object (e.g. literal `null`), returned {status:"missing"} and could crash on `doc[dateField]`. Now unparseable/non-object docs return {status:"fail"} (a status all real callers already display distinctly from "missing"), and an invalid/unparseable date also maps to "fail" instead of "missing".
  FIXED: stampFreshness() wrote the stamp file via a direct, non-atomic writeFileSync, risking a truncated file on crash/concurrent write. Now writes via the same tmp-file-plus-rename pattern already used elsewhere in this repo (lib/files.mjs's writeJson), plus guards against a corrupt/non-object base doc.
  SKIPPED: "date-only stamp vs Date.now() causes off-by-one-day depending on timezone" -- real but low-impact (single day drift against 7/30-day thresholds); left as-is to avoid changing the stamp format without a clearer need.

FILE: build/tools/lib/handoff_guard.mjs
  FIXED: writeFileSync used {flag:"wx"} against a temp path keyed only by process.pid; a stale leftover temp file from a prior crashed process on the same PID would throw EEXIST and crash the guard before its intended fail-closed exit(1) path. Temp path now also includes a random suffix, matching the convention already used elsewhere in this repo (lib/files.mjs).
  FIXED: A malformed grant file with a non-array usedTools field (present but not an array, e.g. null) was silently treated as "no tools used yet" and could pass the guard. Now a present-but-non-array usedTools explicitly fails the guard closed.
  SKIPPED: "race condition on concurrent usedTools read-modify-write" -- real in principle, but this file's own header states guarded tools are stage-bound, one-time-use entrypoints; whether stage_runner ever actually invokes two handoff-guarded tools concurrently against the same grant needs a human call before adding cross-process locking here.

FILE: build/tools/lib/llm_client.mjs
  FIXED: cacheFile()'s cache key used spec.maxTokens (defaulting to 0) while the actual DeepSeek/Gemini calls default maxOutputTokens to 2000 when unset, so a routing entry with no explicit maxTokens cached under a key that would never match a later intentional default bump. Cache key now defaults to 2000, consistent with the real call defaults.
  FIXED: appendSpendLedger() did a non-atomic read-modify-write on build/analytics/llm_spend.json; concurrent LLM-routed stage processes (this pipeline runs P5 stages in parallel) could each read the same base doc and the later rename would silently drop the earlier spend entry, undercounting spend and risking bypass of the per-episode cost ceiling. Added a short-lived mkdir-based exclusive lock (atomic directory creation) around the read-modify-write, with a 15s stuck-lock timeout that fails loudly rather than hanging forever.

FILE: build/tools/lib/media_review_ledger.mjs
  FIXED: recordLedgerVerdict/markLedgerReused wrote their temp file as `${file}.${process.pid}.tmp` with no random suffix, unlike the rest of the repo's writeJson-style atomic writes; brought in line with the established random-suffix convention to reduce transient AV/indexer lock collisions.
  FALSE POSITIVE (documented tradeoff): "concurrent recordLedgerVerdict/markLedgerReused calls can lose entries" -- the file's own comment explicitly states the ledger is "a time/quota optimization, not a correctness gate" and every write is wrapped in try/catch that never throws; a lost entry costs a re-review, not a correctness failure. Left as-is rather than adding locking to a file whose own design doc says best-effort is intentional.

FILE: build/tools/lib/provider_clients.mjs
  FIXED: europeana() only filtered candidates by media type for video requests; an "image" or "audio" search could return VIDEO/SOUND items mislabeled as the requested kind. Added the same kind-match filter for image and audio that video already had.
  FIXED: nara()'s direct-URL filter only recognized jpg/png/tiff for non-video mediaType, so a "document" request could never match a PDF even though NARA's own material-type mapping supports "Textual Records". Added a document branch matching pdf/jpg/png/tiff. Also broadened the video regex to include .webm (previously only mp4/mov), matching the video-format tolerance already used elsewhere in this file (internetArchive, trove).
  FIXED: wikimedia()'s media-type filter handled video/image/audio/document but had no case for "map", so a map request returned candidates of any kind unfiltered. Added a map branch requiring kind === "image" (Commons has no distinct map MIME type; maps are stored as images).
  FALSE POSITIVE: "wikimedia's `next` cursor is stale from the title-search loop, not the imageinfo loop" -- the imageinfo phase is a one-time batch lookup on already-fetched titles and never paginates; the do-while loop's final `continuation` value is exactly the correct sroffset cursor for continuing the *title* search on a subsequent call, which is what pagination here actually means.
  SKIPPED: "pexels/pixabay flatMap callback shadows outer `item` variable" -- confirmed present but the finding itself says it's not actively broken today (orientation is captured before the shadowing loop); a real but purely latent/future-maintenance risk, left alone to avoid an unrelated refactor.
  SKIPPED: "internetArchive() destructures `env` from options but no caller passes it" -- unused parameter, not an active bug; no current behavior depends on it.
  SKIPPED: "writeProviderCache last-writer-wins under concurrent searchProvider calls for the same query" -- same-process cache write race; the atomic rename prevents corruption, worst case is a cache overwrite with a similarly-valid result. Not fixed to avoid adding cross-call locking to a pure performance cache.

FILE: build/tools/lib/review.mjs
  FALSE POSITIVE: "reuseAllowed bypasses MAX_ASSET_REUSE cap whenever the asset name already appears in owners" -- owners is the per-asset claim list keyed by candidate.id (see author_stock_shortlist.mjs/llm_review_media.mjs call sites); the early `return true` when the current beat's own name is already in that asset's owners is a documented, intentional self-inclusion check (see llm_review_media.mjs's own comment: "reuseAllowed's/spacingAllowed's self-inclusion check keeps an item from colliding with its own [claim]"), not a cap bypass.
  FALSE POSITIVE: "spacingAllowed skips every owner with the same name, so gap is never checked" -- same self-inclusion design as above: skipping the beat's own prior claim on this exact asset is intentional so a beat re-checking its own already-claimed pick doesn't fail spacing against itself.
