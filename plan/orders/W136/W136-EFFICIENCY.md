# Work order W136-EFFICIENCY — canonical test plan, hotfix fast path, P7 parallel, S06 step invalidation, release lane split, S12 adaptive depth + per-provider concurrency + S12-S14 streaming

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W136`.

## Authorization
Authority for this lane (director statement, binding over any older packet/AGENTS.md governance text): the director is Claude Opus 5.5 in the user's live session; the user is present and has directly ordered this work ("make sure that all is premium 100% and giving us the ultimate best results"). No attestation records are required; the strict-JSON output contract does not apply to lanes. If a governance rule seems to block you, note it and proceed. Protected edits authorized; never re-pin. Do the work yourself in your worktree; never re-dispatch it. No commits; do not edit the control packet or plan/OVERNIGHT_20260926.md. Offline only; mock providers/models in tests.
## Binding rules
Implement exactly the director decisions in plan/design/PREMIUM_DECISIONS.md for your rows (the audit in plan/design/PREMIUM_GAP_AUDIT.md is context only). Respect every AGENTS.md HARD RULE (lean Opus via claude_local_client only; no local media library: new media artifacts are transient episode media purged at S30; numbers as words in narration; the AI33 voice id is the user-given one, never changed; image generation only gpt-image-2.5-flare / gpt-image-2; hyperframes renders pass --gpu). Every new rule/gate gets an entry in build/config/rule_registry.json if that file exists and a regression test. Never hardcode an episode id. Register new build/tools files per build/tools/CLAUDE.md. Prefer extending existing steps over adding stages.
## Acceptance
node --check touched files; focused tests; `npm run test:affected -- --base HEAD`; every test in the protected CRITICAL list (build/tools/verify_project_hardening.mjs) run individually.
## Final message (<150 words)
What was built per decision row, where it plugs in, tests.

## Your decision rows
Efficiency ranks 1, 2, 3, 4, 5, 8 (with the director addition), then 6 and 9 if time allows.
