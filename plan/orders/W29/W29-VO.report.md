Implemented and verified.

- Fixed `WHO OWNS THIS` spacing with explicit word gaps; added typed text-vs-graphic bbox validation.
- Shortening now prefers `shortHook`, selects meaningful noun/number-bearing spans, rejects fragments like `WHAT IS`.
- Preserved A/B/C layouts and regenerated six review thumbnails:
  [contact-sheet.jpg](C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/.tmp/thumbs_review/contact-sheet.jpg)
- All outputs are valid 1280×720 JPGs under 2 MB, with subject/text overlap false and key-word contrast ≥4.5:1.
- Added Agent.Space-only image routing: `gpt-image-2.5-flare` → `gpt-image-2`.
- Disabled and fail-closed AI33, Pollinations, and Codex image routes across resolver, preparation, generation, registration, and residual dispatch call sites.
- Generated thumbnail backgrounds require canonical registration plus independent-review attestation before use; mocked HTTP coverage added.

Passing:

- `test_retention_thumbnail`
- `test_vo_master`
- `test_audio_sound_design`
- `test_w27_section_sound`
- `test_w23_i_integration`
- `test_w22c_providers`
- `test_codex_image_route`

`test_architecture_regressions` remains blocked by unrelated concurrent drift: `channel:init=node build/tools/channel_init.mjs` is not atomic-stage wrapped. No live generation, network calls, installs, Git writes, or production-state commands were used.