# Work order W35-GROWTH — retention feedback loop, thumbnail A/B sets, stingers & risers

Director: Claude Opus 5.5 (Build-1 architect, opus-fallback). Worker: you (Codex, gpt-6-luna xhigh). Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra. Today is 2026-09-24.

## Authorization
Authorized (work_orders id "W35-GROWTH" in .codex/control-packet.json). Local-only: no network, no paid calls, no image generation (thumbnail tests use existing fixtures / mocked generator), no git writes, no real-episode state. HEAD may advance; do not edit the control packet.
Concurrent lanes — do NOT edit: W34-SOT (sot_*, transcript_match, voice_isolation, youtube policy/adapter, face_check, media_toolchain, media_enhance, domain_strategies), W24-B (build/treatments/*, treatment files), mix_final_audio.mjs / audio_timeline.mjs (phase-B shared). W32-R1 runs in its own worktree.

## User direction (2026-09-24)
"anything … like the sound suggestion … if you can see anything like that worth upgrading … that will enhance our videos will be great to have" — director selected these three competitor-standard upgrades.

## Task
1. **Retention feedback loop** (new build/tools/lib/retention_feedback.mjs + tool build/tools/retention_learn.mjs + stage_runner-wrapped npm script `retention:learn`):
   - Input: an audience-retention export JSON per published video (schema you define in docs/RETENTION_FEEDBACK.md; the director fills it from YouTube Analytics / NexLev `get_my_audience_retention` / vidIQ tools — Claude-side, not your lane) + that episode's word-timed transcript + storyboard beats.
   - Map the retention curve onto beats/sections: drop-offs (slope below channel baseline), spikes (rewatches), the 30-second hook hold, chapter transitions; attribute to beat features (beat kind, treatment, SOT, pace wpm, sentence length, visual change rate, music section, open loops).
   - Maintain a per-channel learned profile (build/channels/<channel>/retention_learned.json or the channel config layer): feature → effect estimates with sample counts and confidence; never overwrite hard rules; only emit advisories + ranked suggestions consumed by script_retention_check.mjs (extend it to read the learned profile and surface "this channel's viewers drop at X — consider Y" advisories). Minimum-sample gating so one video can't swing rules.
   - Tests with synthetic curves and transcripts.
2. **Thumbnail A/B sets** (package_thumbnails.mjs, thumbnail_compose.mjs): produce 3 deliberately different concepts per video for YouTube "Test & compare" (e.g. object-hero, contrast/versus, text-led curiosity), each within the channel's brand/style profile, all through the existing approved image-route policy (gpt-image-2.5-flare / gpt-image-2 via Agent.Space → Codex; generation mocked in tests), with a manifest recording concept, text, and the variant id; keep the pixel-verified text layout (one <text> per line, per-word <tspan>). Legibility checks at 168×94 (mobile) for each variant.
3. **Stingers & risers** (sfx_autoplace.mjs, sfx_cues.mjs, author_sfx_autoplace.mjs, section_sound_policy.json, audio_event_policy.json): place risers leading into reveals, chapter turns and SOT lead-ins (end exactly on the hit), stingers/impacts on reveal hits and stat-callout landings, whooshes on major visual transitions — driven by storyboard beat kinds/treatments, respecting the per-section sound profiles (W27: hook vs tense vs quiet) and the VO-dominance rule (never louder than the policy margin under narration; silence/duck around SOT gaps per the SOT mix directive contract W34 is creating — read docs/SOT_CONTRACT.md if present, otherwise define the minimal interface and note it). Frequency caps so they don't become cheesy (per-minute max, min spacing, quiet sections get none or soft ones).
Tests for all three; register new tools in build/tools/lib/gate_integrity.mjs (AUTO) and add the npm script stage_runner-wrapped. Run new tests, test_retention_thumbnail, test_w27_section_sound, test_w27_sound_design, test_sfx_autoplace, test_architecture_regressions, test_execution_blueprint, plan/tools/regress.sh.

## Allowed writes
build/tools/lib/retention_feedback.mjs (new), build/tools/retention_learn.mjs (new), build/tools/lib/retention_check.mjs, build/tools/script_retention_check.mjs, build/config/retention_policy.json, build/tools/package_thumbnails.mjs, build/tools/lib/thumbnail_compose.mjs, build/tools/lib/sfx_autoplace.mjs, build/tools/lib/sfx_cues.mjs, build/tools/author_sfx_autoplace.mjs, build/config/section_sound_policy.json, build/config/audio_event_policy.json, build/tools/lib/gate_integrity.mjs, package.json (scripts block only), docs/RETENTION_FEEDBACK.md (new), related tests.

## Final message (<400 words)
Per upgrade: design, files, evidence (for thumbnails: variant contact sheet path the director will inspect), tests + results, what the director must provide (retention export format).
