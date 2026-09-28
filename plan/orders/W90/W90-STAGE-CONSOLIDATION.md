# Work order W90-STAGE-CONSOLIDATION — 30 prototype stages → 10 production phases (director architecture decision)

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna xhigh (Agent.Space). Work ONLY in `.worktrees/W90` (detached at the director's HEAD; node_modules and build/runtime/{tools,bin,venv-cv} are junctions — never delete through them). Do not edit the main checkout or ..\channels\*.

## Authorization
Continuity satisfied — proceed; HEAD may advance while you work (bound to the work_orders entry, not a commit). Authorized (work_orders id "W90-STAGE-CONSOLIDATION" in the main checkout's .codex/control-packet.json, copied into this worktree; packet next_action authorizes every dispatched order; active EP001 engine delegation; architecture amendment .codex/overhaul-prep/OPUS_AUTHORITY_AMENDMENT_20260925_ARCHITECTURE_99ba175.json). User, verbatim, 2026-09-26: "you have full authority to upgrade, fix change remove edit all stages for example maybe certain stages are unnecessary bloat or waste for our goals ... The 30 stages was my prototype and this is your overhaul with full authority." Local-only: no network, no paid calls, no git commits (director integrates), do not edit the control packet.

## Decision (director)
Stage BOUNDARIES are the cost: each one adds a checkpoint, cursor refresh, journal entry, recovery projection and failure surface. Keep every useful TOOL; collapse boundaries.

| Phase | Absorbs | Notes |
|---|---|---|
| P1 setup | S01–S04 | already the supervisor startup routine |
| P2 transcript | S05 | |
| P3 script + evidence | S06 | Video 1 is here — must stay byte-compatible |
| P4 media plan | S07, S08, S09 | S07 briefing becomes a non-blocking record; S08 provider preflight becomes the existing W82 capability-lease check (no separate boundary) |
| P5 sourcing | S10–S14 | owned library + candidates + shortlist + review artifacts as ordered steps of one phase |
| P6 media review + selection | S15–S18 | S18 census becomes the phase's closing validator |
| P7 audio | S19, S20 | music + SFX |
| P8 storyboard | S21, S22 | lock/compile bridge becomes the phase's closing step |
| P9 build + render | S23–S26 | composition, slice/audit, guarded assembly; run-summary routing is its closing record |
| P10 QA + delivery | S27–S30 | semantic/visual QA, delivery verification, finalization, close |

## Task
1. Implement the phases in production/EXECUTION_MAP.json as the unit of supervision: each phase lists its ordered steps (the absorbed stages' workflows/commands/evidence, unchanged). KEEP the internal stage ids as step identities, so all existing stage-specific supervisor/resolver logic (S06, S14, S15 recovery, fingerprints, work orders, journal, cursor) keeps working. The supervisor advances one phase per boundary and runs a phase's steps back-to-back with no intermediate cursor/journal boundary work beyond what each tool already records. Absorbed bookkeeping (S07 briefing, S08 preflight, S18 census, S22 bridge, S26 routing, S29/S30 close) must still run and still fail closed — as steps, not boundaries.
2. Backward compatibility (hard requirement): a live job mid-S06 (Titanic Works Video 1: S01–S05 complete, S06 in progress) must resume correctly under the new map. S06 behaviour, evidence and work-order identities must not change. Add a regression test that loads a journal/job shaped like that and resolves the next phase/step correctly.
3. Update everything that assumes 30 linked stages: recovery_resolver, refresh_episode_cursor, channel_doctor's per-stage registry, test_execution_blueprint, stage_input_fingerprint, autopilot supervisor boundary loop, docs (PRODUCTION_EXECUTION_BLUEPRINT.md summary). Remove dead code only where it is provably unreachable.
4. Record (do not implement yet) the next step for after Video 1: P7 audio can run concurrently with P5–P6 (it depends only on script + plan).
5. `node --check` every edited file; run the affected tests AND `node build/tools/verify_project_hardening.mjs --critical` plus the all suite in the worktree. Register any new file in lib/gate_integrity.mjs and build/config/affected_tests.json.
Do not weaken any gate, validator, review threshold, producer≠reviewer rule, rights or creative policy.

## Final message (<300 words)
The phase map as implemented, what each absorbed stage became, the Video 1 mid-S06 compatibility proof (test name + result), files changed (`git -C .worktrees/W90 diff --stat`), HARDCODED files changed, test results.
