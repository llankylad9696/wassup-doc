# Build-1 Ledger

## 2026-09-14 — Current Build-1/Astra checkpoint

Status: AUTHORITATIVE CURRENT SNAPSHOT

- Canonical branch: `Build-1`; the exact current head is obtained with `git rev-parse HEAD`, and the protected gate manifest is revalidated/re-pinned to that committed head before gated work.
- Agent.Space `gpt-6-astra` (Astra) is the delegated architecture and important-decision authority for the full Build-1 scope. Native/local Sol and legacy external Sol are not authorities. Luna/Luna-xhigh work remains bounded execution under state-bound orders.
- Latest exact-head protected validation passed critical `61/61`, full `176/176` (one explicitly skipped live-provider case) and stress `85/85`; the evidence is protected-contract validation, not real-episode completion.
- EP002's user-approved script/audio pair is hash-bound in `build/intake/EP002.json` and `build/intake/current_input_binding.json`. The current job is held at S04 with immutable mixed-engine proof (`sourceDrift=true`); the old job/proof/reservation are preserved and no state surgery is permitted.
- The completion gate is `INCOMPLETE`, first unmet `ep901-ep905-restart-fault-concurrency`. The five-context qualification campaign, hosted acceptance, real Grocery Verdict EP002 S01-S30 run, and UI/host-start/delivery acceptance remain open.
- Preserve historical entries below as provenance. Their branch names, SHAs, provider availability and “pending” language describe the checkpoint at their date, not the current head.

## 2026-09-03 — USER OVERRIDE — final real-production scope

Status: AUTHORITATIVE CURRENT POLICY

- Grocery Verdict / EP002 is the only real production lane required for Build-1 final acceptance.
- The final real proof must be prospective, complete through S30, and bound to the exact current protected engine plus Grocery Verdict channel identity.
- The former requirement for three real episodes across two real contexts is superseded and must not be resurrected from older ledger entries.
- A new real channel/ProfilePack canary is not a Build-1 final requirement. ProfilePack remains a reusable generic mechanism with contract tests.
- Cross-context/channel-to-channel portability remains required as qualification evidence through EP901-EP905 synthetic/fixture campaigns and generic portability regressions, never by adding real production channels.
- CTR/AVD final acceptance, if retained, is Grocery Verdict-only.

## 2026-08-30 — B1-000 — Branch provenance and isolation

Status: COMPLETE

Evidence:

- authenticated repository: `llankylad9696/wassup-doc`
- `main`: `f1ae20b6f170baace9c49d92bfc763a277bfc470`
- verified base: `codex/overnight-p1-repairs`
- exact base SHA: `08d30063933de1835b053b66d5a7d062602b3062`
- base is ahead of main by 155 and behind by 0
- base contains `codex/s15-s30-batch-20260825` (ahead 58, behind 0)
- base contains `codex/s15-s30-production-readiness` (ahead 50, behind 0)
- created `Build-1` at the exact base SHA
- no change to main; no merge; no force update

## Open work orders

- B1-001: inventory S0/intake and S01-S30 contracts against execution map and implementations.
- B1-002: run exact-head branch CI baseline and inspect every failed job/artifact.
- B1-003: qualify deterministic/full/stress/security suites from clean checkout semantics.
- B1-004: isolate and resolve or precisely classify the EP002 S15 qualified-image-review dependency without widening/replay.
- B1-005: add synthetic fresh-episode, second-run, cross-profile, and cross-channel qualification.
- B1-006: execute hardening passes A-J and maintain defect/work-order evidence.

No completion claim is made by this checkpoint.

## 2026-08-30 — B1-002 — Exact-head hosted baseline retained; hosted Actions disabled

Status: COMPLETE

Evidence:

