# Work order W91-S17-S20-HARDEN — finish W87's deferred blocker classes in the S17–S20 tool paths before Video 1 reaches them

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna xhigh (Agent.Space). Work ONLY in `.worktrees/W91` (detached at a6da80c = W87 integrated; node_modules and build/runtime/{tools,bin,venv-cv} are junctions — never delete through them). Do not edit the main checkout or ..\channels\*.

## Authorization
Continuity satisfied — proceed; HEAD may advance while you work (bound to the work_orders entry, not a commit). Authorized (work_orders id "W91-S17-S20-HARDEN" in the main checkout's .codex/control-packet.json, copied into this worktree; packet next_action authorizes every dispatched order; active EP001 engine delegation `build/runtime/build_delegation.json` is present in this worktree with protected-engineering-repair; architecture amendment .codex/overhaul-prep/OPUS_AUTHORITY_AMENDMENT_20260925_ARCHITECTURE_99ba175.json). Protected (HARDCODED) edits ARE authorized; the director integrates and re-pins — you never re-pin. Local-only: no network, no paid calls, no git commits, do not edit the control packet.

## Task (from W87 deferred recommendations, plan/orders/W87/W87-BLOCKERHUNT.report.md)
1. Replace every remaining private CLI flag parser in the S17 image routes (generate_image_ai33.mjs, generate_image_pollinations.mjs, image registration/cutout tools), S19 music, S20 ambience/SFX, TTS, channel standards and episode diagnosis tools with the shared `flagValue` helper W87 added (empty-string / next-flag values must read as absent).
2. Route every S17 cutout/image and S19/S20 atomic rename through `renameWithRetry` (build/tools/lib/files.mjs). Leave `control_plane_writer.mjs` transactions as an explicit boundary.
3. Make every JSON reader on those paths BOM-tolerant through the shared `readJson`; include `build/tools/lib/delivery_integrity.mjs` (its private reader uses bare JSON.parse).
4. Any jobId → job folder lookup on those paths must use build/tools/lib/job_store.mjs (never join production/jobs/<jobId>).
Never create a second copy of a parser/validator. Do not weaken any gate, validator, rights or creative policy.

## Validation
`node --check` every edited file; focused regression tests for each class (extend test_shared_rename_retry.mjs / test_zero_touch_delivery.mjs; register any new test in lib/gate_integrity.mjs and build/config/affected_tests.json); run each affected test.

## Final message (<250 words)
Per class: files fixed, tests added and results. `git -C .worktrees/W91 diff --stat`. HARDCODED files changed.
