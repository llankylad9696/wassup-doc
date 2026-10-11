# W490 Cross-run content-addressed reuse: P04 pages, P05/P09 media, P11 renders survive a new run

Kind: complex

START FROM: HEAD (256d44c or later). Prior work to build on, not redo: W473 (267b591) per-unit reuse P04/P06/P07/P11/P12; W454 reuse-everywhere; 0a83a52 readiness free-space probe. Audit evidence: plan/orders/W490/AUDIT_P04_P13.md (read it first).
Rules: content identity only (never weaken reuse identity: every reused unit must be bound to the exact content/config/route it was produced from); fail closed; no shell:true; never hardcode episode ids; node --check every edited file; run every test you touch plus test_architecture_regressions.mjs and test_p_supervisor.mjs; leave changes uncommitted; write the report with exact files, before/after behaviour and test output.

Problem: runId binds engineCommit (lib/p_stage_runtime.mjs:69,84) and every expensive cache lives under runs/<runId> or
checkpoints/<runId>, so each engine adoption re-queries every provider (P04/P08), re-downloads all media (P05/P09:
p_production_media_services.mjs:49 uses the episode store only when contentHash is known up front), and re-renders every
chapter on the GPU (P11: render_fingerprint.mjs:56 hashes asset PATHS that contain _work/<runId>; p_render_adapters.mjs:120,134).
Do: (1) episode-wide content-addressed store for fetched media indexed by (provider, item id, source URL) -> content hash, reused
across runs after re-verifying bytes (extend lib/episode_media_cas.mjs); (2) P04 provider page responses reusable across runs keyed
by (provider id, adapter contract hash, normalized query, page) with the existing freshness/TTL policy if any - do not key on the
whole p_media_adapters.mjs source hash; (3) P11 render fingerprint binds asset CONTENT hashes, not paths, so an unchanged chapter
from a previous run is reused. Tests: new focused tests proving a second run with a different runId reuses fetch/render, and that a
changed byte/config invalidates. Files: lib/episode_media_cas.mjs, lib/p_production_media_services.mjs, lib/provider_frontier.mjs,
lib/p_media_adapters.mjs (cache key only), lib/render_fingerprint.mjs, lib/p_render_adapters.mjs, + new tests.
