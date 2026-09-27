# Adaptive production contract

The creative director resolves one hash-bound `adaptiveContract` inside `build/creative_contract.json`. Values are section-specific (`coldOpen`, `hook`, `build`, `body`, `climax`, `finale`); consumers use that object and report its hash. `build/tools/lib/section_boundaries.mjs` is the shared mapping from episode time, explicit section timing, and beat labels into those six names.

## Resolution order

The base value is selected from the most specific available source, in this order:

1. Project or episode `adaptiveContract.sections` override.
2. Channel `adaptiveContract.sections` override.
3. This channel's competitor EDIT_DNA distribution, blended into measured pacing only.
4. Weighted mix of the channel's registered style profiles.
5. Resolved niche/domain strategy and its format overlay.
6. Global defaults for fields still absent.

Audience is an explicit modifier pass over that resolved base, followed by hard safety ceilings. It does not replace authored overrides. Every leaf records its source and, when modified, its base provenance and bounded audience effect. The resolved object also stores hashes for its source policies; a consumer rejects a creative contract whose content hash or source hashes are stale.

EDIT_DNA contributes only per-section cuts-per-minute ranges when the sample contains at least one studied video. Its blend weight is `min(0.65, videosStudied / (videosStudied + 4) * confidence)`. Confidence defaults to `min(1, videosStudied / 5)`. The measured p25/p75 values blend with the style-mix range; a query or metadata row without a measured distribution contributes nothing.

Style profile numeric values blend by normalized profile weights. Categorical values come from the highest-weight profile. Domain and format data fill niche grammar and constraints before a more specific profile mix. The domain strategy id must be registered; unknown ids fail closed.

## Contract domains

Every section carries visual cut-rate ranges, shot length range, interrupt interval, transition kinds/intensity/density, per-family treatment caps and spacing, heavy-treatment density, source-class mix budgets, and literal-versus-contextual visual limits. Treatment families group related IDs, so map locator, route, choropleth, and globe treatments consume the same family allowance. Candidates that fail a family cap, episode share, or spacing rule are returned as typed findings. Eligible candidates rotate toward the least recently used family.

Audio values include VO-over-bed margin; ambience level and density; score presence and intensity; total SFX, stinger, riser, and whoosh density; SFX spacing; and SOT runtime share and lead-in/out gaps. Existing W35 and mixing safety limits remain ceilings. Music, ambience, SFX placement, final mixing QA, and per-section QA read the same section value.

Voice values include WPM range, pause scaling, sentence word ceiling, presence-EQ target, and de-ess strength. Text values include minimum read time, reading WPM, minimum 1080p type size, words per card, contrast ratio, safe margins, and full-caption preference. SOT and phone-call captions are mandatory where the contract says so. The storyboard lock fails when visible text lacks verifiable size or bounds.

Hook values include cold-open and first-payoff time ceilings, allowed hook devices, and SOT cold-open eligibility. The beat-level `actionRequired` and `actionScoreFloor` fields are the only source of action-score floors. No universal action or audience-fit score floor exists.

Source mix and literalness are enforced against timed media coverage per section and episode. Evidence-bearing factual beats may not substitute contextual/metaphorical imagery when the niche contract requires literal visuals. Mobile font and safe-margin checks are hard findings.

## Initial registered envelopes

The values below are resolved synthetic fixture outputs for each channel's **hook** section. Senior uses age 65-85, slow reading, high visual sensitivity, beginner knowledge, and a 70/30 senior-listicle/explainer profile mix. The other three use their dominant style profile with no added audience override. Every section persists its own values.

| Fixture | Hook cuts/min | Transition ceiling / max per min | Ambience / VO margin | Voice WPM | Text read seconds | SFX/min ceiling | Cold open / payoff max |
|---|---:|---|---:|---:|---:|---:|---:|
| Senior explainer | 9.7-12 | dissolve / 0.72 | -40.8 / 17.4 dB | 110-131 | 4.82 s | 0.55 | 9 / 34.9 s |
| True crime | 22.4-30 | whip / 2 | -33 / 13 dB | 128-150 | 2.7 s | 0.8 | 10 / 45 s |
| Sleep documentary | 2-4 | dissolve / 0.25 | -27 / 10 dB | 92-118 | 4.2 s | 0.2 | 30 / 240 s |
| Engineering megaprojects | 15.68-26.88 | push / 1 | -32 / 13 dB | 132-158 | 2.8 s | 1.2 | 12 / 60 s |

Audience adjustments and section factors are reflected in each `adaptiveContract.values.sections.*` object. The fixtures assert distinct values and provenance across all six sections. Senior audience age 60+ slows voice/text, reduces cuts and ambience, and raises VO margin; high visual sensitivity caps transition intensity at dissolve. Sleep presets disallow stingers and allow dissolve-only transitions. True crime may use whip transitions and SOT cold opens.

## Enforcement map

- `creative_director.mjs`: resolve, persist, hash, and reject stale source policies.
- `author_media_plan_generic_impl.mjs`, `storyboard_advisor.mjs`, and `study_competitor.mjs`: shared boundaries and section shot/read pacing.
- `treatment_planner.mjs` and `storyboard.mjs`: family rotation/caps, cut and shot windows, transitions, source mix, literalness, text, captions, and per-beat action requirements.
- `author_music_plan.mjs`, `ambience_planner.mjs`, `sfx_autoplace.mjs`, `mix_final_audio.mjs`, and `audio_qa.mjs`: per-section score, ambience, SFX and VO dominance decisions.
- `tts_ai33.mjs`: adaptive narration rate, sentence ceiling, pause scaling, and recorded clarity-processing targets. Synthesis itself remains behind the existing production gate and provider authorization.

The global policy files may retain mechanical ceilings for safety and backward-compatible validators. They are not a second source of creative limits; the creative contract's section values are the operating limits, further restricted by hard safety ceilings.

## Deliberately unconverted W36 findings

See the W37 final report for exact remaining W36 class C/D owners outside the permitted path list, including fetch/review source eligibility, S07 format selection, source query specialization, provider ranking, and separate spatial/review-budget owners. Those values must move when their owning consumer files are authorized; adding unused numbers to this contract would not enforce them.
