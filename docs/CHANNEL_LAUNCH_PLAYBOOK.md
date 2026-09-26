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
- **Creative routing** — Claude Opus 5.5 owns storyboard, media/audio-plan, final creative verdict, and title/thumbnail concepts; Luna/Codex binds those decisions to schemas, census ids, and implementation, with no silent creative fallback.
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
8. **Channel standards evidence pack**: collect the winner analysis, edit DNA, causal weakness-to-treatment
   "beat them" items, packaging rules and comment rules here. After Phase 2 has established the channel's
   identity/audience and measured full-read voice pace, finalize the versioned standards before the first S06
   script with `npm.cmd run channel:standards -- --channel <slug>`. Review
   `research/channels/<slug>/channel_standards.json`: every threshold has winner p25/median/p75 or an explicit
   not_measured marker, a target, hard floor/ceiling, allowed episode variation band and hash-bound provenance.
   Keep each "beat them" row causal: name the observed weakness, the specific craft answer (tracked annotation,
   parallax still, real route map, sourced evidence card or labeled 3D cutaway), and the measurable bar.

## Phase 2 — Channel identity
9. Name: many creative, memorable options; verify handle free (`youtube.com/@handle` 404) and no same-name
   channel (yt-dlp `ytsearch`); **the user chooses**.
10. Positioning, pillars, tone of voice, audience persona (age band, region weighting for RPM, knowledge
   level, reading speed, visual sensitivity — these drive the adaptive contract).
11. `channel_profile.json` (schema-validated), YouTube metadata (description, keywords, playlists, schedule,
    description template with sources/credits + AI disclosure, pinned comment, end screens), visual identity
    (palette, type, avatar/banner prompts), 10-video slate.
12. **Voice**: the user supplies the AI33 voice id; **never pick one**. Calibrate it once (≈300 words,
    `plan/tools/voice_calibrate.mjs`) → measured WPM drives every word-count target.
13. Create the channel project: `npm.cmd run channel:init -- --channel <slug> --name "<Name>"
    --domain <strategy>` (worktree `..\channels\<slug>`, branch `channel/<slug>`); engine updates flow via
    the tagged release train below.

### Channel-owned HyperFrames catalog policy

The shared engine refreshes the complete pinned HyperFrames catalog daily. A channel launch sets
`catalogPolicy` in its `build/intelligence/channel_profile.json`: `allowCategories` establishes the
eligible category set (`["*"]` keeps every category in consideration), `avoidCategories` and
`avoidItems` record channel-specific exclusions, `preferItems` influences ranking, and `notes`
explains the channel rationale. These fields guide storyboard choice; they do not remove items from
the shared index. At every video storyboard, the Opus author receives integrated treatments first
and the remaining catalog items as well, ranked for the current topic, beat, standards, and variation
history. Every selected item needs a beat-level reason and binder verification before use.

For Titanic Works, the channel-owned source values live in
`research/channels/engineering-megaprojects/identity/channel_profile.json`; copy the approved
`catalogPolicy` into the initialized channel's `build/intelligence/channel_profile.json` when
launching that identity. The policy allows all categories, avoids `product / UI showcase` and
`video template`, lists glitch/RGB/chromatic/whip-pan item IDs in `avoidItems`, and prefers the W69
integrated source-aware set. `channel_init` deliberately starts every new channel with an allow-all,
empty-avoid/empty-preference policy; it does not impose Titanic Works values on other channels.
Reassess suitability per channel, niche, and video rather than carrying this policy into the engine
as a universal catalog ban.

## Engine releases and channel continuation

1. In the engine checkout, run `npm.cmd run engine:release` from a clean committed tree. It runs the
   change-targeted tests first, then the protected critical and all suites. Five stress rounds run
   only when the declared supervisor/concurrency/lease/journal paths changed since the previous
   release; the initial release runs the baseline stress set.
2. Review and commit `build/releases/<engineTreeHash>.json`, then run the annotated-tag command printed
   by the release tool. The report binds protected-file hashes, the engine-owned tree hash, source
   commit provenance, and suite results.
