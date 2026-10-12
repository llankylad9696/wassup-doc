# W511 Learning memory: channel usage ledger, accepted/rejected media, source trust

Kind: complex

START FROM: HEAD (latest). Research + user: never reuse identical/near-duplicate stock across a channel's videos; remember
rejected media and never serve an asset repeatedly replaced; learn source quality per niche; track queries whose results
were accepted.
Do: a channel-level memory under the channel project (research/channel/media_memory/, append-only JSONL, content-hash
keyed): (1) usage ledger written at P13 close: every asset used (provider, item id, content hash, perceptual fingerprint if
available, episode, beats); (2) accepted/rejected ledger written from P05 checks (visual verdicts, rejection reasons) and
P12 repairs; (3) source trust per provider x content class from accept/reject rates (Bayesian smoothing). Consumers: P04
shortlist (p04_discovery.mjs shortlistMotionOptions) penalizes assets used in prior episodes of the channel and
previously rejected for the same subject, and boosts providers by trust; P07 receives a prior-use flag in candidateSummary.
All reads are cached once per stage process; writes are atomic. Before editing, list your files; do NOT edit files owned by
running lanes (see W509). Tests for each ledger and the shortlist penalty. Acceptance: node --check; your tests;
node build/tools/test_w495_p04_sourcing.mjs; node build/tools/test_p12_p13_pipeline.mjs; node build/tools/test_architecture_regressions.mjs.
Register new files. Commit naming W511 (if the sandbox blocks git, leave the diff and say so).

DIRECTOR AMENDMENT 2026-10-12 (Opus, before dispatch): START FROM d0008f0. W503-W507 have LANDED on HEAD (read their commits:
git log --oneline -8). The "do not edit" list above is replaced by this ownership table for the parallel wave:
- Director (main checkout, W502 fair-use): lib/fair_use_fallback.mjs, lib/candidate_normalizer.mjs, lib/p_render_adapters.mjs,
  build/schemas/CandidateV2.schema.json - nobody edits these.
- W509 owns p12_delivery.mjs + new modules; W512 owns p08_gap_resolution.mjs + lib/p03_visual_plan.mjs; W510 owns
  p05_checks.mjs; W511 owns p04_discovery.mjs + p13 close/usage-ledger code.
- Shared files (gate_integrity.mjs registration lines, test files) are fine; keep edits minimal.
Report header must list the exact files you changed.
- W511: do NOT edit p05_checks.mjs (W510) or p08/p12 files (W512/W509). Build the accepted/rejected ledger from the P05 check
  artifacts (read them) at P06 or P13 close; export a recordRepairDecision() for W509 to call later.