- Full project hardening run #312 (run id `33338194924`) completed successfully for `504696a17ff406b4bfb587e00f5a946d73c97256`.
- Passed Node 22 full regression, S15-S30 repository qualification, five-round Windows concurrency/recovery stress, Node 24 critical compatibility, dependency security audits, and source-mutation checks.
- Repository owner declared GitHub-hosted Actions minutes exhausted and prohibited further hosted compute.
- Draft PR #4 was closed without merge at 2026-08-30T22:14:02Z, preventing later Build-1 commits from retriggering the pull-request workflow.
- PR archive: title `Build-1: autonomous S01-S30 completion and hardening`; base `main`; head `Build-1`; integration purpose retained in BUILD1_STATE.json.
- The recurring continuation was updated to forbid workflow dispatch, PR reopening, and every GitHub-hosted runner label.

## 2026-08-30 — B1-007 — Zero-Actions-minute runner discovery

Status: IN PROGRESS

Codespaces probe:

- Opened GitHub Codespaces in the Work cloud browser.
- GitHub required authentication.
- Authentication transitioned to a mandatory compromised-password reset.
- No Codespace was created and no terminal was reached.
- Therefore `node --version`, `npm --version`, and FFmpeg availability remain untested; Codespaces is not adopted as a runner.
- Password reset is an external account prerequisite, not a reason to block repository audits or other independent work.

Next zero-minute work:

- continue repository/API audits and bounded source work;
- qualify Codespaces only after the account prerequisite is resolved;
- investigate another non-Actions runner without weakening platform or repository safeguards.

## 2026-08-30 — B1-001 — Full static contract and media audit

Status: COMPLETE

Evidence:

- Audited S0/S01-S14, S15-S30, media QA, recovery and zero-minute runner options at verified parent `116dfa38baa585b678fdb1870cc311aaca8dbcb4`.
- Converted every actionable finding into bounded work orders B1-008 through B1-015.
- Canonical findings and acceptance criteria are recorded in `BUILD1_S0_S30_AUDIT.md`.
- No historical stage label was promoted to production proof.

## 2026-08-30 — B1-008/B1-009/B1-010 — First P1 repair slice

Status: IMPLEMENTED; EXECUTION QUALIFICATION PENDING

Repairs:

- B1-008: removed a fail-open transition-accent total where undefined counters produced `NaN`; configured counters are initialized, unknown accent kinds fail closed, and totals are finite.
- B1-009: replaced Windows-only S25 Bash/npm discovery with a platform resolver supporting Linux/Codespaces and Windows, explicit overrides and fail-closed diagnostics.
- B1-010: aligned the S10 entity-inventory consumer with the schemaVersion 4 media-preflight artifact produced by S08.

Regression coverage:

- `test_transition_accent_audit.mjs`
- `test_platform_tool_resolver.mjs`
- `test_media_preflight_schema_contract.mjs`
- all three are included in the critical hardening list.

Validation:

- All nine changed/new JavaScript modules passed Node module syntax parsing in the Work scratch runtime.
- Tests were not claimed executed. Focused, full, restart/recovery and FFmpeg qualification remain pending a proven zero-GitHub-hosted-minute runner.
- No GitHub-hosted Actions workflow was dispatched or authorized.

## 2026-08-31 — B1-011 — Transcript identity, deadlines and recovery

Status: IMPLEMENTED; EXACT-HEAD CODESPACES EXECUTION REQUIRED

- Reclaimed implementation ownership only after the prior writer exceeded the repository's 900-second lease horizon; the Codespaces worker remains validation-only.
- S05 now refuses to publish a transcript unless its audio bytes match the current bound intake episode/job.
- Canonical transcript evidence records the episode, source-audio path/hash/size, intake-binding path/hash/job, AssemblyAI job/language/model identity and explicit transcript contract.
- Canonical and trace copies use validated atomic replacement; partial JSON and abandoned temporary files cannot become completion evidence.
- Upload and ordinary requests have separate finite timeouts; the poll loop has a global finite deadline. Invalid timeout configuration fails before provider work.
- `transcript-startup-v1` is an authoritative recovery validator: changed audio, changed intake bytes, foreign episode, malformed provenance or incomplete segments force S05 stale rather than silently reusing evidence.
- `test_transcript_integrity.mjs` covers current reuse, source mutation, intake mutation, foreign episode, atomic cleanup and deadline configuration; it passes in the Work scratch Node v24.19.0 runtime and is included in the hardening suite.
- Exact-head Codespaces focused/dependent/broader validation remains pending; no GitHub-hosted Actions workflow was dispatched or authorized.

