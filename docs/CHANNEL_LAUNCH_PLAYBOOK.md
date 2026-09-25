# Channel Launch Playbook (living doctrine)

The standing procedure for launching and running every channel on this engine. Written 2026-09-25 from the
first real launch (Titanic Works, engineering-megaprojects). Update it whenever a launch teaches us something —
this file is the engine's memory of how to launch, not a one-off plan.

## Roles
- **Opus (Claude)** — architect/director: decisions, orders, reviews (pixels, audio, tests), final editorial
  wording. Conserve Opus: no Claude subagents for research or bulk work.
- **Luna 6 (Codex, Fast tier)** — research, analysis, building, fixes (via `plan/tools/lane.sh`).
- **Sol 6 (Codex, standard tier)** — heavy writing: script drafts, self-critique, rewrites.
- **User** — owns the channel name, the narration voice (gives the AI33 voice id), paid spend, uploads.
- Sol + Opus together exist to get the best product: Sol drafts and critiques, Opus sets the bar and signs off.

## Phase 1 — Niche and competitors (before anything is built)
1. **Niche selection** from data (NexLev/vidIQ): faceless, long-form, good RPM, *recently started* channels
   with consistent views; the engine's source strengths decide ties (public-domain archives, maps, 3D, charts).
2. **Competitor set**: 8–15 small/new faceless channels in the niche + 2–3 established leaders for contrast;
   per channel: cadence, median views, outliers, RPM estimate, length, title/thumbnail patterns, voice style.
3. **Winning transcripts**: 8–12 full transcripts of the best recent outliers across the niche's formats.
4. **Structure analysis** (hook anatomy, first-payoff time, sections, WPM, sentence length, re-hook cadence,
   endings) → `summary.json` narration block. **Our scripts match the winning structure and format and keep
   matching it.** Changes to the formula happen only when our own YouTube data (retention graphs, CTR,
   comments) demands them.
5. **Visual analysis** (frame-level, `study_competitor.mjs` EDIT_DNA + frame sampling): cut rates per section,
   shot-type mix, on-screen text, transitions, music/SFX, the first 30 s edit → channel `edit_dna.json`
   (feeds the W37 adaptive contract at EDIT_DNA precedence).
6. **"Beat them" list** — where each competitor is weak (visual, factual, audio, packaging) and exactly what
   we do better, mapped to engine treatments. **It becomes channel doctrine**: every episode is checked
   against it.
   "Beat them" = beat them WHERE THEY ARE WEAK with better craft, not more volume: each item names a
   specific weakness (flat stills, mismatched stock, AI images of real events, no spatial context) and the
   specific answer (depth/parallax stills, subject-tracked in-space annotations, 3D cutaways, real maps,
   evidence cards) with a measurable quality bar.
7. **Comment mining (before launch)**: top comments on competitor videos → topic requests, complaints, praise,
   viewer questions, factual corrections → topic slate + improvement rules.

## Phase 2 — Channel identity
8. Name: many creative, memorable options; verify handle free (`youtube.com/@handle` 404) and no same-name
   channel (yt-dlp `ytsearch`); **the user chooses**.
9. Positioning, pillars, tone of voice, audience persona (age band, region weighting for RPM, knowledge
   level, reading speed, visual sensitivity — these drive the adaptive contract).
10. `channel_profile.json` (schema-validated), YouTube metadata (description, keywords, playlists, schedule,
    description template with sources/credits + AI disclosure, pinned comment, end screens), visual identity
    (palette, type, avatar/banner prompts), 10-video slate.
11. **Voice**: the user supplies the AI33 voice id; **never pick one**. Calibrate it once (≈300 words,
    `plan/tools/voice_calibrate.mjs`) → measured WPM drives every word-count target.
12. Create the channel project: `node build/tools/channel_init.mjs --channel <slug> --name "<Name>"
    --domain <strategy>` (worktree `..\channels\<slug>`, branch `channel/<slug>`); engine updates flow via
    `channel_sync`.

## Phase 3 — Every episode
13. **Topic**: scored for demand (vidIQ keywords), competition gap (recent small-channel outliers), story
    strength, evergreen, risk, and **visual availability in our sources** (PD archives first).
14. **Dossier** (Luna): primary sources first; claim ledger with FULL verbatim supporting passages + locators;
    disputed/unverifiable never upgraded; story texture (people, place, stakes), media leads with rights
    basis, SOT candidates only with verified rights, sensitivity notes.
