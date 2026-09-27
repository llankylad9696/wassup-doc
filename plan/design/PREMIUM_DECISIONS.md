# Premium and efficiency decisions (director, 2026-09-27)

Inputs: plan/design/PREMIUM_GAP_AUDIT.md (Astra W129, identification only) and plan/design/EFFICIENCY_REVIEW.md (Astra W127). Decision authority is the Opus director per the user's instruction: "you should make final decisions for best way to install and improve also if you have any ideas that maybe even ASTRA didn't consider". Every build lane implements these decisions, not the audit text.

## Premium gaps

| # | Gap (audit ref) | Decision | Design decided | Lane |
|---|---|---|---|---|
| 1 | Delivery profile (P0 #1) | ADOPT | `build/config/delivery_profiles.json`; default `youtube-1080-sdr`: H.264 High, yuv420p, BT.709 tagged, constant 30 fps end to end (reject mixed fps), 16 Mb/s video, AAC-LC 48 kHz 320 kb/s. DIRECTOR ADDITION: also export a 1440p upload master (lanczos upscale of the finished 1080p master, 24 Mb/s) because YouTube serves 1440p+ uploads with its higher-quality codec to all viewers; render cost stays 1080p. Record ffprobe + profile hash in final_media_pass.json. | W131 |
| 2 | Post-concat final QA (P0 #2) + sync integrity (#23) | ADOPT | `audit_final_media.mjs` at S28, fail closed: black frames, freezes, dropped/duplicated frames, AV drift, clipping, asset-reference closure, text overflow at composited pixels. | W131 |
| 3 | Narration QC (P0 #3) | ADOPT | Channel pronunciation lexicon (profile-owned, e.g. Mead, Boulder, Colorado River Compact); ASR proper-noun comparison against the script to flag mispronunciations; voice-chain cleanup (declick, de-ess, breath attenuation, dead-pause trim within the approved timeline); loudness -14 LUFS integrated, -1 dBTP true peak (DIRECTOR). Supplied narration that fails QC goes to typed human review, never silently ships. Voice stays the user-given AI33 id. | W132 |
| 4 | Music comparative audition (P0 #4) | ADOPT | Audition every candidate; candidate-specific rejection reasons; motif/energy plan keyed to chapter turns and hero moments; rights record per cue. Stems where the provider supplies them. | W132 |
| 5 | Captions (P0 #5) + VTT (#19) | ADOPT (modified) | Always ship SRT + VTT built from word timings (2 lines, 42 chars, 15–20 cps, punctuation normalization, overlap checks, accuracy check vs script). Burned-in captions: profile flag, OFF by default for this documentary channel; on-screen key-term emphasis goes through the channel's technical-lower-third instead. | W133 |
| 6 | Colour consistency (P0 #6) | ADOPT | Wire `applyLookGrade` into production after geometry, before composition: per-source normalization, channel LUT at bounded strength, evidence and reconstruction-labelled assets exempt; per-asset LUT/hash provenance. | W134 |
| 7 | B-roll near-duplicates, watermarks, resolution (P0 #7) + evidence visual truth (#21) | ADOPT | Perceptual hash + embedding similarity across the episode; watermark/logo detector with crop/reject policy; effective-resolution floor; local upscaling only for stills below the floor and never for evidence; claim-to-evidence-on-screen timing check. | W134 |
| 8 | Maps, routes, 3D, charts (P0 #8) | ADOPT | Repair and re-fixture map-locator/map-route; promote only after route geometry, label collision, attribution and mobile legibility QA. Domain-scene budget at S21 (first named place locator within 30 s; route claims bind endpoints; charts must change information within their hold). | W135 |
| 9 | Retention and pacing hard gates (P0 #9) + hero moments (#14) + anti-template (#22) | ADOPT (scoped) | Only measurable thresholds become hard gates: channel hook/re-hook/payoff (S06, already partly), cuts/min, shot-length bands, treatment-family rotation, evidence refresh cadence computed on the locked timeline (S21/S24). Hero-moment contract: each payoff beat gets an earned treatment + audio accent. Text-style heuristics stay advisory. | W135 |
| 10 | Ambience/room tone (#10) + SFX transition language (#11) + seam quality (#20) | ADOPT | Room tone bed under narration; semantic SFX on authored seams only, density-capped; seam QA verifies each transition has an authored reason and audio support. | W132 (audio) / W135 (seam QA) |
| 11 | Typography, lower thirds, brand components (#13) | ADOPT | Brand component library from BRAND_SYSTEM.md tokens (lower third, title card, source card, chapter card); semantic layout QA at composited pixels. | W135 |
| 12 | Chapters, end screen, cards (#15), thumbnails (#16), SEO (#17), rights packet (#18) | ADOPT (thumbnails/titles per USER DECISION below) | Packaging lane: valid YouTube chapters (first at 0:00, min 10 s), end-screen safe zone reserved in the last 20 s, cards plan; 3 thumbnail concepts built from the episode's own hero frames/cutouts plus gpt-image-2.5-flare/gpt-image-2 only when generation is needed; description/tags/hashtags/locale; rights and attribution packet. | W133 |
| 13 | Still-image treatment extension (#12) | DONE | W128 (S18 cutout/depth/parallax) integrating now. | W130 |
| 14 | Audio description / alternate versions (#19 remainder) | DEFER | Low viewer impact for this format; revisit after launch. | — |
| 15 | Production feedback loop (#24) | DEFER | Needs >= 5 published episodes with analytics exports. | — |
| D1 | DIRECTOR: cold-open visual budget | ADOPT | The first 30 s must carry a hero visual, a moving treatment and a stakes reveal; checked at S21. | W135 |
| D2 | DIRECTOR: final watch-through semantic QA | ADOPT | S27 semantic QA must run on the final assembled file (sampled segments) so narration/visual mismatch is caught after concat, not only per chapter. | W131 |

## Efficiency decisions (from EFFICIENCY_REVIEW.md ranks)

| Rank | Change | Decision | Lane |
|---|---|---|---|
| 1 | One canonical test plan shared by preship/affected/critical/all | ADOPT | W136 |
| 2 | Input-closure cache + fail-closed hotfix admission (2–5 min eligible fixes) | ADOPT | W136 |
| 3 | P7 audio preparation in parallel with P5/P6 | ADOPT | W136 |
| 4 | S06 step-level invalidation | ADOPT | W136 |
| 5 | Separate git-heavy and GPU fixture lanes in the release | ADOPT | W136 |
| 7 | Batch fixes; probe candidate before full release | ADOPT (already the operating rule) | — |
| 8 | Stream S12–S14 shards | ADOPT with DIRECTOR addition: S12 adaptive search depth (stop per item once its coverage floor and diversity are met instead of always 80 candidates) and per-provider concurrency caps from provider_rate_limits instead of a global 6 (live Video 1 measured 48 items / 30 min) | W136 |
| 6, 9 | Assembly evidence reuse; overlap provider health with authoring | ADOPT (low priority, same lane if time) | W136 |

## USER DECISION (2026-09-27, verbatim): thumbnails and titles copy proven winners
"for our thumbnails I want to take strict inspo from winners and breakout high performers from competitors that are already PROVEN same with how we decided our metadata like high CTR titles etc. No need to reinvent the wheel".

Design (binding for W133 and every packaging change):
- A channel-owned `research/channels/<niche>/packaging_patterns.json`, derived from measured outliers (competitor outlier videos, views vs channel median, e.g. the existing research/channels/engineering-megaprojects/competitors.md outlier data and vidIQ/outlier exports): per pattern, the source videos and their outlier score, thumbnail anatomy (subject framing and scale, text word count and placement, colour contrast, focal object, emotion/stakes cue, background treatment) and the title formula (structure, length, power words, curiosity gap, number usage).
- Thumbnails: each of the 3 concepts must declare which proven pattern it instantiates and match its anatomy; no free-form invention. The episode's own hero frames and cutouts fill the pattern; image generation (gpt-image-2.5-flare / gpt-image-2 only) is used only to complete a pattern element.
- Titles and descriptions: every title variant declares its proven formula and outlier source; SEO keywords come from the channel's measured keyword research. No untested formulas.
- The patterns file is refreshed from new outlier data per channel; the packaging validator fails closed if a concept or title cites no pattern.