## 2026-08-31 — B1-014 — Comparative music review integrity

Status: IMPLEMENTED; EXACT-HEAD CODESPACES EXECUTION REQUIRED

- Reproduced the P1 defect: the music draft reviewer listened only to the first candidate, selected it unconditionally and emitted rejection prose for alternatives it never heard.
- The review author now independently auditions every current candidate with the existing three-sample consensus route and binds each review to its candidate ID and audio SHA-256.
- Selection is deterministic from complete seven-dimension scorecards with stable tie-breaking. Missing/duplicate/stale candidate reviews fail closed.
- Rejection dimensions and notes are derived from each losing candidate's actual scorecard and listening evidence; fabricated or edited rejection prose fails verification.
- The schema-v2 attestation seals all reviewed candidate IDs plus the selected candidate/provider/task/audio hash. The apply gate rechecks those bindings before copying selected audio.
- `test_music_review_integrity.mjs` passes complete-review, best-pick, missing-review, fabricated-rejection and changed-audio-identity cases in Work scratch Node v24.19.0 and is included in hardening.
- Exact-head Codespaces focused/dependent/broader validation remains pending; no GitHub-hosted Actions workflow was dispatched or authorized.

## 2026-08-31 — B1-015 — Unified machine-reviewable media QA

Status: IMPLEMENTED; SYNTHETIC MEDIA PASS; EXACT-HEAD CODESPACES/REAL-EPISODE EXECUTION REQUIRED

- Final-media verification now resolves FFmpeg/ffprobe through explicit overrides, project-local static packages, then PATH; Codespaces' proven project-local tools are first-class rather than treated as missing.
- A successful non-candidate final verification must emit a hash-bound QA packet containing ffprobe format/stream/timing metadata, integrated loudness, loudness range, true peak, clipping risk, detected silence, tool provenance and concat/audio-mix bindings.
- Nine evenly spaced representative frames are retained as a compact contact sheet, with a browser-readable dashboard and machine-readable JSON packet.
- Clipping risk, missing audio/video, non-positive duration, missing loudness/peak metrics, failed contact-sheet generation or stale provenance fails closed before `final_media_pass.json` is published.
- S28 now declares the packet, contact sheet and dashboard as required evidence; delivery integrity revalidates all hashes, final identity, run identity and audio diagnostics.
- `test_media_qa_metrics.mjs` covers probe normalization, loudness/peak/silence parsing, clipping detection and resolver overrides.
- A real synthetic 1920x1080 H.264/AAC MP4 passed full packet generation in Work scratch FFmpeg/ffprobe: JSON packet, audio diagnostics, contact sheet and HTML dashboard were all non-empty and hash-bound.
- Exact-head Codespaces and real-episode execution remain pending; no GitHub-hosted Actions workflow was dispatched or authorized.

## 2026-08-31 — B1-016 — Portable acting-agent identity

Status: IMPLEMENTED; EXACT-HEAD CODESPACES EXECUTION REQUIRED

- Reproduced the portability defect: S02 wrote `agent: "claude"` whenever `PRODUCTION_AGENT` was unset, silently inventing a channel/tool identity.
- Production-mode publication now requires an explicit, normalized, concrete acting identity; unset, placeholder and malformed values fail before writing evidence.
- The shared identity helper supports the stricter agent boundary that rejects presenting an automated agent as `user`.
- `test_agent_identity.mjs` passes normalization and all fail-closed cases in Work scratch Node v24.19.0 and is included in hardening.
- Exact-head Codespaces and dependent production-mode execution remain pending; no GitHub-hosted Actions workflow was dispatched or authorized.