3. Sync the channel with
   `npm.cmd run channel:sync -- --channel <slug> --release <tag-or-engineTreeHash>`. Unreleased engine
   heads are refused unless `--unreleased` is used for an explicit diagnostic. Runtime state such as
   journals, cursors, intake, preflight results, jobs, reservations, completion records, provider
   catalogs and watch outputs remains local to the channel and is removed from its Git index during
   sync. Channel-owned profiles and identity files must be committed before syncing.
4. If the release changed protected engine files, adopt its existing evidence with
   `PRODUCTION_AGENT=agent npm.cmd run mode -- --adopt-release --episode EPxxx`. This requires the
   active delegation's `protected-gate-repin` capability, the release tag merged into the channel,
   the same engine-tree hash, and matching protected hashes. It reuses the release suites. When no
   protected file drifted, adoption records that the current baseline already covers the release and
   makes no redundant pin.
5. Lanes can run impacted tests with `npm.cmd run test:affected -- --base <ref>`. Imports build the
   dependency map; `build/config/affected_tests.json` declares filesystem reads, tool entrypoints and
   any other non-import relationships.

## Phase 3 — Every episode
14. **Topic**: scored for demand (vidIQ keywords), competition gap (recent small-channel outliers), story
    strength, evergreen, risk, and **visual availability in our sources** (PD archives first).
15. **Dossier** (Luna): primary sources first; claim ledger with FULL verbatim supporting passages + locators;
    disputed/unverifiable never upgraded; story texture (people, place, stakes), media leads with rights
    basis, SOT candidates only with verified rights, sensitivity notes.
16. **Script** (Sol draft → Sol self-critique → Opus director notes → Sol rewrite → Opus final polish):
    - matches the channel's winning structure (hook anatomy, first mechanism payoff by the channel p50,
      re-hooks at the measured cadence, section plan, ending + next-video tease);
    - awe/stakes first, people and texture, no meta-caveats (precision lives in the wording);
    - **numbers as words — HARD RULE**: no digits or symbols in spoken text (on-screen text may use numerals);
    - only verified claims, tagged; word count = target minutes × the voice's measured WPM.
16b. **Availability pass BEFORE the voice read** (user 2026-09-25): the script draft marks candidate original-audio
    (SOT) moments and visual needs; a sourcing lane searches public-domain SOT (newsreels, federal/agency
    video, hearings) and key visuals and clears rights; the script is revised to what is actually available
    (real lead-ins to real clips); only then is the voice read. Length is judged on the WHOLE projected
    timeline — narration + SOT + deliberate holds (reveals, chapter turns, after big numbers) — never on
    narration alone.
17. **Voice workflow**: one full read with `with_transcript=true` (word timings) → cut at sentence boundaries
    around media and SOT gaps; re-read only edited paragraphs. Pronunciation dictionary for hard names.
    Length: close to target (slightly under/over) is fine and never disqualifies a read; only a read that is
    well off gets fixed — by generating small insert/replacement sections spliced at sentence boundaries via
    word timings, never a full re-read. Full reads run faster than short calibration samples (Video 1: 158 vs
    139.9 wpm) — set word targets from full reads.
18. **Visuals**: follow the adaptive contract (per-section pacing, transition ceilings, family variety caps,
    source-class budgets) and the "beat them" doctrine; archival > stock > designed > generated; rights at fetch.
19. **Packaging**: title from winning formulas (score with vidIQ), three thumbnail concepts for YouTube
    "Test & compare", chapters, description with sources.
20. **Standards gates**: S06 writes a script preflight and checks hook/promise, first mechanism timing, re-hook
    spacing, loop closure, section/sentence pace, measured voice WPM, spoken numerals and verified claims.
    Media planning and storyboard lock enforce source/family budgets, per-section cut and shot bands, chart/map
    evidence bars and reconstruction labels. After independent frame review, S27 writes
    videos/EP###/standards_audit.json with per-section rubric, similarity/variation/drift checks and input
    hashes; delivery requires that PASS report and rechecks the final thumbnail package and chapters.

