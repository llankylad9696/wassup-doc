Kind: facts  
Worker: gpt-6-luna  
Title: Run enabled-provider live and fixture qualification probes

**Goal:** Probe every retained enabled provider with one small free request and record typed results.

**Files/modules to touch:**
- `build/tools/provider_probe.mjs`
- `build/config/provider_contracts.json`
- `plan/orders/W287/`
- provider qualification receipt schemas

**Schemas/fields:** Provider ID, endpoint, request hash, response hash, observed paths, limits, rights/technical evidence, verdict, error code.

**Acceptance tests:** Direct `build/test/provider_probe_receipt.test.mjs`; fixture-local probe tests.

**Integration-time suites:** Live probe matrix, executed by Director due child-process restrictions.

**Dependencies:** W286.  
**Out of scope:** Paid requests; dispatching unqualified providers; removing providers from the registry.  
**Report:** `W287-READY-TO-SHIP: yes|no`

## Director notes (apply to every order)
- Source plan: plan/orders/W270/STAGE_PLAN.astra.md, ADDENDUM.astra.md, CONSTRAINT_PRODUCTION_MODELS.md (approved by the user).
- File paths above are indicative. Follow repo conventions: tests are direct node files build/tools/test_*.mjs; engine code in build/tools/lib/.
- Production routes use only Opus 5.5 and Luna (Codex A/B). Never add an Astra/Sol production route.
- Reasoning effort is medium/high; never set xhigh/max anywhere.
- Suites that spawn child processes fail with spawn EPERM in the lane sandbox: list them under integration-time suites; the director runs them.
- Lanes have no provider keys: build live-probe tools that the director runs at integration (print key labels only, never values).
- Keep changes scoped to this order; other lanes run in parallel on the same base.
- Prior unreviewed drafts from W257 exist in .worktrees/W257 (if present); read them critically and reuse only what is correct.