## 2026-08-31 — B1-017 — Canonical supervisor lease binding

Status: IMPLEMENTED; EXACT-HEAD CODESPACES EXECUTION REQUIRED

- Reproduced the control-plane drift: `SUPERVISOR_POLICY.json` declares a 900-second lease, while the stage journal independently reclaimed live work after 120 seconds.
- Stage-journal status, duplicate-work prevention and trust decisions now share the validated canonical supervisor lease value.
- Missing policy, unsupported schema, non-integer or undersized lease values fail closed instead of silently falling back to a competing timeout.
- `test_supervisor_policy.mjs` passes the 900-second conversion and invalid-policy cases in Work scratch Node v24.19.0 and is included in critical hardening.
- Exact-head Codespaces stage-journal recovery and broader validation remain pending; no GitHub-hosted Actions workflow was dispatched or authorized.

## 2026-08-31 — B1-018 — S04 channel-profile identity binding

Status: IMPLEMENTED; FOCUSED/DEPENDENT PASS; EXACT-HEAD CODESPACES EXECUTION REQUIRED

- Reproduced the portability defect: S04 recorded only a channel-name string, so changed `production/CHANNEL_PROFILE.md` bytes did not invalidate completed intake/recovery evidence.
- Intake binding schema v2 and intake record schema v3 now seal the canonical profile path, SHA-256 and parsed channel identity; the authoritative recovery contract is versioned `intake-startup-v2`.
- Missing, malformed, legacy-unbound, cross-profile or mutated-profile evidence fails closed; an invalid profile cannot publish the current input binding.
- Focused episode-intake, episode-restart and dependent S05 transcript regressions pass in Work scratch Node v24.19.0; the intake test is now part of critical hardening.
- Exact-head Codespaces architecture/recovery and broader validation remain pending; no GitHub-hosted Actions workflow was dispatched or authorized.

## 2026-08-31 — B1-019 — Crash-safe S09 media-plan publication

Status: IMPLEMENTED; FOCUSED PASS; EXACT-HEAD CODESPACES EXECUTION REQUIRED

- Reproduced the partial-evidence risk: the grocery S09 producer wrote `build/media_plan.json` directly, while the generic producer had a non-cleaning PID-only temporary path.
- Both domain producers now use one atomic writer with exclusive randomized temporary files, same-directory rename and fail-safe cleanup.
- Serialization failure and write/rename failure cannot replace the last complete plan or expose a partial plan as canonical evidence.
- `test_atomic_output.mjs` passes publication, replacement, failure preservation and cleanup cases in Work scratch Node v24.19.0 and is included in critical hardening.
- Exact-head Codespaces media-plan generation/validation and broader validation remain pending; no GitHub-hosted Actions workflow was dispatched or authorized.

## 2026-08-31 — B1-020 — S11 review content and authorship provenance

Status: IMPLEMENTED; FOCUSED PASS; EXACT-HEAD CODESPACES EXECUTION REQUIRED

- Reproduced the attribution defect: S11 review JSON bound only an inventory batch hash, while the attestation credited the later deterministic verifier as the reviewer rather than preserving who authored each verdict.
- Review schema v2 binds exact plan and inventory bytes plus a versioned contract hash; attestation schema v2 also binds exact review bytes and the complete author set.
- Per-item provenance distinguishes deterministic zero-candidate transcription from real independent semantic review. Any real candidate requires semantic-review provenance, and inventory, review-author and verifier run identities must be distinct.
- `library-review-current-v2` is now the authoritative S11 recovery validator; changed review bytes, stale plan/inventory, misattributed authors, incomplete coverage counts or invalid run separation fail closed.
- `test_library_review_integrity.mjs` passes contract mutation, semantic-requirement, run-separation, author-set and post-attestation mutation cases in Work scratch Node v24.19.0 and is included in critical hardening.
- Exact-head Codespaces S11 package integration and broader validation remain pending; no GitHub-hosted Actions workflow was dispatched or authorized.

