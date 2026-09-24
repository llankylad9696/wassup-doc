# W36-FIT — genre-fit audit

Audit basis: branch codex/astra, HEAD 85ef4ceb5a665261b1489805dec5831266813d45. The live packet revision matched HEAD. The working tree already contained W34-SOT changes to domain_strategies.json, youtube_transformative_policy.json, provider_clients.mjs, face_check.mjs and an untracked sot_plan.mjs; those are treated as in-flight evidence and were not edited. The audited source/config paths did not change between a6c4189 and this final HEAD. This audit wrote only this report and its JSON companion. No tests, providers, stage scripts or state mutation were run.

## Findings

The leakage is mostly in enforcement and format ownership. Per-niche values are already present for media hold, look, YouTube and SOT, but several downstream consumers still enforce Grocery defaults. The current non-Grocery portability test is offline S06/S07/S09 mapper coverage; it does not exercise source acquisition, reviewer gates, recovery or an episode render.

| Rank | Class | Finding and impact | Current evidence |
|---:|:---:|---|---|
| 1 | C | Global storyboard shot ranges carry Grocery pacing classes and exact product/label bands. The author fits spans to this table and the validator enforces it, so long-hold engineering, earth-science and ambient shots can be split or relabeled to satisfy a Grocery envelope. | build/config/storyboard_intelligence.json:28-39; build/tools/author_storyboard_draft.mjs:298; build/tools/storyboard.mjs:231-234 |
| 2 | D | FORMAT_DNA and the generator encode a Grocery countdown grammar: avoid list, rank card, exact product, safe-picks turn and shelf-rule close. New documentary channels inherit these scene expectations unless format archetypes own them. | production/FORMAT_DNA.json:16-46; build/gen.mjs:2345-2346 |
| 3 | C | Every drafted beat receives a global hard-cut transition. The sampled archival lane was 85% dissolves; explainer and Grocery lanes were hard-cut-heavy. | build/config/documentary_profile.json:34; build/tools/author_storyboard_draft.mjs:71,406; research/niche_evidence/niche_evidence.json:55-56,126-128 |
| 4 | C | true-crime resolves to generic despite a true_crime style profile, so it lacks a distinct source, SOT, evidence and pacing policy. | build/config/domain_strategies.json:2708; build/style_profiles/true_crime.json:92-120 |
| 5 | C | YouTube selection can resolve 15s/18s per-strategy excerpts, but review.mjs and the reviewer prompt still enforce 9s. This narrows non-Grocery profiles back to Grocery’s value. | build/tools/lib/review.mjs:301; build/tools/llm_review_media.mjs:2052; build/config/domain_strategies.json per-strategy profiles |
| 6 | C | The final downloaded-clip face gate reads global 0.10 and does not apply the selected purpose’s per-channel face allowance. It can reject a scientist, historian or public-record SOT after discovery accepted it. | build/tools/fetch_history_media.mjs:135-156,1720-1724; build/tools/lib/face_check.mjs:66-103 |
| 7 | C | S07 and briefing prefer FORMAT_DNA.referenceClass over channel_profile.format. A channel can declare an engineering documentary while briefing still says Grocery. | engine/adapters/mappers/S07.mjs:24-34; build/tools/briefing.mjs:119-125; production/FORMAT_DNA.json:5 |
| 8 | D | Shared entity inventory appends a Grocery-specific subject-review YouTube query to every entity, based on the Wonder Bread manual workflow. Documentary lanes need entity-type and evidence-purpose query templates. | build/tools/fetch_entity_inventory.mjs:130-135 |
| 9 | C | The storyboard gate demands 1–4 hero moments every five minutes, a Grocery rhythm imposed on calm 2–3.5h ambient films. | build/config/storyboard_intelligence.json:23; build/tools/storyboard.mjs:278 |
| 10 | C | Visual fatigue gates cap a class at six consecutive entries and 70% of runtime, preventing intentionally scene-led ambient work and constraining archive/film-led documentaries. | build/config/storyboard_intelligence.json:21-22; build/tools/storyboard.mjs:292 |
| 11 | C | Same-asset reuse is globally one use, with only two callbacks and a 60s gap. This blocks reviewed looping scenery and evidence revisited at a new narrative point. | build/config/storyboard_intelligence.json:18-20; build/tools/storyboard.mjs:293 |
| 12 | C | Retention advisory assumes a 15s hook, 60s dead zone/payoff, 180s loop distance and early CTA floor. Ambient and evidence-led channels need different review windows; no own-channel retention data exists. | build/config/retention_policy.json:4-13; research/niche_evidence/niche_evidence.json:180 |
| 13 | C | Chapter restart guidance is fixed at 180s despite the rule against injecting pattern interrupts to meet a timer. | build/config/creative_contract_defaults.json:4-5; build/tools/lib/creative_director.mjs:289 |
| 14 | C | Spatial beats are capped at 3 per five minutes with 45s same-mode spacing. Engineering/science explainers need more factual maps/data; ambient needs fewer. | build/config/spatial_visual_policy.json:18-19; build/tools/lib/spatial_visuals.mjs:97 |
| 15 | C | Initial semantic-review budget is globally 3 candidates per beat, though the config calls it a Phase-2 cost bootstrap rather than an architectural constant. | build/config/media_review_policy.json:4,9-12 |
| 16 | C | YouTube ranking hardcodes smaller channels and older uploads. Config flags are unused, while provider code applies the sort. Age and subscriber size do not prove rights or relevance. | build/tools/lib/provider_clients.mjs:901-912; build/config/youtube_transformative_policy.json:27-30 |
| 17 | C | YouTube/SOT resolution selects only the domain strategy. The ambient-longform overlay cannot replace the earth-ocean duration, excerpt or audio policy. | build/tools/lib/sot_plan.mjs:20-56; build/tools/lib/domain_strategy.mjs:116-136 |
| 18 | D | Grocery evidence acquisition has a valid specialized registry, but the reusable boundary should be a typed evidence-adapter interface for engineering records, science data, local archives and public court records. | build/config/grocery_evidence_sources.json:3-7; build/tools/research_grocery_evidence_impl.mjs:23-64 |

