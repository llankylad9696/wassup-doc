# Work order W99-CREATIVE-ROUTE — per-task creative author route (Astra for S09) and trimmed S09 inputs

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna. Work ONLY in `.worktrees/W99` (junctions: never delete through them). Do not edit the main checkout or ..\channels\*.

## Authorization
Continuity satisfied — proceed. Authorized (work_orders id "W99-CREATIVE-ROUTE" in the main checkout's .codex/control-packet.json, copied here; active EP001 delegation with protected-engineering-repair; architecture amendment .codex/overhaul-prep/OPUS_AUTHORITY_AMENDMENT_20260925_ARCHITECTURE_99ba175.json). User (verbatim, 2026-09-27): "okay lets use ASTRA this time round" (for S09, the media-plan intent). Earlier: "You are the architecht with full authority ... I should be able to 'set and forget'". Protected edits authorized; never re-pin. No commits; do not edit the control packet. Offline only.

## Background
Creative authorship is hard-pinned to claude-local/claude-opus-5-5 in many places: build/config/llm_routing.json (task "creative-media-plan-intent-draft"), production/EXECUTION_MAP.json (S09 creativeAuthor), production/SUPERVISOR_POLICY.json, build/tools/lib/autopilot_supervisor.mjs (task.model it builds), build/tools/creative_author_bridge.mjs (lines ~361 and ~376 reject anything but claude-local/opus), build/tools/channel_doctor.mjs, build/config/worker_orchestration.json, and tests (test_creative_routing, test_architecture_regressions, test_autopilot_supervisor, test_channel_doctor, test_stage_input_fingerprint). `grep -rn claude-opus-5-5` for the full list.
S09's one Opus call currently sends ~900 KB raw input (~225k tokens): videos/EP###/build/transcript/audio.json (350 KB word timings), build/config/domain_strategies.json (370 KB, every niche), full beats.json (150 KB). Output cap is 4000 tokens, too small for 50 beats x 5 fields (truncation).

## Task
1. Make the creative author route a per-task policy value instead of a hard pin. Allowed creative routes (an explicit allowlist in one place, e.g. llm_routing.json or SUPERVISOR_POLICY.json): claude-local/claude-opus-5-5 and agent-space/gpt-6-astra. The bridge, supervisor, doctor and EXECUTION_MAP must read the task's configured route and accept only allowlisted routes (still no silent fallback between them). Route "creative-media-plan-intent-draft" (S09) to agent-space/gpt-6-astra. Every other creative task stays on Opus.
   - The Agent.Space client already exists (build/tools/lib/agent_space_client.mjs; llm_client provider "agent-space", used by "script-critique"). The creative-call ceiling/spend journal must still count and release Astra calls correctly (llm_client releaseCreativeCall/creativeCallsUsed; bridge spend-journal check). Doctor S09 check must require the Agent.Space credential presence (not the Claude CLI) for that route.
   - Agent.Space here is a deliberate route, not a quota fallback: it must not require the Codex quota marker.
2. Trim S09's bound inputs: drop the transcript word timings (or reduce to per-beat spoken start/end if the prompt needs timing — it should not: the instruction says do not choose timing), pass only this channel's strategy from domain_strategies.json (profile domain_strategy), and a compact beats view (id, section, narration text, existing visual hints if any). Keep input hashing/fingerprints consistent (the supervisor binds input sha256; compaction must be deterministic and fingerprinted). Target < 60 KB total input.
3. Raise the S09 output budget so 50+ beats never truncate (e.g. 16000), or chunk by 25 beats like the storyboard path.
4. Tests: update pinned-route tests to the allowlist model; add a test that S09 builds an agent-space/gpt-6-astra task, that a non-allowlisted route is rejected (routing-policy-violation), and that S09 prompt input is < 60 KB for a 50-beat fixture. `node --check` all touched files; run test_creative_routing, test_architecture_regressions, test_autopilot_supervisor, test_channel_doctor, test_stage_input_fingerprint, test_w22c_providers, test_failure_policy, test_recovery_resume, test_blueprint* / schema tests that fail if EXECUTION_MAP changes.
Do not weaken any gate, budget, or evidence rule.

## Final message (<150 words)
Files changed, route model, S09 input size before/after, tests run and results.
