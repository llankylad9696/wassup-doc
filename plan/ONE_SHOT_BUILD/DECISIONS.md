# Current decisions register (authoritative; newer user decisions win; anything conflicting is SUPERSEDED)

Every architect (Opus, Sol, Astra) and every Luna order checks its design against this file before freezing.
If a repo doc, order, test or memory says otherwise, it is stale: follow this file and report the stale source.

| Area | Current decision (date) | Superseded |
|---|---|---|
| Pipeline | P00-P13 only (production/EXECUTION_MAP.json). Retained S01-S30 artifacts are read only through explicit adapters and never count as P completion. | S01-S30 stages, phase architecture, S-era orchestration |
| Build process | ONE_SHOT_BUILD/MANDATE.md: full inspection -> frozen Luna orders -> layered validation -> live dress rehearsal (2026-10-07/08) | step-by-step fix-run-discover |
| Script | Opus 5.5 writes/edits/finalises scripts; Astra review optional (2026-09-27). Narration numbers as words. | Opus+Astra co-write; Sol scripting |
| Model roles | Luna = bulk reads, extraction, analysis/scoring under a fixed rubric, and EXACT directed fixes from schematics; Luna never makes a judgment or decision on its own. Decisions and review verdicts (PASS/FAIL, accept/reject, choose) = Opus 5.5, Astra or Sol. Opus 5.5 does the production creative work: storyboarding, motion-graphics/treatment decisions, editorial choices. Stronger models do not do bulk work (quota). (2026-10-08) | Luna as independent reviewer/decider (e.g. p07/p08/p09/p12 Luna review tasks) |
| Production models | Opus 5.5 + Luna. P07-P09 reviewer/allocation options: Opus, Astra or Sol as EQUAL options (W363, 2026-10-04). | "no Astra/Sol in production" (2026-10-02) for P07-P09 |
| Luna transport | Codex accounts A (~/.codex) and B (~/.codex-b), which must be DIFFERENT ChatGPT accounts (2026-10-08). Bounded-response admission (W423) because Codex CLI has no native output cap. Agent.Space is empty: never top up. | Agent.Space routing; native-reservation-only admission |
| Spend | Zero paid spend. Free tiers only, evidenced. | |
| Luna zero-charge proof | STRUCTURAL (user ruling 2026-10-08): before every bounded Codex call the engine re-reads the selected account login (auth_mode=chatgpt, no API key, subscription tokens present; child env strips all API-key vars) and records it as billing evidence (lib/codex_subscription_evidence.mjs). Account auth is proven by the call's own real session (receipt authEvidenceHash). | W423 externally supplied 5-minute billing statement + pre-dispatch canary auth evidence |
| Thumbnails | 3 variants auto-generated via Codex in-house GPT image route (generate_image_codex.mjs), each from a measured competitor outlier/high-CTR pattern, for A/B testing (2026-10-08). | NanoBanana prompt .md hand-off to the user |
| Titles/metadata | Copy proven competitor outlier patterns from measured research (packaging_patterns.json); cite the pattern; no invention (2026-09-27). | invented packaging |
| P05 relevance rubric | Engine rubric in PipelinePolicyV1 (frozen at P00): score >= 60, coverage >= 0.5, observation not required (2026-10-08, director). | none existed |
| Data requirements | numeric-series / paired-states / entity data requirements are fed by retained evidence (claims, sources, entities) through qualified designed treatments; coordinates and model3d still need a data-source candidate (2026-10-08, director). | any dataRef demanded an inventory candidate |
| Adaptive sourcing (HARD RULE) | User 2026-10-08: every stage that sources anything (media, data, coordinates, numbers, 3D, audio, metadata) selects from ALL registered sources relevant to that need (data kind, beat/storyboard context, era/place, channel niche) and adapts per episode/project/channel; never a single hard-wired source. New sources register by capability, not by code path. Coordinates: Wikidata first. | single fixed source per stage |
| Generated images | gpt-image models via Codex (latest available); generated visuals <=5% (mood beats only). | AI33 image, Pollinations, NanoBanana |
| Visual fill | real footage > real still + motion > catalog chart/map/3D > generated; target >=60% real, <=30% designed; no repetitive cards (2026-09-30). | evidence-card fills |
| Fair-use excerpts | User 2026-10-08: rights basis "fair-use-transformative-excerpt" is an AUTOMATIC FALLBACK, used only where open-licence media cannot cover a beat; caps stay 6 s/clip, 12 s/source/episode, 2% runtime; our commentary over it, CREDIT label, source audio stripped, commentaryPurpose + claimSupported recorded; sources may include YouTube via the existing yt-dlp route (user accepted the YouTube ToS / Content ID risk). Open licences (PD/CC0/CC BY/BY-SA) always preferred. | legal-review-ID-only editorial excerpts; YouTube metadata-only |
| Credits | lower-left semi-transparent `CREDIT: <source>` on every third-party excerpt; source audio stripped; sources in metadata + credits doc (2026-09-30). | no on-screen credits |
| Media review | Gemini free tier per key: Gemma for strips/images, Flash Lite (or qualified Live) for video; never 20-RPD Flash in bulk (2026-09-29). | |
| Audio | Ambience beds: Suno via AI33, fresh per episode, instrumental (2026-09-23) - free/zero-cost status must be proven live; SFX from owned kit/HyperFrames/Freesound/Openverse. P09 needs an approved PAudioPolicyV1 (pending user approval). | stock ambience libraries |
| Voice | AI33 voice id is always the user's choice. | auto-selected voices |
| Providers | Never remove a provider; fix adapters; routing may reorder. | removing low-yield providers |
| Storage | No local media library; fetch per episode, purge at P13; keep only the final video + small evidence. Safe-deletion rules in MANDATE.md. | persistent caches |
| Render | Every HyperFrames render uses --gpu; no blind retries. | |
| Lineage | W383 lineage contract; generation-zero migration root only with a target-specific user approval of the exact manifest (W425). | inferring history from legacy cache/tags |