## 2026-08-30 — B1-012 — Intake-only restart discovery

Status: IMPLEMENTED; EXECUTION QUALIFICATION PENDING

- Episode resolution now considers production mode, storyboard, current intake binding and active job manifests.
- Conflicting episode identities and malformed persisted manifests fail closed with source-specific diagnostics.
- Explicit EP arguments remain authoritative for deliberate recovery.
- Added `test_episode_resume_discovery.mjs` to the critical hardening suite.
- Changed/new modules passed Node module syntax parsing; behavioral execution remains pending a proven zero-minute runner.

## 2026-08-30 — B1-007/B1-013 — Codespaces partial smoke and S07 acknowledgement safety

Status: IMPLEMENTED; CODESPACES EXECUTION IN PROGRESS

- The owner established a Build-1 Codespace at exact head `5b032f568b7b0acd4ef00fdc5651e9bb9558e2d1`.
- Terminal command execution through the Codespaces in-editor Agent is proven with Node `v24.14.0` and npm `11.9.0`.
- PATH does not expose `ffmpeg` or `ffprobe`; the active Codespaces worker owns `npm ci`, canonical project-resolver inspection, project-resolved FFmpeg/ffprobe proof, and smoke/critical validation.
- Codespaces is an operational candidate but is not yet adopted as fully qualified infrastructure. No result is claimed before the exact output is retained.
- B1-013 now writes `build/briefing_ack.json` atomically and fails the S07 process if publication fails.
- The acknowledgement is bound to episode, production mode, declaration time, channel-profile bytes, creative-contract bytes and creative-contract identity.
- Recovery now validates those bindings through `briefing-startup-v1`; stale or foreign acknowledgements cannot recover S07.
- Focused stale-binding, wrong-episode, atomic-publication failure and temporary-file cleanup regressions pass in the Work scratch Node runtime.
- No GitHub-hosted Actions workflow was dispatched or authorized.

## 2026-08-30 — B1-007/B1-008 — Codespaces qualification and architecture regression repair

Status: BACKEND PROVEN; SOURCE REPAIR IMPLEMENTED; EXACT-HEAD RERUN REQUIRED

- The Codespaces in-editor Agent completed `npm ci`, resolved and executed project-local FFmpeg/ffprobe, and passed the zero-network smoke test with Node `v24.14.0` and npm `11.9.0`.
- Codespaces is therefore the proven zero-GitHub-hosted-Actions execution backend. PATH-level FFmpeg absence is not a blocker because the canonical project resolver works.
- `npm run test:architecture` separately failed at `test_architecture_regressions.mjs:627`: the render audit had lost the architecture-required explicit forbidden glitch/whip diagnostic while retaining generic fail-closed rejection.
- The repair restores the canonical `rendered a forbidden glitch/whip transition accent` failure contract for named glitch/whip accents and whip-pattern motion, while preserving generic fail-closed handling for every other unknown accent.
- Local Node syntax and focused architecture-signature checks pass. Codespaces remains validation-only and must fast-forward to the live Build-1 ref, capture the exact SHA, and rerun focused, dependent and progressively broader suites without editing source.
- No GitHub-hosted Actions workflow was dispatched or authorized.

## 2026-08-31 — B1-021 — Render cache contract identity

Status: IMPLEMENTED; FOCUSED PASS; EXACT-HEAD CODESPACES EXECUTION REQUIRED

