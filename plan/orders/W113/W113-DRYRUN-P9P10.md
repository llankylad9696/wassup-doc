# Work order W113-DRYRUN-P9P10 — offline end-to-end dry run of S23–S30 on a fixture seeded from Video 1; fix every defect

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W113` (junctions: never delete through them). Do not edit the main checkout or ..\channels\*. Other lanes run in parallel in their own worktrees; stay inside the paths your task names where possible.

## Authorization
Continuity satisfied — proceed. Authorized (work_orders id "W113-DRYRUN-P9P10" in the main checkout's .codex/control-packet.json, copied here; active EP001 delegation with protected-engineering-repair; architecture amendment .codex/overhaul-prep/OPUS_AUTHORITY_AMENDMENT_20260925_ARCHITECTURE_99ba175.json). User (verbatim, 2026-09-27): "everything that can be worked on at the same time to bring us to completion should be" ... "there should be no stale things or leftovers from previous runs or even the prototype all should be clean and smooth". Protected edits authorized; never re-pin. No commits; do not edit the control packet. Offline only: mock every network provider; no paid calls.

## Task
Video 1 (channel titanic-works, EP001) has completed S01–S08 and is at S09. Nothing after S09 has ever run live, so its defects surface one at a time and each costs a ~12 min release. Find and fix them NOW, before the job reaches them.
1. Build a throwaway fixture channel (temp dir, like the existing supervisor/render tests do) seeded from the real channel's S01–S08 outputs (read-only copy from ..\channels\titanic-works: scripts/EP001, videos/EP001/build/transcript, build/intelligence, research/episodes/EP001, build/config) plus synthesized minimal but schema-valid upstream artifacts for any earlier stage in your range that is not produced yet.
2. Drive each stage in your range through its real package route / supervisor workflow step (production/EXECUTION_MAP.json persistentSupervisor/outerSupervisor workflows) with providers mocked, in order, feeding each stage the previous one's output. Every schema mismatch, wrong path, stale pin, missing input, hardcoded assumption, contract drift between producer and consumer, or crash is a defect.
3. Fix each defect in the engine with a regression test. Keep a findings table in your report.
Your range: S23 through S30 (synthesize a valid locked storyboard/render input; use the existing treatment fixture render path; hyperframes renders must pass --gpu).

## Rules
Fix at the class level (not the instance), with a regression test per fix. `node --check` every touched file. Run `npm run test:affected -- --base HEAD` (or the focused tests) before finishing. Never weaken a gate, budget, rights or reviewer-separation rule. Never hardcode an episode id in engine code or tests (use the tests' episode helpers).

## Final message (<150 words)
Defects found (stage, symptom, root cause), fixes made, tests run and results, anything left for the director.
