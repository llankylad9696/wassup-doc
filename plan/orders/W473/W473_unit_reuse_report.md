W473 — unit dependency projections

Implemented in W473 at base HEAD `c3aee9a7e5d85352481655b6b3eb2365195501a5`. No commit, release, push, production run, live provider call, or live GPU render was performed. The two Git-dependent qualification suites require a host rerun before full acceptance.

| Owner | Change | Mutation proof |
| --- | --- | --- |
| P04 | The media adapter supplies an implementation identity without the requirement/provider census. The existing provider frontier continues binding each page's own requirement, query, cursor, filters, adapter, contract, credentials, corpus and transport request. | Three provider calls initially, zero unchanged, one after changing one requirement. Other page ledger rows remain identical. Changing the adapter invalidates all three dependent pages. |
| P06 | Recovery keys project the P04/P05 queries, candidate edges/options, candidate records, checks, check contexts and relevance evidence consumed by one gap. Completed rounds retain their own results. A retained engine decision is validated against its saved binding, then regenerated through `buildPRecoveryDecision` for current global receipt/manifest identities. Current downstream decision validation remains mandatory. | Three acquisitions initially, zero unchanged, one after changing one gap's P05 evidence and the global P04/P05 hashes. Earlier checkpoint files and acquired outputs remain identical. Both bounded rounds replay without acquisition. Rebound decisions pass the current decision validator. |
| P07 | Base and overlay parts have immutable checkpoints keyed by their projected inputs, implementation and route policy. Base prompts receive only their unit inventory/alignment. Variety binds preceding part decisions and inputs, so a changed part reopens the suffix. Overlay parts bind their chapter's allocation/options, alignment and tracked-media bytes. Current global allocations/overlay bindings are rebuilt and validated after merging. | Base: three calls, zero unchanged, one changed independent chapter. Overlay options: three calls, zero unchanged, one changed option chapter. Variety: changing the middle of three parts makes two calls; the first is retained. Failed work preserves completed independently reviewed parts. |
| P11 | P10 children retain their full provenance hashes. A separate chapter render projection binds the child's render inputs; GPU chunk keys use it and the measured transitive local closure, active profile, renderer and frame bounds. The P marker's global bookkeeping is excluded from that semantic closure. Current audit metadata is rebound after a verified cache hit. | Three render calls, zero unchanged, one changed chapter despite new global graph/closure/alignment hashes. The other video hashes remain identical. The downstream chapter/provenance validator passes the merged result. Legacy source-byte invalidation still passes. |
| P12 | Gemini progress journals bind one chapter's complete media census, with hash-addressed aggregate manifests/results. Native chapter reviews are cached separately and merged through hash-bound immutable review files; the validator verifies every original route receipt and exact census. Native cache keys include frame/audio packets and frozen reviewer policy; current bytes are checked before reuse. Whole-final QA remains whole. Assembly checkpoints are content-addressed, and the current summary can advance after a new guarded assembly. | Both Gemini observation and native QA boundaries: three calls, zero unchanged, one changed chapter. Other observations/review files remain identical. Missing aggregate coverage and changed media bytes are rejected. Final QA makes one initial call, zero unchanged, one after the final changes. |

The shared `reuseValueHash`, `reuseComponentDigests`, `reuseIdentitySha256`, existing provider page identities and `computeWorkUnitKey` remain the identity mechanisms. No protected gate was re-approved, and no validator was bypassed to publish a stage receipt. Old receipts are not rewritten to manufacture completion. Keys whose prior records lack the new dependency projections are conservatively cold; no unsafe migration of old global caches is attempted.

The new `build/tools/test_w473_unit_reuse.mjs` is hermetic and has six passing boundary tests. It uses the real discovery/checkpoint, allocation/review-admission, P10 chapter builder, P11 render-cache/provenance, and P12 observation/review owners. External provider/model/render boundaries are injected. Luna envelopes used in its P07/native-P12 checks are produced through `runLunaCompletion`; the test does not fabricate completed P-stage receipts, copy a channel, launch Git, or access the network. These are unit/boundary proofs, not a complete P00–P13 episode or actual GPU-production proof.

Changed engine files:

- `build/tools/lib/p_media_adapters.mjs`
- `build/tools/lib/p_gap_recovery.mjs`
- `build/tools/p07_base_allocation.mjs`
- `build/tools/p07_overlay_resolution.mjs`
- `build/tools/p07_allocate.mjs`
- `build/tools/lib/p_chapter_inputs.mjs`
- `build/tools/lib/render_fingerprint.mjs`
- `build/tools/p11_render_chapters.mjs`
- P12: `build/tools/lib/p_delivery_adapters.mjs`, `build/tools/lib/p_actual_media_review.mjs`, `build/tools/lib/p_media_observation_packets.mjs`.

Added `build/tools/test_w473_unit_reuse.mjs`. Updated `test_p03_p06_pipeline.mjs` to supply its existing upstream producer artifacts at the isolated recovery boundary and inspect the resulting checkpoint instead of duplicating the old key formula. Updated the variety wiring assertion in `test_storyboard_variety.mjs` for the complete variety dependency binding.

Validation: 36 test commands pass, including the required W473 test and undefined-identifier check. Each name below was run as `node build/tools/<name>.mjs`; logs and the final exit-code census are in `evidence/`.

```text
test_w473_unit_reuse
test_undefined_identifiers
test_p03_p06_pipeline
test_p07_base_allocation
test_p07_overlay
test_p07_p10_contract
test_p07_p11_pipeline
test_p11_render_route
test_w365_chapter_contract
test_w365_audio_render
test_w365_delivery_runtime
test_w365_provider_requests
test_w466_p11_p12_contracts
test_p12_gemini_integration
test_p_media_observation_packets
test_p12_p13_pipeline
test_qa_reuse_ledger
test_render_reuse_ledger
test_shot_splitting
test_storyboard_variety
test_acceptance_matrix
test_delivery_integrity_audio_qa
test_delivery_quality
test_p_gate_roundtrip
test_p_readiness
test_zero_touch_delivery
test_fair_use_fallback
test_production_routing
test_episode_media_cas
test_idempotency_keys
test_page_resume
test_provider_reuse_ledger
test_provider_use_qualification
test_p_stage_reuse_ledger
test_render_oracle
test_render_oracle_static
```

`test_provider_revalidation.mjs` and `test_w358_p04_p06_real.mjs` fail during their adopted-provider fixture setup because `spawnSync git` returns `EPERM`. They did not reach the qualification mutation assertions. The director must rerun these two commands on the host. `git diff --check` passes.

Evidence hashes, including changed-source hashes, are recorded in `evidence/evidence-index.json`. `evidence/test-results.json` resolves initial results and later reruns to one final status per command. The report's scope is this worktree; live channels, the main checkout and ENG-rel were not modified.

Execution host: the current Codex lane, with no delegated agents. The order's requested lane route is Luna; returned model/effort, provider request/response identifiers and exact token usage are unavailable to this execution host and are not inferred. Next permitted action: director review and the two host-only regression reruns. No commit or release was authorized by this order.
