# Request: write the lane work orders for the approved build (Astra, build-time)

Inputs: STAGE_PLAN.astra.md (approved P00-P13), ADDENDUM.astra.md (your lane list 1-32), CONSTRAINT_PRODUCTION_MODELS.md,
and these user decisions (2026-10-02, final):
- Word-level alignment is the pacing source of truth. NO phoneme aligner or phoneme gate (drop that from lanes 15/16; keep a
  validated word-level NarrationAlignmentV1 from the retained S05 transcript).
- PRODUCTION uses only Opus 5.5 (editorial decisions on compact pre-filtered options, per-episode Opus budget) and Luna on
  Codex A/B (bounded schema-validated scoring/extraction; Agent.Space Luna only as overflow). Every "Astra decides" in the
  plan becomes Opus in production. Gemini/Gemma vision observes only. No production route may name gpt-6-astra or Sol;
  add a routing test. Remove current Astra entries from build/config/llm_routing.json and worker_orchestration.json.
  Opus unavailable -> pause at checkpoint, never substitute.
- Qualify ALL 62 treatments (user: "qualify all treatments so they can always be used"), in parallel family lanes:
  3D/camera, data/motion graphics, maps, annotations/overlays/lower thirds, transitions/grades/titles. Core channel
  treatments (object-3d, camera-rig-depth-stack, count-up, an animated chart, tracked-annotation, map-route/locator,
  globe-corridor, before-after-wipe) are on the Monday critical path; the rest run in parallel and must not block it.
  Harness: build/tools/render_treatment_fixture.mjs (GPU render + Gemini contact-sheet review); baseline running now,
  results at plan/orders/W271/.
- Existing lanes W255, W257, W260-W266, W268 dispositions as in your addendum.

Lane facts you must respect:
- Each lane runs Codex CLI in its own git worktree from HEAD, Windows unelevated sandbox. Child-process test runners
  (node --test, suites that spawn) fail with spawn EPERM inside the sandbox: the order must list those suites under
  "Director runs at integration" and the lane runs only direct node test files.
- Every order MUST begin with a line `Kind: <facts|mechanical|design|architecture|diagnosis|review|integration|implementation|complex>`
  and `Worker: gpt-6-astra` (or gpt-6-luna for facts/mechanical). Lanes are 1-3 h at medium/high effort.
- Order IDs start at W272 (W270/W271 are taken). Each order: title, Kind, Worker, goal, exact files/modules to touch,
  schemas/fields, acceptance tests (direct node files), integration-time suites, dependencies (order IDs), out-of-scope,
  and the report line `WNNN-READY-TO-SHIP: yes|no`.

Return ALL orders in ONE markdown document, each starting with a line exactly `=== ORDER WNNN ===` so I can split them,
then a final section `=== SCHEDULE ===` listing waves (which orders start now in parallel, which wait for which), max 10
concurrent lanes. Be concrete and short per order (aim for 40-80 lines each).
