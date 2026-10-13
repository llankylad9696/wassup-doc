# W534 P04 provider yield: youtube page fails on one unavailable video; europeana/internet-archive mostly NO_COVERAGE

Kind: complex

START FROM: current HEAD (includes cd381f9 transient-classification fix). User rule: fix providers, never remove them
(DECISIONS / memory "Fix providers, never remove"). Evidence from EP001 P04 checkpoints
(../channels/titanic-works/build/runtime/checkpoints/run-v1-c4e9564e.../ page checkpoints, read-only):
- youtube: 542 completed, 69 terminal "PROVIDER_SHAPE_ERROR ... yt-dlp failed (status=1): ERROR: [youtube] <id>: This video is
  not available". One unavailable item makes the whole result page terminal.
- europeana 839 and internet-archive 659 pages end NO_COVERAGE ("provider returned no normalized candidates"); smithsonian 279.
Do:
1. youtube adapter (find it via build/config/provider_registry.json / lib/providers/*): a per-video yt-dlp failure (unavailable,
   private, removed, age/region gated) skips that item and records it; the page completes with the remaining items. Whole-call
   failures (yt-dlp missing, network) keep their current classification. Test with a fixture that returns one bad id among good ones.
2. europeana and internet-archive: from the adapters, the contracts (build/config/provider_contracts.json) and a sample of the
   NO_COVERAGE checkpoints (the exact wire query and the raw response hash/shape where stored), determine whether NO_COVERAGE is
   a real empty result or an adapter/normalization defect (e.g. response field paths, media-type filters, rights filters, query
   too long/over-anchored). Report the evidence per provider. Fix any adapter/normalization defect with a fixture test; if the
   cause is query shape, report the exact builder change without making it.
Ownership: the youtube, europeana and internet-archive adapter modules and their tests/fixtures only.
No live network calls (sandbox). Do NOT run a ship.
Acceptance (run all, report each): node --check; your tests; test_provider_contracts.mjs; test_p04_frontier.mjs;
test_w358_p04_p06_real.mjs; test_architecture_regressions.mjs. Report header lists exact files changed. Commit naming W534.