- Reproduced the stale-reuse defect: chapter fingerprints covered content inputs but omitted render quality, frame rate, renderer-policy bytes, dependency lock and FFmpeg toolchain identity.
- Render provenance schema v2 seals a validated format/quality/fps/accelerator/FFmpeg contract; cache lookup recomputes the same contract and rejects all legacy or mismatched evidence.
- The full chapter fingerprint also binds `package-lock.json` and `build/tools/render_chapter.mjs`, so dependency or render/filter-policy changes invalidate reuse.
- Missing dependency/policy identity inputs, invalid explicit quality and unavailable FFmpeg identity fail closed rather than reusing an output under an unknown contract.
- `test_render_fingerprint.mjs` passes contract, dependency-lock, renderer-policy, legacy-unbound and malformed-contract cases in Work scratch Node v24.19.0 and is included in critical hardening.
- Exact-head Codespaces render-cache integration and broader validation remain pending; no GitHub-hosted Actions workflow was dispatched or authorized.

## 2026-08-31 — B1-022 — Cross-platform generator/render media-tool routing

Status: IMPLEMENTED; FOCUSED PASS; EXACT-HEAD CODESPACES EXECUTION REQUIRED

- Reproduced a clean-environment portability defect: `build/gen.mjs` constructed a Windows-only `ffprobe-static/bin/win32/.../ffprobe.exe` path, so the proven Linux Codespace could not execute chapter generation through the project toolchain.
- Generator FFprobe and renderer FFmpeg/FFprobe now resolve through the shared fail-closed boundary: explicit override, installed static package for the active OS/architecture, then PATH.
- The render wrapper passes the exact resolved tool paths and augmented PATH into HyperFrames while using the exact resolved probe for input/output verification and FFmpeg identity hashing.
- Invalid explicit overrides fail before media work; no fallback can conceal a mistyped override.
- `test_gen_media_tool_resolution.mjs` and `test_render_fingerprint.mjs` pass in Work scratch Node v24.19.0; both are part of critical hardening and all changed modules parse.
- Exact-head Codespaces chapter-generation/render integration and broader validation remain pending; no GitHub-hosted Actions workflow was dispatched or authorized.

## 2026-08-31 — B1-023 — Bounded Codex image provider recovery

Status: IMPLEMENTED; FOCUSED PASS; EXACT-HEAD CODESPACES EXECUTION REQUIRED

- Reproduced the recovery defect: provider/auth/quota or materialization failure wrote `nextEligibleAt: null`, and every later invocation treated that row as an active defer forever.
- Defer schema v2 binds episode, beat, route, prompt and target into a packet SHA-256 and always records a finite future eligibility time.
- The default cooldown is 900 seconds; three defers in a one-hour rolling window extend backoff until the window clears, preventing unattended hot loops without permanently disabling recovery.
- A changed prompt/target has a new identity and is not suppressed by stale failure evidence; legacy null defers are ignored rather than becoming permanent route state.
- `test_codex_image_defer.mjs` passes cooldown, expiry, packet mutation, invalid policy and rolling-window backoff cases in Work scratch Node v24.19.0 and is included in critical hardening. Producer and existing route-test syntax also pass.
- Exact-head Codespaces route/defer integration and broader validation remain pending; no live image-provider call or GitHub-hosted Actions workflow was dispatched.

## 2026-08-31 — B1-024 — Canonical transition-policy enforcement

Status: IMPLEMENTED; FOCUSED PASS; EXACT-HEAD CODESPACES EXECUTION REQUIRED

- Reproduced the policy drift: `build/gen.mjs` emitted structural accents from local constants but never loaded or validated `build/config/transition_policy.json`.
- Generation now records every emitted accent with its episode-relative time and refuses unknown/non-accent families, invalid times, excessive density, per-family overuse or insufficient separation.
- Missing, unreadable or malformed policy fields fail before the render plan is published; the generator cannot silently substitute private defaults.
- `test_transition_policy.mjs` passes allowed schedules and rejects close, dense, over-family, non-accent and malformed-policy cases in Work scratch Node v24.19.0. Changed modules parse and the test is included in critical hardening.
- Exact-head Codespaces generation, transition-audit and render-signature integration remain pending; no GitHub-hosted Actions workflow was dispatched or authorized.