15. **Script** (Sol draft → Sol self-critique → Opus director notes → Sol rewrite → Opus final polish):
    - matches the channel's winning structure (hook anatomy, first mechanism payoff by the channel p50,
      re-hooks at the measured cadence, section plan, ending + next-video tease);
    - awe/stakes first, people and texture, no meta-caveats (precision lives in the wording);
    - **numbers as words — HARD RULE**: no digits or symbols in spoken text (on-screen text may use numerals);
    - only verified claims, tagged; word count = target minutes × the voice's measured WPM.
15b. **Availability pass BEFORE the voice read** (user 2026-09-25): the script draft marks candidate original-audio
    (SOT) moments and visual needs; a sourcing lane searches public-domain SOT (newsreels, federal/agency
    video, hearings) and key visuals and clears rights; the script is revised to what is actually available
    (real lead-ins to real clips); only then is the voice read. Length is judged on the WHOLE projected
    timeline — narration + SOT + deliberate holds (reveals, chapter turns, after big numbers) — never on
    narration alone.
16. **Voice workflow**: one full read with `with_transcript=true` (word timings) → cut at sentence boundaries
    around media and SOT gaps; re-read only edited paragraphs. Pronunciation dictionary for hard names.
    Length: close to target (slightly under/over) is fine and never disqualifies a read; only a read that is
    well off gets fixed — by generating small insert/replacement sections spliced at sentence boundaries via
    word timings, never a full re-read. Full reads run faster than short calibration samples (Video 1: 158 vs
    139.9 wpm) — set word targets from full reads.
17. **Visuals**: follow the adaptive contract (per-section pacing, transition ceilings, family variety caps,
    source-class budgets) and the "beat them" doctrine; archival > stock > designed > generated; rights at fetch.
18. **Packaging**: title from winning formulas (score with vidIQ), three thumbnail concepts for YouTube
    "Test & compare", chapters, description with sources.

## Phase 4 — After posting (the loop never stops)
19. **Retention graphs** per video → `retention:learn` (W35) → channel learned profile (advisories after ≥5
    videos); the formula changes only when this data demands it.
20. **Our own comments** (and continued competitor comments) → `comments:learn` (W50) → topics, fixes,
    corrections, pinned-comment replies.
21. **Competitor watch** monthly: new outliers, format shifts, updated EDIT_DNA and "beat them" list.
22. Record every lesson here.

## Hard rules collected so far
- Narration numbers/symbols as words. Voice = user's AI33 id. Rights-clean media only; never bypass bot
  protection. No paid spend, uploads or `git push` without the user. Opus conserved; Luna/Sol do the volume.

## Also important — director additions (2026-09-25)
**Monetisation safety (the #1 risk for faceless channels)**
- YouTube's inauthentic / mass-produced / repetitive-content rules are what demonetise faceless channels. Every
  episode needs a real point of view, sourced analysis and a varied structure; never let two episodes read as the
  same template with names swapped (check script similarity against the channel's previous scripts before lock).
- Use YouTube's altered/synthetic-content disclosure whenever generated imagery could be mistaken for real
  footage; the engine records a disclosure per generated asset — surface it at upload.
- Advertiser-friendly content: keep graphic detail out of narration and visuals (tragedy, deaths, disasters are
  told factually and humanely) to protect RPM.

**Before publishing**
- Refresh time-sensitive claims (lake levels, prices, "record" statements, ongoing decisions) on publish day.
- Upload private/unlisted first and wait for YouTube's copyright "Checks" before publishing; fix any claim at
  the source (swap the clip), never argue with a genuine match.
- Final QA: frame review (S27), loudness (−14 LUFS integrated, ≤ −1 dBTP), on-screen spelling, title/thumbnail
  promise actually delivered in the first minute.

**Discovery and packaging**
- Upload accurate captions (SRT from our own word timings) — accessibility, search and non-native viewers.
- Multi-language audio tracks via AI33 dubbing (YouTube supports multiple audio tracks per video) for the
  largest non-English audiences — a large reach/RPM lever once the English format is proven.
- 2–3 Shorts cut from each long video's strongest moments (hook, reveal, stat) pointing to the full video.
- End screens to the next video in a series + playlists built for binge order; pinned comment with a question.
- Publish on a consistent schedule at the audience's peak time (from analytics once available).

**After publishing (first 48 hours and weekly)**
- Watch CTR and average view duration in the first 24–48 h; use Test & compare thumbnails; retitle once if CTR
  is clearly below the channel's baseline.
- Weekly KPI review: impressions, CTR, average view duration / % viewed, returning viewers, subs per 1k views;
  feed retention and comment learnings back (Phase 4).
- Corrections policy: if a factual error is found, pin a correction and fix it in the next episode's process.

**Records**
- Per episode: rights/attribution ledger (credit CC-BY sources in the description), claim ledger, the final
  video + small JSON evidence only (zero local media retention).
