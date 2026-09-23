Implemented W29-VO in the allowed paths.

- VO mastering: policy-backed high-pass, de-mud EQ, presence lift, de-esser, click/noise reduction, bounded compression, limiter, pause normalization, and measured stem integration.
- Synthetic metrics: −27.7 → −28.9 LUFS; crest 5.834 → 5.850 dB; sibilance −48.912 → −49.493 dB; noise floor −26.972 → −28.206 dB. No clipping.
- Retention checker: hook, loops, re-hooks, dead zones, sentence variance, reading level, early payoff, CTA timing. Advisory report is persisted by script validation.
- Thumbnail pipeline: reviewed-hero fallback, code-rendered text, 3× 1280×720 JPEGs, <2 MB and 168×94 legibility checks.
- Titles: deterministic five-variant generation, all ≤60 characters; current draft max is 46 characters.

New files include:

`build/tools/lib/vo_master.mjs`, `build/config/vo_master_policy.json`, `build/tools/lib/retention_check.mjs`, `build/config/retention_policy.json`, `build/tools/script_retention_check.mjs`, `lib/thumbnail_compose.mjs`, `build/tools/package_thumbnails.mjs`, and focused tests.

Tests passed:

- VO mastering synthetic test
- Retention/thumbnail test
- `test_audio_sound_design`
- `test_w27_section_sound`
- `test_music_plan`
- `test_audio_timeline`
- `test_w27_sound_design`
- `test_sfx_mixed_plan`
- Mapper tests
- Syntax and `git diff --check`

`test_architecture_regressions` is blocked by unrelated concurrent drift: `commons-agency: executable adapter has no registry entry`.

Package script handoff for W24-A:

```json
"script:retention": "node build/tools/stage_runner.mjs script-retention-advisory --evidence scripts/EP###/retention_advisory.json --next \"revise script from advisory notes\" -- node build/tools/script_retention_check.mjs",
"package:thumbnails": "node build/tools/stage_runner.mjs thumbnail-packaging --evidence videos/EP###/thumbnails/package.json --next \"review thumbnail and title variants\" -- node build/tools/package_thumbnails.mjs"
```

No Git writes, installs, network calls, paid calls, or real episode renders were performed.