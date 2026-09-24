# Original audio moments (SOT), Phase A

## Beat contract

build/config/sot_policy.json defines the shared vocabulary. A script beat has kind "sot", a stable
id, purpose (hook, evidence, reaction, or context), verbatim quoteText, speakerRole, an ordered
sourcePreference list, maxSeconds, captionStyle, narration expectations, and sensitivityFlags.

validateSotBeat() and planSotBeat() in build/tools/lib/sot_plan.mjs validate that contract against
the resolved domain strategy. Channel limits live under each strategy's sot object in
build/config/domain_strategies.json: enablement, per-clip seconds, runtime share, speaker roles,
source tiers, and dialogue LUFS. History strategies accept callers and interviewees. The existing
true-crime alias resolves to the generic strategy, which accepts callers and interviews. Grocery
accepts anchors, officials, announcers, and commercials; its YouTube source duration (180 seconds),
clip cap (9 seconds), runtime share (0.35), face-area threshold (0.10), and muted default are
unchanged.

## Transcript discovery

build/tools/lib/transcript_match.mjs fetches YouTube captions only. The command ignores local
yt-dlp configuration and performs no login or cookie use. JSON3 timings are preferred; VTT cue
timings are proportionally expanded to word estimates and are explicitly marked approximate.
Normalized token edit-distance matching returns either matched with quote and padded window times
snapped to timed words, or typed no-match. Search query construction includes the quote, speaker,
and event.

Archive audio/video transcription uses transcribeArchiveWindow({file,startSec,endSec,transcriber}).
Phase A requires an injected transcriber function and makes no AssemblyAI request. The production
adapter should pass the exact extracted window to the existing AssemblyAI v2 client, preserve its
run and transcript identity, and then call matchTranscriptQuote().

## Section extraction and lifetime

buildSotDownloadArgs() selects only the matched section, prefers the highest available H.264/AAC
MP4 formats, and has an audio-only WAV path. It ignores yt-dlp config, uses documented request
sleep settings, and applies bounded retries with exponential backoff. extractSotSection() checks
the disk reserve and writes ledger records. Call withSotSection() for automatic cleanup, or call
the returned dispose() after a consumer finishes. A YouTube sign-in challenge or 429 stops
immediately and requires a persisted youtube host cooldown; there is no cookie or PO-token
fallback.

## Voice, mix, and captions

voice_isolation.mjs invokes the local Python helper. The selected CPU model is
StemSplitio/htdemucs-ft-vocals-onnx@7e980e0032d9f70bfb7c436ddf8ac8eaffc62bfe, licensed MIT in
its model card. The exact downloaded model SHA-256 is returned with every result. The model uses
ONNX Runtime and the model repository's numpy inference code; FFmpeg then denoises, high-passes,
and loudness-normalizes. Phone-call style is band-limited to 300–3400 Hz and lightly compressed.
The returned mix directive contains sotId, output file, measured lufs, default duckMusicDb -18,
ambienceDb, narrationGap, and fade durations.

buildSotCaptionTrack() returns word timing data. Phone-call captions include a waveform source and
a CALL RECORDING label slot; archival captions include an ARCHIVAL AUDIO label and year slot.

## Rights and safety

evaluateSotSafety() checks the ordered source tier, exact channel role/time/share limits, required
credit and commentary for credited YouTube clips, residual-music and network-logo flags, and
true-crime release/minor/private-family/graphic-content conditions. It returns a typed decision and
reasons. buildSotEvidenceManifest() binds source, transcript match, model identity/hash/license,
caption style, credit, and safety verdict. The verdict is an editorial policy result, not a legal
opinion or an automated fair-use finding.

## YouTube channel profiles and presenter screening

Each domain strategy owns youtube values for maximum source duration, clip cap, runtime share,
source-audio default, and face policy. Documentary and history strategies accept sources up to
two-to-four hours for segment selection; the selected excerpt stays within the strategy clip cap.
The YouTube adapter builds a quote/speaker/event query when a SOT intent is present, and uses
title/channel signals plus face area and persistent centered framing to reject presenter-style
reaction, review, or vlog content. Expected interview/news/archival faces are allowed by purpose.

The existing b-roll consumer still applies its legacy clip-window face threshold. Phase B must pass
the beat purpose and sampled-frame grouping to assessPresenterRisk() so news anchors and
interviewees are evaluated under the same strategy-aware rule.

## yt-dlp maintenance

updateYtDlp(root,{dryRun:true}) resolves the latest stable release through the official GitHub
release API, verifies the Windows binary against that release's SHA2-256SUMS, and smoke-checks
--version plus metadata-only extraction. A normal update keeps yt-dlp.exe.previous, atomically
replaces the binary, rolls back on smoke failure, and writes a runtime active-release identity.
Maintenance wiring is one call: await updateYtDlp(root). maintenance_daily.mjs is intentionally not
changed in Phase A.

## Archival-footage enhancement

enhanceArchivalVideo() detects interlaced field order and applies bwdif; sampled grayscale frames
drive letterbox/pillarbox crop detection and stable corner/ticker detection. A detected overlay is
removed only when the existing safe crop already eliminates it; otherwise the video uses a
localized FFmpeg delogo treatment. Sub-720p sources record whether the optional Real-ESRGAN adapter
is available; Phase A does not run a frame-sequence upscaler. Every derivative stores source and
derivative hashes, rights carry-through, exact filters, detection decisions, and retention/refetch
data in its provenance sidecar.

## Phase B integration points

- Script S06 authoring/validation: accept kind "sot" and call planSotBeat() before freezing the
  script package; persist the returned channel limits and narration expectations.
- Storyboard author/lock: retain the SOT beat ID, source identity, time window, captions, and
  evidence-manifest hash on the matched scene; never treat an SOT as proof of a factual claim
  without the source/reviewer checks already required by the scene.
- Mix: mix_final_audio.mjs calls isolateSotVoice() after exact section extraction, appends the
  returned mixDirective to audio_timeline.mjs input, and honors its narration gap, duck, ambience,
  and fades.
- Caption renderer: consume buildSotCaptionTrack() from the SOT manifest and render the requested
  style as an overlay.
- S27: compare the rendered SOT scene/caption/credit against the bound storyboard intent and safety
  manifest; do not infer source rights from the finished frame.