## Already channel-resolved findings

Class B values are not global leaks, but need calibration as provisional niche envelopes:

- YouTube source duration, excerpt maximum, runtime share, source audio and purpose-aware face rules already sit under domain strategies in the W34 working tree. The global 9s review/prompt and final face gate remain integration gaps; finish those under W34-SOT.
- SOT maximum seconds, runtime share, allowed roles and source tiers are strategy-specific in the W34 working tree. Ambient currently inherits earth-ocean policy because the resolver does not select a format overlay.
- Media-plan holds, ASL, transition palette, caption style, sonic identity, evidence rules and look are profile-controlled. Global storyboard limits still override some values.
- ambient-longform declares 60–180 minutes, a 12s body target, 10s opening target, ASL 8–12, low SFX, continuous ambience and chapter cards. Channel Opportunity notes describe successful 2–3.5h 4K formats. The format sound values serialize into a contract but have no production consumer.
- Canvas is channel-overridable. Current strategy canvases use 1920x1080; set 4K only when source and renderer support it.
- Foley density is selected from the style-profile mix when present, with a global 1–4/min fallback. W35-GROWTH owns current SFX work; keep the fallback out of ambient and other low-density profiles.
- true_crime authored cuts/min and measured visual changes conflict (5–10 vs 22–24 per minute, n=1). Keep unresolved until measurement definitions match.

## Dead or obsolete values

- FORMAT_DNA's measured Grocery cadence and scene-mix targets remain useful as Grocery research, but code search found no runtime consumer for groceryVerdictTargets or sceneMixTargets. The proposed niche mixes in the JSON are provisional starting envelopes, not measured production targets.
- storyboard_intelligence also contains unused minimumShotSec, hardCutShareMinimum, accentTransitionsPerMinuteMaximum, creditedExcerptRuntimeShareMaximum, captionContract and transitionContract values. Wire each to a profile owner or remove the duplicate declaration.
- documentary_profile still carries Grocery runtime, audience age, ranked-card counts, fallback ladders and SFX fields; the author currently reads transitionDefault, while the Grocery media-plan wrapper reads the id.
- YouTube channelPreference flags are unused; the small-channel/old-upload ranking is hardcoded in provider_clients.mjs. Ambient sound settings are serialized into the creative contract but have no production consumer.

## Non-Grocery portability coverage gaps

build/tools/test_channel_portability.mjs prepares two synthetic channels and maps S06, S07 and S09. It checks Grocery vocabulary, provider preferences, look and allocation identity. It does not run production lanes or retrieve/inspect media.

