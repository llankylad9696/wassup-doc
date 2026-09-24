# Work order W51-GREEN — protected validation suites green on the engine AND on a fresh channel project (unblocks the re-pin and Video 1)

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna xhigh (Fast). Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra.

## Authorization
Continuity satisfied — proceed; HEAD may advance while you work (bound to the work_orders entry, not a commit). Modified protected gate files in the working tree belong to integrated work awaiting the director's re-pin.
Authorized (work_orders id "W51-GREEN" in .codex/control-packet.json; standing user amendment + Video 1 amendment .codex/overhaul-prep/OPUS_AUTHORITY_AMENDMENT_20260925_VIDEO1_bcc376c.json). Local-only: no network, no paid calls, no git writes, no real-episode state; do not edit the control packet. Do not weaken any gate or test to make it pass — fix producers/config/test fixtures so the asserted property genuinely holds; if an assertion encodes a Grocery-only assumption, generalize it through the channel/domain layer (and say why).
Concurrent lanes: W48-SPOKEN (spoken_text, validate_script_package, tts_ai33, SCRIPT_RESEARCH_CONTRACT schema section), W49/W50 (research only) — do not edit W48's files.

## Why
The delegated gate re-pin requires `node build/tools/verify_project_hardening.mjs --critical`, `--all` and `--stress --rounds 5` to pass on the exact committed tree (plan/tools/protected_validation_evidence.mjs on the W32 branch generates the evidence). Right now they fail — in the Titanic Works channel project (created by `channel_init` from codex/astra a855359, at C:\Users\munya\Desktop\TQP hyper\channels\titanic-works — read it, do not write there) the critical suite fails: test_architecture_regressions, test_execution_blueprint (3), test_domain_portability, test_creative_director ("legacy_data_contract ITEMS.hold.constraintRef production/FORMAT_DNA.json#graphics.itemTakeover.durationSec resolves to nothing at graphics"; also "Expected 2, actual 3" on codex/astra), test_review_gateway_contracts ("free-first routing policy is missing schemaVersion 1 or tiers"), test_work_orders, test_render_input, test_editorial_scenes, test_sfx_library, test_phase35_defect004, qualify_s15_s30_release_candidate, and GeneratedImageRoutePolicyError "routeOrder must be agent-space-api then codex-in-house". Full log: .tmp/tw_critical.log.

## Task
1. Reproduce each failure on codex/astra (run the individual test files) and classify: (a) engine defect/regression (fix it); (b) caused by `channel_init` clearing or templating files the engine needs (FORMAT_DNA graphics, routing policy, image profile, work orders…) — fix channel_init so a new channel keeps every engine-owned config and only resets channel-owned content, and/or make the consumer channel-neutral; (c) a test encoding Grocery/EP002-specific state — generalize it (fixture-based, channel-neutral) without removing the protected property it checks.
2. Add a portability test: simulate channel_init's clearCopiedState + writeChannelOwnedFiles on a temp copy of the relevant tree (no git worktree needed) and assert the critical-suite prerequisites (configs/contracts the listed tests read) remain valid for a new channel.
3. Run every test in `verify_project_hardening.mjs`'s critical list individually and report pass/fail; list which the director must still verify with the full suite (it needs a clean git tree, which your sandbox cannot create).
4. List every protected (HARDCODED-tier) file you change.

## Final message (<350 words)
Per failure: class, root cause, fix; the new portability test; per-test results; protected files changed.
