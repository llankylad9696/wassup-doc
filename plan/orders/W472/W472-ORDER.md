# W472 EP001 P01-P13: producer->consumer contract fidelity + unit-level reuse proof (director, 2026-10-10)

Kind: diagnosis

Why: W465's forward audit missed the P01 blocker fixed in W469 because its rehearsal passed null where live P00 emits a
bare 64-hex contextHash, and codex_bounded_response required "sha256:". Fix the CLASS, not the instance. Second, the user
requires that nothing long reruns without a change: unchanged inputs => reuse; a changed unit => only affected units rerun
and are attached to the retained ones, at every stage. Only P00 reuse has been proven at runtime.
Work ONLY in .worktrees/W472 on a private copy of the channel (../channels/titanic-works -> .tmp/W472-shadow). Never touch
the live channel, the main checkout or .worktrees/ENG-rel (ship 44 is running). No paid/model provider calls: stub
transports at the network boundary only, keeping every admission/validation path real.

START FROM W465 (do not redo it): read .worktrees/W465/plan/orders/W465/W465_forward_audit.md (+ evidence/ beside it) and
reuse its private copy .worktrees/W465/.tmp/W465-shadow and helpers .worktrees/W465/.tmp/W465-shadow-tools (copy them into
your worktree; refresh only what main has changed since: W466/W467/W468/W469/W470 are merged). W465 already found and
W466 fixed one instance of this class at P12 (R5: sha256: prefix vs raw hash) and contract defects R2-R4; W465 did NOT
cover P01, did not test with producer-shaped values, and did not prove reuse. Also run W465's "Required validation after
the batch" steps 1-3 (offline only; step 4 is not yours) and report which pass now.

Part A - contract fidelity (P01..P13):
1. For each stage, enumerate every field a consumer validates (hash/identity formats, ids, paths, enums, units, nullability)
   in admission/route/adapter code (lib/codex_bounded_response.mjs, lib/p_luna_routes.mjs, lib/p_retained_adapters.mjs,
   lib/p_codex_admission_services.mjs, lib/p_stage_runtime.mjs, p0X_*.mjs) and the producer that emits it. Table: field,
   producer format (from real P00 receipts + producer code), consumer acceptance, mismatch?
2. Find every rehearsal/fixture that passes null/absent/differently-formatted values where live passes real ones; fix them to
   use producer-shaped values (derived from the real producer, not hand-written literals).
3. Fix every mismatch at the root (one shared identity-format helper if formats diverge; never loosen validation beyond the
   formats producers really emit).
4. New guard test build/tools/test_w472_stage_contracts.mjs: for each P stage, generate the producer's output via the real
   producer code path (stubbed transport) and feed it to the real downstream admission; fails on any mismatch.
Part B - reuse proof (P01..P13):
5. For each stage, document the reuse key (inputs bound) and the unit granularity (beat/chapter/allocation/clip).
6. New test build/tools/test_w472_unit_reuse.mjs on the shadow: run the stage chain with stubbed transports; rerun unchanged
   => assert zero transport calls and receipts reused; mutate ONE unit's input (one beat of script, one allocation) => assert
   only that unit and its true dependents rerun and the stage output merges them with retained units byte-identical elsewhere.
7. Fix any stage that reruns wholesale or misses reuse (smallest root change, respecting lib/reuse identity helpers W195/W454).
Files: build/tools/lib/codex_bounded_response.mjs, build/tools/lib/p_luna_routes.mjs, build/tools/lib/p_retained_adapters.mjs,
build/tools/lib/p_codex_admission_services.mjs, build/tools/lib/p_stage_runtime.mjs, build/tools/p0*_*.mjs, build/tools/p1*_*.mjs,
existing P-stage tests/fixtures they touch, build/tools/test_w472_stage_contracts.mjs (new), build/tools/test_w472_unit_reuse.mjs (new).
Acceptance:
- node build/tools/test_w472_stage_contracts.mjs
- node build/tools/test_w472_unit_reuse.mjs
- node build/tools/test_w469_p01_admission.mjs
- node build/tools/test_undefined_identifiers.mjs
- Report: contract table, rehearsal-fixture fixes, per-stage reuse key/granularity table, every defect found + fix.
No commits.