## 2026-08-31 — Exact-head Codespaces qualification and live-production boundary

Status: REPOSITORY/PROVIDER-FREE PASS; REAL PRODUCTION PROOF PENDING

- Direct Work cloud-browser control took over the existing Codespace after Copilot credits were exhausted. The 15-file Copilot Keep/Undo overlay was not accepted or discarded.
- Preserved and classified the dirty primary worktree, one local commit, untracked cross-channel regression, and canonical writer lease. Repairs were validated in detached worktrees before coherent commits.
- Exact remote Build-1 head is `aef592c0da74f7376075fe147eda5cb888165f4b` after commits `f991056`, `5689794`, and `aef592c`.
- Clean exact-head S15-S30 release qualification passed. Full offline hardening passed 142/142 with one live-provider case intentionally skipped; five-round stress passed 60/60.
- Deterministic media qualification passed 14/14. The canonical resolver executed repository-local FFmpeg 7.0.2 and ffprobe 4.0.2 with status 0.
- Restart/recovery/repeatability/portability qualification passed 13/13, including the episode-neutral cross-channel fixture. All provider-free S15 tests and S15-S30 workstation acceptance passed.
- Explicit EP002 resume and cursor refresh failed closed at S02 because production mode is undeclared. No episode completion, protected approval, or semantic-review evidence was manufactured.
- **Historical requirement, superseded by the 2026-09-03 user override:** at this checkpoint the readiness registry still required three complete episodes across two contexts. Current policy instead requires only Grocery Verdict EP002 on the exact protected engine, with zero manual state/source edits, no unbounded retries, and no false completion. Real S15 semantic review and real S30 delivery remain substantive.
- No GitHub-hosted Actions workflow was dispatched or rerun.

## 2026-09-01 — Expired-heartbeat lease repair and exact-head qualification

- Starting remote head: `f1f25186161db676b4e2731df9d31316fd61753e`; repaired candidate and exact qualification head: `9fee2287da786acf13b741ce8066317a34c00187`.
- Reproduced the canonical concurrency defect: an expired 900-second heartbeat was still treated as owned when the recorded PID appeared live. A stale heartbeat alone can no longer prove an active writer.
- Repair chain: `f4a26da9` corrected lease acquisition semantics; `7a098eda` added stale unreclaimed live-PID regression coverage; `9624ee6f` and `8cfea69b` aligned supervisor assertions; `9fee2287` made the Defect 008 fresh-lease fixture deterministic without weakening malformed-release protection.
- Exact-head focused qualification passed: lease PID reuse, autopilot supervisor, supervisor policy, recovery/resume, and Defect 008 regressions.
- Exact-head critical hardening passed: **50/50**, zero failures/timeouts.
- Exact-head full hardening passed in a clean detached Codespace worktree: **142/142**, zero failures, zero timeouts, one explicit live-provider test skipped; elapsed 49.14 seconds.
- The preserved primary Codespace worktree remains at `f1f25186161db676b4e2731df9d31316fd61753e`, five commits behind at inspection, with only canonical lease state modified and no commits ahead. Validation was attributed only to the clean detached exact SHA.
- Acceptance reconciliation: B1-003, B1-005, B1-006 and B1-007 are complete from exact-head repository evidence. **The historical three-real/two-context clause recorded at this checkpoint is superseded by the 2026-09-03 user override.** B1-004 remains substantive for Grocery Verdict EP002 real production-mode execution, qualified independent S15 semantic review, real S30 evidence, and final production adversarial qualification on the exact protected engine.
- No GitHub-hosted Actions, paid overage, force push, main modification, or PR #5 merge/retarget was used.

