## Routing

| Stage | Creative author | Implementer |
|---|---|---|
| S09 media intent | Opus 5.5 | Luna/Codex binds intent to the validated plan |
| S19 music plan | Opus 5.5 | Luna/Codex validates and routes generation/application |
| S20 SFX plan | Opus 5.5 | Luna/Codex validates and handles conditional generation |
| S21 storyboard | Opus 5.5 | Luna/Codex binds exact census media and submits the revision; a fresh Opus run reviews it |
| S27 creative verdict | Opus 5.5, after Gemini frame QA | Deterministic hash verifier; repairs return through guarded assembly |
| Title/thumbnail concepts | Opus 5.5 | Existing metadata and thumbnail packaging routes |

For S21, Opus authors per-beat intent first. Luna binds it into the exact revision schema while preserving census media and timing. Unbindable intent becomes a typed conflict for bounded Opus correction. Creative calls have per-task episode ceilings, durable input-hash caching, and no silent fallback.

## Verification

Passed: creative-routing fixtures, architecture regressions, execution blueprint, autopilot supervisor, LLM cost, provider mocks, syntax checks, JSON parsing, and `git diff --check`. Tests used fixtures and mocked adapters; no model or network calls.

The requested `--critical` and `--all` runs were refused before tests: the canonical runner requires a clean repository, while this shared worktree contains concurrent changes. I made no commits; the director owns that step.

Protected changes include the policy, routing and execution map; supervisor, LLM client and adapter routes; gate registration; and the new creative bridge, binders, QA verifier, schema and tests. After the director commits, the protected baseline still needs canonical re-pinning and both hardening modes run.