# Work order W267-SYSTEM-INVENTORY: factual inventory of the current engine for the flagship stage redesign (facts only, no recommendations)

Worker: gpt-6-luna. Work ONLY in `.worktrees/W267`. ORDER = W267.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W258, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Programme
This is part of the full-system readiness pass: read `plan/READINESS_20261002.md` (plan of record, including the Astra review) first. The user's authorisation (2026-10-02, verbatim): "Find everything that needs to be adresssed you can do live calls to make sure all is fixed and working exactly as intended I give you the budget to do so not synthetic tests real tests." Live calls to configured providers/models are allowed (network on); stay inside free tiers and existing credits, never top up or start paid spend, and never print or persist secret values. Live evidence must be recorded in your report (request counts, outcomes, timings), not only fixture tests.

## Common rules
- Work ONLY in your worktree. Never write `../channels/*` (copy what you need to a temp dir under `.tmp/`), `.worktrees/ENG-rel`, or another lane worktree. No commits.
- Never remove or disable a provider or capability; never weaken quality floors, rights checks, proofs or gates; HARDCODED gate files may be edited in the worktree (list them).
- Fix classes, not instances: every finding gets a structural fix plus a test that would have caught it.
- Report: findings table (finding, evidence, fix, test, live proof), remaining risks, and exactly one final line `W267-READY-TO-SHIP: yes` or `<ORDER>-READY-TO-SHIP: no`.
- Acceptance always includes `node --check` on changed files, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, plus focused tests.

## Role
You are gathering FACTS for the flagship architect (Agent.Space Astra), who designs the new stage plan. Do NOT propose designs, verdicts, rankings or recommendations. Record what exists, with file and line citations. Where something is unknown, write "unknown" and say what would establish it. If a previous run left draft spec files in this worktree, ignore them and do not reuse their opinions.

## Deliverable: `plan/orders/W267/SYSTEM_INVENTORY.md` (plus machine-readable `SYSTEM_INVENTORY.json`)
1. Stages S01-S30, from `production/EXECUTION_MAP.json`, `PRODUCTION_EXECUTION_BLUEPRINT.md`, the blueprint resolver and the supervisor. For each stage record:
   - id and name;
   - the tools and npm scripts it runs;
   - the exact input artifacts, with path, producer stage and schema/version if declared;
   - the exact output artifacts, with path, schema/version and validator;
   - the declared dependencies, including `:fresh` and the like;
   - the resource class it actually uses (network/CPU/GPU/model);
   - the models and routes it calls, from `build/config/llm_routing.json`;
   - the providers it calls;
   - its reuse identity and invalidation rules;
   - its deadlines and budgets (`build/config/duration_budgets.json`, `provider_rate_limits.json`);
   - its gates.
2. Measured timings per stage from real runs:
   - stage journals and timing ledgers in a read-only copy of `../channels/titanic-works`;
   - release timing records;
   - today's S12 numbers in `plan/orders/W249/W249-S12-YIELD-ANALYSIS.md`.

   Mark each one as measured or unavailable.
3. Where narration and voice-over come from today, and in which stage: the exact path, how EP001's narration.mp3 entered (job inputs), and how alignment and transcription are produced and consumed downstream.
4. External interfaces. For every media provider adapter, model route, HyperFrames, ffmpeg/ffprobe, Gemini review, OmniRoute, Modal, AI33 voice and YouTube excerpt, record the request format our code sends, the response fields our code reads, and the media formats, codecs and sizes it expects. Include the validators that exist at that boundary, and whether a mismatch would crash, be silently ignored or be handled as a typed error (cite code).
5. The capability inventory: every asset or treatment kind the engine can produce or fetch, with its registry or source, and which decision stage can currently choose it. Use the W261 and W258 reports in `plan/orders/` if present.
6. Known defects already documented today: list them with links (`plan/READINESS_20261002.md` gap classes, the `plan/POST_VIDEO1_BACKLOG.md` items, the W2xx reports).

No code changes. Acceptance: the two files exist; the JSON parses; every stage S01-S30 is present; every claim has a citation or is marked unknown. End with `W267-READY-TO-SHIP: yes` when complete.