## Phase 4 — After posting (the loop never stops)
21. **Retention graphs** per video → `retention:learn` (W35) → channel learned profile (advisories after ≥5
    videos); the formula changes only when this data demands it.
22. **Our own comments** (and continued competitor comments) → `comments:learn` (W50) → topics, fixes,
    corrections, pinned-comment replies.
23. **Competitor watch** monthly: new outliers, format shifts, updated EDIT_DNA and "beat them" list.
24. Record every lesson here.
25. **Standards proposals**: retention and comment learning write proposal-only, sample-counted changes when
    measured evidence maps to a current standard. Review build/channels/<slug>/standards_update_proposal.*.json;
    apply with `npm.cmd run channel:standards -- --channel <slug> --proposal <path>` only after the retention/comment minimum
    sample gate, or with an exact-hash director decision. Each application creates version n+1, records
    before/after targets and evidence, and archives the previous version under standards_history/.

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

**Third-party clips (every channel)**
- Make a per-clip use decision from the actual edit, keep a source URL and source interval, and reject clips
  that fail the editorial, rights, privacy, or music checks. Show a small one-line source credit on screen
  and list each used clip under “Sources & credits” with its source and our video timestamp.
- Save the per-clip decision, source evidence, narration quote and fair-use factors where applicable in the
  delivery dispute packet. Attribution identifies a source; it never grants permission or establishes fair use.

- **Fonts (user 2026-09-25):** Google Fonts are fully approved for all videos, thumbnails and branding, and encouraged when they improve the result. Pick families per channel brand, cache the chosen files in the project (`fonts/`) so renders are deterministic, and record family/version/license (OFL/Apache) in the channel brand docs. Authority: .codex/overhaul-prep/OPUS_AUTHORITY_AMENDMENT_20260925_GOOGLEFONTS_f5692e0.json.

- **Final script after edits (user 2026-09-26):** inserts/cuts are fine, but the FINAL script is always re-evaluated as a whole — every channel-standards hard gate and variation band, the niche retention methods (hook anatomy, re-hooks within the gap limit, open loops opened and closed, payoff timing, ending tease), and a full Opus read-through for sense, flow and seams before any voice work.

- **Script must equal the voice (2026-09-26 lesson):** Video 1's engine script had drifted from the recorded narration (annotated script rebuilt after the voice was recorded). The script used by the engine must be derived from what was actually voiced; intake/S05 should verify script-vs-transcript token alignment (≥ 98% after ASR formatting normalisation) and fail with the differing passages. Queued as an engine check.

- **Changing an in-flight job (2026-09-26 lesson):** give a running job new narration, script or structure only through `publish_job_revision.mjs` (production/inbox/<jobId>.rev-<n>/). Never edit job files by hand. The supervisor adopts the revision under its lease and re-runs only the stages whose inputs changed. A director may declare `hook.promiseBindsTo: "title"` when the promise lives in the title rather than the narration. Job folders are named by the manifest jobId; one job split across two folder names broke several lookups.
- **Shipping engine fixes mid-run:** `bash plan/tools/ship_release.sh <slug> <EP>` releases, tags, syncs, adopts and restarts. Each release is pinned to the commit it tested, so further engine commits can land while it runs. Use `--restart-only` after publishing a job revision.
- **Job folders are resolved, never joined (2026-09-26 lesson):** a job's folder name may differ from its jobId (Video 1: folder `titanic-works-v1`, jobId `titanic-works-v1-hoover-dam`). Every jobId → folder lookup goes through `build/tools/lib/job_store.mjs` (`jobStoreDirectory`, `jobDirectoryForEpisode`, `jobStructureFile`). A raw `production/jobs/<jobId>` join crashed the S06 author step and silently skipped the director structure in the fingerprint and script validator.
- **A failed step must say why:** workflow step failures record their real cause on the work order. A bare "workflow step exited before durable completion" means a diagnostics gap; fix the gap, then fix the cause. A step that used up its attempts on a defect gets one fresh attempt budget when the next engine release is adopted. Do not hand-edit work orders.
