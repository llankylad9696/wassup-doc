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
