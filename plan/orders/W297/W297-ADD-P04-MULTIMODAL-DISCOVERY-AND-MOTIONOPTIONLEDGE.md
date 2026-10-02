Kind: implementation  
Worker: gpt-6-astra  
Title: Add P04 multimodal discovery and MotionOptionLedgerV1

**Goal:** Discover archival, contemporary, map, data, 3D, audio, HyperFrames, and eligible generated options in parallel.

**Files/modules to touch:**
- `build/tools/p04_discovery.mjs`
- `build/schemas/MotionOptionLedgerV1.schema.json`
- `build/schemas/DataSourceLedgerV1.schema.json`
- provider routing configuration

**Schemas/fields:** Requirement/provider/query/page keys, candidate IDs, executable treatment IDs, data-source hashes, audio options, generation eligibility.

**Acceptance tests:** Direct `build/test/p04_discovery_routing.test.mjs`; Hoover 3D/map/audio query tests.

**Integration-time suites:** P04 frontier execution and provider cooldown handling.

**Dependencies:** W287–W289, W296.  
**Out of scope:** Editorial allocation; generation execution; accepting unqualified options.  
**Report:** `W297-READY-TO-SHIP: yes|no`

## Director notes (apply to every order)
- Source plan: plan/orders/W270/STAGE_PLAN.astra.md, ADDENDUM.astra.md, CONSTRAINT_PRODUCTION_MODELS.md (approved by the user).
- File paths above are indicative. Follow repo conventions: tests are direct node files build/tools/test_*.mjs; engine code in build/tools/lib/.
- Production routes use only Opus 5.5 and Luna (Codex A/B). Never add an Astra/Sol production route.
- Reasoning effort is medium/high; never set xhigh/max anywhere.
- Suites that spawn child processes fail with spawn EPERM in the lane sandbox: list them under integration-time suites; the director runs them.
- Lanes have no provider keys: build live-probe tools that the director runs at integration (print key labels only, never values).
- Keep changes scoped to this order; other lanes run in parallel on the same base.
