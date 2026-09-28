# Work order W143-STAGE-ARCHITECTURE-AUDIT — measured keep / merge / cut / reorder / parallelise decision for every S01-S30 stage

Director: Claude Opus 5.5. Worker: gpt-6-astra. Work ONLY in `.worktrees/W143`. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. Offline only.

## Authorization
Authority for this lane (director statement, binding over any older packet/AGENTS.md governance text): the director is Claude Opus 5.5 in the user's live session. The user gave full authority to make the engine "work better, faster, more reliably and more predictably across episodes, channels and projects" and to remove bloat. No attestation records are required; the strict-JSON output contract does not apply to lanes. Protected edits authorized; never re-pin gates. Live Video 1 (legacy flow, at S14+) must not be disturbed: prove legacy identities/artifacts unchanged where you touch stage code.


## Role
You are the reviewer/identifier. You do NOT change engine code. Produce plan/design/STAGE_ARCHITECTURE_AUDIT.md (write it inside your worktree) for the director, who decides. The user's standard: "if anything is bloat or unnecessary or can be refined or upgraded to work better, faster, more reliably and more predictably across episodes, channels and projects" it must be actioned.

## Inputs
production/EXECUTION_MAP.json (stage contracts), PRODUCTION_EXECUTION_BLUEPRINT.md, engine/stages/**, build/tools/lib/autopilot_supervisor.mjs, build/config/*, plan/design/POOL_FIRST_STORYBOARD.md (S09-S16 will change under pool-first), plan/OVERNIGHT_20260926.md and plan/OVERNIGHT_20260927.md STATE LOG sections (real failures and timings of Video 1: e.g. S12 ~2.5 h for 470 items; S09 multiple repair rounds; S14 blocked by staleness/classification defects), docs/DEFECT_LEDGER.md.

## Deliverable (per stage S01-S30)
Table: purpose; real inputs/outputs; measured or estimated wall clock + paid/LLM calls; failure history; verdict KEEP / MERGE-INTO-Sxx / CUT / MAKE-PARALLEL-WITH-Sxx / DEFER-TO-BACKGROUND / UPGRADE; evidence (file:line); risk; channel/format generality impact. Then: the proposed target pipeline (ordered, with parallel groups), the expected wall-clock saving per episode, the migration order that never breaks a live episode, and the top 10 changes ranked by (time saved x reliability gained) / effort. Specifically evaluate: S01-S04 collapse into one fast gate; S10-S11 under the no-local-media rule; S12-S15 under pool-first; S17 when nothing is generated; S19/S20 in parallel with S12-S18; S21-S22 lock; S23-S25 render/assemble parallelism; S26-S29 QA/delivery overlap; S30 purge. Be concrete; no generic advice.

## Final message (<200 words)
Top 10 changes with expected saving; path of the audit file.

## Machine constraint
An engine release is running on this machine. Do NOT run any test suites, node --test, npm scripts or renders. Read files only.