## 2026-09-01 — B1-004 recovery-packet reconciliation and exact production block

Status: REPOSITORY PASS; HUMAN_ONLY PRODUCTION AUTHORIZATION/STATE HANDOFF REQUIRED

- Starting head `e57f6b835138d76df227cbac328af0f082ad335f`; recovery-packet repair head `d3fc07ec063896ad78e43be059694beb46b44816`.
- Reproduced durable-state drift: `production/NEXT_STEP.md` still claimed the historical S11/S12 canary boundary even though the authoritative Build-1 state records a fail-closed S02 production-mode boundary.
- Replaced the stale packet with the then-current B1-004 sequence: deliberate supported production-mode selection, resume only from the workspace holding canonical real EP002 state, qualified independent S15 semantic review, then the **now-superseded** three-episode/two-context real S30 requirement. Under the 2026-09-03 user override, only Grocery Verdict EP002 exact-engine S30 proof remains a real-production requirement. No approval, episode identity, or completion was manufactured.
- Clean detached Codespace validation at exact `d3fc07ec063896ad78e43be059694beb46b44816`: production-readiness registry test PASS; S15-S30 handover/wiring test PASS; full offline hardening **142/142**, zero failures/timeouts, one explicit live-provider skip, 48.37 seconds.
- Primary Codespace state remains preserved. The clean Codespace contains no real EP002 job/cursor or `FINAL_STATUS.json`, and `build/runtime/build_delegation.json` is absent.
- The production-mode contract accepts `PRODUCTION_AGENT=agent` only with an active user-delegated build authority, or `PRODUCTION_AGENT=user` only from an interactive user terminal. Neither authority nor the real episode workspace is available to this automation.
- Precise HUMAN_ONLY_BLOCK: the user must deliberately choose/approve one supported EP002 production mode and provide access to the canonical real EP002 workspace/job state. After that single authorization/state handoff, the supervisor can resume autonomously through the remaining S15 and S30 evidence tiers.
- No GitHub-hosted Actions, paid overage, force push, main modification, or PR #5 merge/retarget was used.

## 2026-09-01 — B1-004 — Codex-only real-media integration qualification and autonomous recovery

Status: IN PROGRESS

User direction:

- Codex-only execution is authorized for Build-1 engineering.
- Real EP002 is deferred until after user integration; its absence is not a blocker.
- Lawfully sourced real media, generated media and deterministic fixtures may be used to stress-test and harden the reusable agent.
- Qualification must not be labeled real EP002 or `PRODUCTION_PROVEN`.

Exact-head evidence at `8dd3daa9f8bc7a58144d202e1986cdd12a7688ca`:

- rights-recorded real-media integration PASS with 26 Pexels-sourced assets: 13 videos and 13 stills;
- real-video/still plus owned-SFX render packets passed FFprobe identity, ebur128 loudness, silence and peak diagnostics;
- critical hardening 51/51 PASS;
- full offline hardening 143/143 PASS, zero failures/timeouts, one explicit live-provider test skipped;
- five-round stress 60/60 PASS;
- restart/recovery, repeatability, cross-profile/channel and S15-S30 contract regressions remained green.

Recovery evidence:

- the stopped Codespace was restarted without discarding the dirty primary lease file or clean detached worktree;
- the prior heartbeat at 2026-09-01T08:56:28.309Z was expired under the 900-second policy and its process was gone after restart;
- ownership was reclaimed through `AutopilotSupervisor.acquireLease` from the repaired exact-head implementation, not by hand-editing lease state;
- current canonical owner: `work-codex-qualify-20260901-1224`.

Next:

- complete the final source-level adversarial architecture/bloat audit;
- repair only evidence-backed gaps and rerun focused/dependent/full/stress suites at the resulting exact SHA;
- qualify autonomous event/hourly recovery after the Codespace restart;
- retain real EP002 and `PRODUCTION_PROVEN` as explicit post-integration production evidence.

