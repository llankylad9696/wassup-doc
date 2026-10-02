# Work order W249B-S12-REQUEST-DEDUPE: fetch each unique provider request once and fan results out

Worker: gpt-6-luna. Work ONLY in `.worktrees/W249B` (fresh at HEAD). ORDER = W249B.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W251, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Evidence
Read `plan/orders/W249/W249-S12-YIELD-ANALYSIS.md` (your analysis): Video 1 planned 14,112 S12 jobs; 11,010 hit the 1 h run deadline; routing would leave 3,984 jobs and only 696 unique text/media request keys. Cross-entity dedupe "requires request-identity and candidate-fan-out changes".

## Tasks
1. In `build/tools/lib/media_pool_adapter.mjs` (`harvestPoolFirst`, job building) add a request layer: jobs keep their stable `requestId` and proofs exactly as today, but the scheduler issues one provider call per unique provider request key (provider + adapter fingerprint + normalized query + media type + page/limit) and fans the result out to every job sharing that key, each with its own allocation aliases and query lineage. Checkpoint records results per request key and per job so resume reuses both.
2. Apply the W249 routing proposal only if it is config-only and keeps every provider/pass that produced candidates surviving relevance/rights; otherwise leave routing for a later order and say so.
3. Byte-identical published batch versus the non-deduped path on a fixture where duplicates exist (same candidates, aliases, lineage, slices); test. Test resume mid-run; test that a failed shared request fails each dependent job with its own proof.
4. Report job count, request count and modelled wall time for the Video 1 plan (use the copied plan from `../channels/titanic-works`, read-only).

## Rules
- Never write the live channel, `.worktrees/ENG-rel`, or another lane worktree. No commits. Never weaken proofs, rights checks or coverage rules.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, `node build/tools/test_pool_slice_stream.mjs`, `node build/tools/test_provider_profiles.mjs`, `node --test build/tools/tests/astra_recovery_policy.test.mjs engine/tests/pool_harvest.test.mjs engine/tests/pool_provider_preflight.test.mjs`.
- End with exactly `W249B-READY-TO-SHIP: yes` or `W249B-READY-TO-SHIP: no`.