| Lane | Not exercised for a non-Grocery channel | Portability assertion to add |
|---|---|---|
| S01–S05 | No full intake/transcript/script route; W32-R1 is the first full non-Grocery S01–S30 fixture run. | Bind channel, episode, branch, format and source context through each artifact; unknown strategy stays fail-closed. |
| S06 sourcing/evidence | No real entity inventory, provider query, evidence adapter, source-rights review or entity-type YouTube query. | Mock every niche query family; prove no Grocery query, source-family substitution or named-entity misrepresentation. |
| S07 briefing | Fixture uses a generic FORMAT_DNA placeholder; it does not prove channel_profile.format wins a Grocery referenceClass fallback. | With no briefing ack, assert profile format controls policy; explicit unknown format/domain refuses. |
| S08–S18 media/review | No acquisition, materialization, independent review, S15 typed recovery, global assignment, final selection or hash-bound S18 census. | Resolve review/recovery policy per niche; assert residual is an authorized subset, identities stay bound and coverage is gap-free. |
| YouTube/SOT | No adapter dispatch or downloaded clip check; the policy test does not prove 15/18s survives review and final face validation. | Provider-free fixtures for source duration, purpose-aware face, excerpt length, audio mode, SOT roles/share and policy identity end-to-end. |
| S19–S20 sound | No per-channel music/SFX/ambience plan or evaluated source audio. | Assert ambient ambience is materialized/mixed and each other profile keeps its sonic identity and SOT limits. |
| S21–S24 story/render | No profile timing, transition, caption density, treatment, geometry, S23 composition or S24 audits. | Validate archive dissolves, engineering map/evidence beats, ambient long holds, profile captions and no Grocery cards. |
| S25–S30 QA/delivery | No guarded assembly, S27 frame review, S28 current MP4 check, S29 delivery or S30 close. | Bind QA, audio, metadata, run/map and final-file hashes to channel profile; close without reset. |
| Packaging | Title formula, thumbnail concepts and metadata lack non-Grocery end-to-end assertions. | For each niche brief, assert title promise and thumbnail concept use that niche’s evidence; reject default rank/product/safe-pick language. |

## Bounded follow-up plan

The packet already queues W37-ADAPT after W32-R1, W35-GROWTH, W24-B and W36-FIT. Keep that order as the integration owner; it is queued, not active yet. Split implementation into bounded path-owned work orders:

1. Adaptive pacing/composition — own build/config/storyboard_intelligence.json, build/tools/author_storyboard_draft.mjs, build/tools/storyboard.mjs and transition dispatch in build/gen.mjs. Resolve pacing classes and transition mix through channel/format profiles, including ambient holds and archival dissolves. Tests: parameterized Grocery/engineering/earth/ambient/local-history/military/crime storyboards; preserve Grocery and let ambient/archive pass without fabricated hero beats.

2. Format and briefing — own production/FORMAT_DNA.json, build/config/documentary_profile.json, S07/briefing resolvers and build/gen.mjs. Replace listicle-only grammar with registered documentary archetypes and make selected channel format authoritative. Tests: no-ack S07 precedence, one fixture per archetype, and reject Grocery-only cards on other profiles.

3. Evidence adapters — own fetch_entity_inventory.mjs, the domain source registry and Grocery compatibility adapter. Put review/ad queries behind Grocery; route by entity type, evidence purpose and niche; retain exact source identity. Tests: mock query matrix for seven niches; assert no cross-call to Grocery endpoints or use of generic web media as factual proof.

4. Remaining editorial policy — own spatial cadence and media-review policy after W35-GROWTH settles retention/thumbnail/SFX ownership. Add per-niche values without changing shared factual or rights floors. Tests: resolve each niche policy, prove budget tuning does not weaken review identity/floors, and confirm advisory retention never blocks delivery.

5. Portability proof — own test_channel_portability and fixtures after W32-R1. Extend coverage beyond S06/S07/S09 to acquisition, review/recovery, S19–S30, title/thumbnail and metadata identities. W32-R1 remains first full-run evidence; fixtures alone are not production proof.

Known in-flight scope retained without replanning: W34-SOT (YouTube/SOT), W35-GROWTH (retention/thumbnails/SFX), W24-B (treatments), W32-R1 (first non-Grocery S01–S30 fixture). Niche observations are starting evidence only: archival, true-crime and explainer n=1; Grocery n=2; no own-channel retention. Keep proposed numeric envelopes provisional pending frame-diff and published-channel evidence.

Class counts: A universal 2; B genre-sensitive and already channel/profile-resolved 7; C genre-sensitive but global 16; D Grocery-only feature to generalize 3; E dead/obsolete 5. Total: 33 rows.
