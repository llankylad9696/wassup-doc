# Professional plan (standing, all accounts) - adopted 2026-10-19

Authority: DECISIONS row "Professional plan and deeper-version charter (2026-10-19)". User verbatim: "okay do all the
recommendations as the plan going forward even between accounts" and "this applies to the full project and overall project
goals. That and what you said above must be implemented do your full recommendation and the points above as you so deem along
with the answer to the above prompt". Every director session reads this file after DECISIONS.md and before choosing work.

## 1. Charter: the deeper version of the project goal
Goal: an unattended engine that makes documentary videos, for any channel and niche, that audiences choose, watch to the end and
trust, that YouTube treats as original monetisable work, and that never repeats a template.

What a top professional does that was not asked for
- Defines success by audience outcomes (retention curve, click-through rate, average view duration, returning viewers, RPM),
  per channel, against measured competitor benchmarks; "the pipeline completed" is never the success measure.
- Treats platform policy and rights as design constraints applied at selection time, not as an end-of-line check.
- Keeps a reference set of the niche's best videos and grades our output against it blind.
- Runs small, measured experiments (hooks, thumbnails, titles, pacing) and keeps what wins.
- Keeps a risk register (policy, copyright, monetisation, provider outage, data loss) with owners and a tested recovery.

Rawest material to start from (instead of digested summaries)
- Primary sources: archival catalogue records and the original files (NARA, LOC incl. Chronicling America pages with OCR/word
  coordinates, DPLA, Commons, Internet Archive), original documents and newspapers, government reports.
- The rendered video itself: frames and audio watched end to end, not stage reports.
- Raw platform data: per-second audience retention (YouTube Analytics audienceWatchRatio), impressions/CTR, traffic sources,
  comments, Content ID claim records.
- Competitor videos as raw media: frames, shot boundaries, transcripts, on-screen text, thumbnails, titles - measured, not
  described.
- Raw runtime evidence: provider responses, query/candidate ledgers, checkpoints, timings and costs, not summaries.
- The official policy pages (YouTube Partner Program, synthetic-content disclosure, Community Guidelines, advertiser-friendly
  guidelines, Content ID, audience setting), quoted with retrieval dates (plan/orders/W686a/facts.md).

Methods and tools
- Competitor decomposition: shot detection (PySceneDetect/ffmpeg scene scores), ASR transcripts with word timings, OCR of
  on-screen text, cut-rate / B-roll / text-density / hook-structure metrics per minute.
- Retention analysis aligned to our beat timeline: map every drop and rewatch to the beat, treatment, line and audio on screen.
- Blind pairwise review: our segment vs a reference segment, rubric-scored, with agreement measured across raters.
- Fact verification: claim extraction, two independent primary sources per load-bearing claim, citation ledger.
- Rights: item-level rights evidence, licence ledger, credit text per used asset, fair-use four-factor records.
- Engineering: frozen designs, lane pre-checks before every collect, a golden end-to-end smoke episode with recorded provider
  responses on every ship, record/replay, per-stage SLOs and cost accounting, alerts, off-site backups.
- Experiments: YouTube Test & Compare for thumbnails/titles; hook variants measured on 30-second retention.

What, other than the director or the user, shows the result is right
- Audience data: retention, CTR, average view duration and returning viewers vs the channel's own baseline and the competitor
  benchmark.
- YouTube itself: Partner Program acceptance and continued monetisation, zero copyright strikes, Content ID outcome, no
  limited-ads (yellow icon) on delivery, Test & Compare winners.
- Independent blind raters from the target audience comparing our segments with reference segments.
- The primary sources: every on-screen claim and highlight traceable to its document.
- Deterministic measurements computed by tools (cut rate, real-footage share, excerpt lengths, originality ratios), not LLM opinion.

The rewritten request (the user's prompt, deepened, as the standing brief)
"Run this project the way a top documentary showrunner, YouTube channel operator and pipeline engineer would together. Start from
raw material - primary sources, the rendered frames, raw platform analytics, competitor videos decomposed shot by shot, raw provider
responses and the official policy pages - not from summaries. Use measured methods: shot and transcript decomposition, retention
curves aligned to our beats, blind pairwise review against the niche's best videos, two-source fact checks, item-level rights
ledgers, golden end-to-end tests and per-stage cost/time accounting. Treat YouTube policy, rights and channel identity as hard
constraints applied when choosing every asset, so a violation cannot be produced. Prove each result with evidence that does not
depend on you or me: audience retention and CTR against benchmarks, YouTube's own monetisation and copyright outcomes, blind
audience raters, the primary sources and deterministic measurements. Tell me what a professional would add that I did not ask for,
and do it."

## 2. Workstreams (ordered; EP001 first, then join the rest)
EP001-critical (before ship #10 / publish):
- A. Sourcing loop W680-W684 (in progress) and W684 pre-check fixes.
- B. Rights and credits W687: unrestricted NARA usable, P12 accepts every P05 basis, creator/audio/map credits in the description.
- C. YouTube compliance by construction (W688, design from W686a/b facts): per-channel platform-compliance profile, hard-wired at
  P01-P03 (script/plan), P07 (allocation: max continuous third-party run, narration coverage, original/designed share, per-source
  caps), P10/P11 (excerpt windows), P12 (synthetic-content disclosure flag + description line, audience setting, title/thumbnail
  truthfulness, first-30-second advertiser suitability, graphic/sensitive content handling), and a cross-episode template-similarity
  limit per channel. Applies to every channel, episode and video from creation.
- D. Pre-publish copyright risk check: per-clip risk list (Content ID-prone sources, music) and the fair-use packet; private upload
  check once upload automation exists.
- E. Off-site backup: done as a private release bundle (2026-10-19); add a guard refusing blobs over 50 MB and push when history allows.
After EP001 ships (built in parallel lanes now, joined after EP001):
- F. Connection audit closure (W685a-e GAP TABLES): every DISABLED/HALF-WIRED/UNREACHABLE/ORPHAN item connected or removed; P07
  selection synchronised with P11 allowlists; channel strategies consumed; library selectable per channel/episode.
- G. Documents: LOC/Chronicling America newspapers (allowed), page OCR/word coordinates, phrase location, highlight timed to the
  spoken word (asr_timing), magnifier/loupe treatment, document callouts.
- H. Analytics feedback loop: YouTube Analytics retention/CTR per video mapped to beats; feeds scripts, pacing, treatments, packaging.
- I. Upload and scheduling automation (YouTube Data API: video, chapters, captions, thumbnail, synthetic disclosure, audience),
  topic pipeline from competitor outliers.
- J. Alerts: unattended stall/failure notifications to the user's phone.
- K. Per-episode cost and wall-clock report.
- L. Multi-language audio tracks.
- M. Golden smoke episode (three beats, P00-P13, recorded providers) on every ship.
- N. Reference set + blind review panel per channel.

## 3. Working rules added by this plan
- Every lane is pre-checked (affected tests on the merged base) before its collect; designs list the downstream tests they change.
- Heavy local work never runs while a collect gate runs (timing tests fail under load).
- Each workstream names its external evidence (section 1) in its design and records it when measured.
- Every order is verified before dispatch: each cited path, symbol and ~line is grepped on HEAD, every caller of a changed
  function is listed (grep the symbol repo-wide), and the cited producer is the one production/EXECUTION_MAP.json runs (2026-10-20:
  W688c/W688d stopped three times on unverified anchors - a fixed-position credit overlay, a delegating P13 file, a legacy CLI).
