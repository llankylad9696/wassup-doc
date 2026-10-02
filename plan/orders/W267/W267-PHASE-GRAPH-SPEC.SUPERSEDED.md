# Work order W267-PHASE-GRAPH-SPEC: specify the sourcing-first phase graph and every boundary contract (spec first, no stage rewrites)

Worker: gpt-6-luna. Work ONLY in `.worktrees/W267` (fresh at HEAD). ORDER = W267.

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

## Scope and tasks
Read the section "Target architecture" at the end of `plan/READINESS_20261002.md` (user direction plus Astra review): it defines the 10-phase sourcing-first graph, narrative requirements without pre-sourcing slot allocation, inventory then real allocation, bounded gap resolution, artifact-level dependencies instead of stage barriers, and deterministic contracts.
1. Read `PRODUCTION_EXECUTION_BLUEPRINT.md`, `production/EXECUTION_MAP.json`, the blueprint resolver and the supervisor. Map every current stage S01-S30 (and its tools and artifacts) onto the new phases: keep, merge, split, reorder or retire, with reasons. EP001's S01-S08 outputs (script, narration, transcript, beats, evidence) must stay valid under the new graph.
2. Write `plan/orders/W267/PHASE_GRAPH_SPEC.md`:
   - every phase/unit with exact input artifacts (path and schema version) and output artifacts;
   - the artifact-level dependency DAG (which units start on which artifacts, what runs concurrently, resource class: network/CPU/GPU/model quota);
   - the typed state machine (PENDING/RUNNING/SUCCEEDED/RETRYABLE_FAILURE/REJECTED/BLOCKED with reasons);
   - the narrative-requirements schema (subjects, claims, locations, dates, evidence refs, visual intent, priority, acceptable substitutions; no slot counts or modality quotas);
   - the inventory record schema (all asset kinds: footage, stills, 3D, maps/geodata, chart data, HyperFrames components/treatments, music/SFX/ambience, generated capabilities), validation states and rejection reasons;
   - the allocation schema (each allocation references a validated asset or an executable treatment with dependencies; unresolved requirements block lock);
   - the gap-resolution loop (bounded widening, generation only for gaps) and how S27/S28 QA gates delivery (S29 depends on both);
   - where models decide (select among existing IDs and schema-defined options only) and how outputs are validated and persisted for replay.
3. Critical path and wall-clock budget per phase for a 20-25 minute video using measured timings where they exist (stage journals, release timing records, today's S12 numbers) and stated assumptions otherwise.
4. Migration plan in lane-sized units (contracts, execution, inventory, editorial, delivery, acceptance), with which in-flight lanes (W255 S12 search/assembly split, W257 provider audit, W258 3D, W260 integration, W261 capability reachability, W262 state lifecycle, W263 execution resilience, W264 compliance, W265 contracts/observability, W266 render/audio) each unit absorbs.
5. No code changes in this order beyond optional schema files under `plan/orders/W267/schemas/`. Report = the spec plus a one-page summary.

## Addendum: user requirements (2026-10-02, verbatim excerpts), hard requirements for the spec
- "remember that script context and keywords may not match the media needed. It needs to be context aware always so "workers" doesn't show people in the office when it means construction workers". Requirements must be context-resolved: the sense-disambiguated subject, era, place, visual intent, explicit exclusions, and the supported claim. Provider queries are generated from the requirement in each provider's documented syntax. Relevance review judges candidates against the requirement, never keywords alone. Specify how this is enforced in code: a requirement schema with required fields, query builders per provider, a relevance contract, and tests with ambiguous-term fixtures such as workers, plant, crane, cell, current, bank, shot, model, chip.
- "Voice over is one of the first things needed like the audio because that determines the pacing of the video". The narration audio and its word-level alignment come right after the script approval, and they are the pacing source of truth. The storyboard and allocation, cut timing and music cues are built only on the final narration timing. Discovery may run concurrently with narration, but never before the requirements exist.
- "go through our current stages ... see what needs to stay what needs to be moved around what needs to be changed/upgraded and lets do that once and for all". Give an explicit per-stage verdict: keep, move, merge, split, upgrade or retire, with reasons.
- "each stage knows exactly what to expect like from each provider, the formats, the output etc so that it can never crash from mismatches and each stage should also know how it is expected to output so it never guesses". For every stage, specify:
  - the exact input artifacts with schema versions;
  - the exact output artifacts with schema versions;
  - for every external provider or model it calls, the request format and the response contract (fields, types, media formats, codecs, sizes, paging);
  - typed handling of every mismatch, so a mismatch is never a crash and never a guess.
  Include a provider contract table covering every media provider and model route, plus HyperFrames and ffmpeg I/O formats.
- The output must be a document the user approves before implementation. Write it for a non-programmer owner: a plain description of how each phase works and why, followed by the technical contract appendix.

## Resume note (2026-10-02 19:35)
The previous run of this order failed on infrastructure (elevated Windows sandbox account lockout, error 1909, and/or Agent.Space 429). Lanes now run the unelevated sandbox. Any changes already in this worktree are yours: review them, finish every task, run the acceptance checks, and write the full report.
