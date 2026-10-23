# W709 - How the reviewed tools work (implementation, not features) (Opus, 2026-10-23)

User asked (2026-10-23): look at how each reviewed repo does its job, not only what it does, in case we do something the long
way. Two more repos added: redactedCHAD/destockd-footage-skill and leksautomate/omnirush. Code read directly (omnirush,
destockd) or by Haiku fact readers with file:line reports (haiku_footageflow.md, haiku_metachlorian.md in this folder).
Every method below was checked against our HEAD before calling it new.

## redactedCHAD/destockd-footage-skill
- An agent skill (SKILL.md + references + a ledger validator), no search code. Method: write visual queries as visible facts
  (subject, action, setting, era, framing), add one discriminator at a time, back off one dimension when results get worse,
  branch from a near match with Destockd's "See similar shots"; freeze each pick locally with ffprobe + SHA-256; classify
  personal-use-ready / needs-review / rejected.
- Destockd itself is a shot-level visual index over FedFlix, but destockd.com/robots.txt has `Disallow: /api/`: it cannot be an
  automated source. We already have its pieces: per-provider query profiles (W535), P05 scene-cut moment index (W510),
  content hashes and probes on every transfer.
- Useful fact: Destockd and FedFlix both describe FedFlix as public-domain or otherwise unrestricted government film. That
  backs the backlog us-federal-work rights basis (W708), still item-level, never collection-wide.

## leksautomate/omnirush (Apache-2.0 app; not the Omnirush AI service rejected 2026-10-09)
- `lib/engine/video-segments.ts`: sends the whole MP4 URL to a video-understanding model (BytePlus Seed 2.0 Pro) with the
  narration, visual intent and minimum length, gets `{start,end,reason}` back, then validates and clamps the window. Ours: one
  ffmpeg pass cuts scenes, one keyframe grid image goes to the judge, which names a moment (W510). Ours costs one image per
  film instead of roughly 300 tokens per second of video, and our windows are cut-aligned. Keep ours. Worth one measured trial
  after EP001: Gemini native video on the final accepted long clips only, comparing window precision against the moment index.
- `lib/engine/sourcing.ts`: comparative pick. Up to six thumbnails in one Gemini call return the best index or -1. Cheaper
  per beat, but it yields no per-candidate grade, so nothing can be reused, ranked across beats or audited. Our absolute
  grades feed coverage, reuse and P06 recovery. Skip.
- `documentary/rights.ts`: even this permissive studio keeps unknown-rights web assets and standard-licence YouTube out of the
  final render (`finalRender` switch). Relevant to the open rights question.
- `.claude/skills/watch`: yt-dlp + sampled frames + Whisper for "watch this reference video". We have
  analyze_reference_videos.mjs + vidIQ/NexLev transcripts. Skip.

## xcslys99/FootageFlow (code, haiku_footageflow.md)
- Relevance is deterministic: fold case and diacritics, whole-token match, hand-written concept alias groups that must all
  match, field weights title 1.0 / tags 0.86 / categories 0.74 / description 0.56. Our metadata bands do the same job.
- Multilingual queries: a rule-based lexicon (about 20 concepts in 10 languages), with optional model-translated supplements
  that may add aliases but never new required concepts. **We have no query translation.** Europeana, Trove and national
  archives catalogue in their own language; for non-English megaprojects (Panama Canal, Channel Tunnel, Three Gorges, Suez)
  English-only queries miss most records. ADOPT after EP001 (MEDIUM): per-provider language list in its query profile and a
  P04 translated-query shape that keeps the English required concepts.
- Partial download: `yt-dlp --download-sections` with `--force-keyframes-at-cuts`. We use `--download-sections` for YouTube
  (p_provider_transfer.mjs:106) but without `--force-keyframes-at-cuts`, so a stream-copied section starts at the previous
  keyframe. Small: P10 trims to the window anyway. Note only.
- Duplicates: canonical URL (tracking params stripped), provider id, SHA-256, folded title + creator + duration + size. We
  also use perceptual fingerprints (W517). Nothing new.

## JeremySNR/Metachlorian (code, haiku_metachlorian.md)
- Search: reciprocal rank fusion (k = 60) of vector, BM25 (SQLite FTS5 with column weights), exact, query-by-example, people,
  terms and quality lists. Fusion of analysers: source weights (VLM 0.75, measured 1.0, zero-shot 0.55), noisy-OR for
  multi-source labels; quality = 0.45 sharpness + 0.25 stability + 0.3 not-severe. LLM refinement in batches of 6 shots, strict
  json_schema, one corrective retry (same pattern as our Gemini malformed re-ask, f5b4a213c).
- The quality formula is the concrete recipe for W708 item 3 (technical shot quality). The rank-fusion search only matters if
  we keep a cross-episode shot index, which the no-local-media rule rules out. Skip.

## Earlier W708 repos at code level
- web-media-getter (webmedia.py, 14 KB): one function per source, one query each, first page only, no rights evidence beyond
  the licence string. Ours is deeper on every axis. Nothing to take.
- AutoBroll, gemini-youtube-automation, youtube-shorts-pipeline: single-provider keyword search, first HD hit, no visual
  check (shorts-pipeline broll.py, AutoBroll pexels_client.py). Our P03-P07 replaced exactly this. Nothing to take beyond W708.
- internet-archive-mcp (client.py): 0.5 s spacing, Retry-After backoff, 1 h memo cache, scrape-API cursor paging. We pace IA
  in provider_rate_limits.json and page advancedsearch; the scrape API (cursor, no 10k cap) only matters for collection-wide
  browsing (W708 idea a). Note only.

## Verdict
No reviewed tool does sourcing or review in a shorter way that keeps our guarantees (per-candidate grades, reuse identity,
rights evidence, record dates). Two methods are worth taking after EP001: multilingual per-provider queries (new) and the
Metachlorian quality formula for W708 item 3. Nothing is installed.
