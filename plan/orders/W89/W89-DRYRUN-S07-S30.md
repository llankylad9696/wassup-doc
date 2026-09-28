# Work order W89-DRYRUN-S07-S30 — run every local stage S07–S30 on a fixture episode now, and fix what breaks before Video 1 gets there

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna xhigh (Agent.Space). Work ONLY in the worktree `.worktrees/W89` (detached at the director's HEAD; node_modules and build/runtime/{tools,bin,venv-cv} are junctions — never delete through them). Do not edit the main checkout or ..\channels\*.

## Authorization
Continuity satisfied — proceed; HEAD may advance while you work (bound to the work_orders entry, not a commit). Authorized (work_orders id "W89-DRYRUN-S07-S30" in the main checkout's .codex/control-packet.json, copied into this worktree; packet next_action authorizes every dispatched order; active EP001 engine delegation; architecture amendment .codex/overhaul-prep/OPUS_AUTHORITY_AMENDMENT_20260925_ARCHITECTURE_99ba175.json). Local-only: no network, no paid calls, no git commits (director integrates), do not edit the control packet. Lane route is plan/tools/lane.sh; the codex-router contract does not apply to lanes.

## Why
Titanic Works Video 1 is live at S06. Every stage it has reached today (S01–S06) hit engine blockers one at a time, each costing a release cycle. S07–S30 have never run on this engine build. Find their blockers NOW, in parallel, so Video 1 does not discover them serially.

## Task
1. In `.worktrees/W89`, generate a synthetic episode with the existing fixture generator (`npm run fixture -- --spec build/fixtures/<spec>.json --episode EP9xx`; pick the richest existing spec — read build/tools/make_fixture_episode.mjs and build/fixtures/). It materializes what the network-bound stages would produce, so every local stage can run for real with no spend.
2. Drive stages S07 → S30 in EXECUTION_MAP order using each stage's canonical package route (the same `npm run <script>` the supervisor would run; read production/EXECUTION_MAP.json and the persistentSupervisor workflows). For LLM/creative authoring steps that need a live model, substitute the fixture's materialized artifact or skip with a note — this order is about engine plumbing, not creative quality.
3. For every stage failure: classify it (engine defect / fixture limitation / needs network or model), and for every ENGINE defect fix it at the root in this worktree with a focused regression test (register any new test in lib/gate_integrity.mjs and build/config/affected_tests.json), `node --check` every edited file, and re-run that stage. Reuse shared helpers; never create a second copy of a parser/validator (see today's blocker classes in plan/orders/W87/W87-BLOCKERHUNT.md).
4. Continue until S30 completes on the fixture or you hit a blocker you cannot fix without network/model access; then continue with the next stage that can run.
Do not weaken any gate, validator, review threshold, or creative/rights policy to make a fixture pass.

## Final message (<300 words)
Per stage S07–S30: PASS / fixed (defect, file:line, test) / blocked (reason). Protected (HARDCODED) files changed. `git -C .worktrees/W89 diff --stat`. The ranked list of blockers Video 1 would still hit that need network/model access.

## Redirect (director, 2026-09-26 18:30) — static readiness walk instead of a fixture run
The fixture run cannot start in this worktree (no job/reservation/mode/gate baseline) and you correctly did not fabricate authority. Do this instead, fully:
For EACH stage S07–S30 in production/EXECUTION_MAP.json, walk its route against the LIVE Titanic Works channel READ-ONLY (`..\channels\titanic-works`, never write there; Video 1 is EP001, job folder production/jobs/titanic-works-v1, manifest jobId titanic-works-v1-hoover-dam):
1. Every command/packageScript exists in package.json and its args/placeholders ({channelProfile.*}, EP###) resolve against the channel's build/intelligence/channel_profile.json and config.
2. Every declared input is produced by an earlier stage (name the producer) and every output path is either runtime-classified in build/config/engine_tree_policy.json runtimeStatePaths or deliberately tracked (flag any episode output that would dirty channel sync).
3. Every provider/model the stage calls: credential present in the channel env (check presence only, NEVER print values), route declared (claude-local creative author, Agent.Space gpt-6-luna fallback in build/tools/autopilot.mjs, Gemini, AssemblyAI, media providers), and not on a deprecated/pending list.
4. Every workflow step kind is dispatchable (author/producer/reviewer/validator), producers write their declared artifact, and JSON consumers use a BOM-tolerant reader.
5. Today's blocker classes (see plan/orders/W87/W87-BLOCKERHUNT.md) in that stage's code path.
Fix every ENGINE defect you find in `.worktrees/W89` with a focused test (same rules as above). Report per stage: READY / fixed (file:line, test) / risk (what and why), ranked by which stage Video 1 reaches first.

## Resume after host restart (director, 2026-09-26 18:36)
The host restarted. Perform the static readiness walk above (the Redirect section) from the start; any partial notes in `.worktrees/W89/plan/orders/W89/` may be reused.

## Authority clarification + resume (director, 2026-09-26 18:55)
Protected (HARDCODED) edits ARE authorized for this order: the active engine delegation `build-b420689f-e4a7-4004-9bd0-ddb106c57f22` (EP001, capabilities protected-engineering-repair / protected-gate-repin / protected-validation, status active) is now present in this worktree at `build/runtime/build_delegation.json` (the file is gitignored, which is why it was missing before). Edit protected files in the worktree as needed; the director integrates and re-pins through the canonical release route — you never re-pin.
A stale reclaimed supervisor lease in the channel is expected (host restart); the channel is READ-ONLY for you regardless.
Note: stages S07–S30 are being consolidated into phases by W90 (plan/orders/W90), but every tool/step you audit survives as a phase step — the per-stage walk is still valid. Fix the delivery_integrity.mjs BOM reader via the shared BOM-tolerant readJson in build/tools/lib/files.mjs. Complete the full redirected audit and write the report.
