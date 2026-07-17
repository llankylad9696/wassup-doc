# AGENTS.md — HyperFrames suite project (read me first, ANY agent: Claude Code, OpenAI Codex CLI, or other)

Codex CLI reads this file the way Claude Code reads CLAUDE.md. Both files route to the SAME
master docs — nothing in this suite is agent-specific: every tool and gate is a plain Node
script, all state lives in files. Set env `PRODUCTION_AGENT=codex` (or your agent name) so
state.mjs attributes your entries; default is `claude`.

To start or resume work ("resume from where you were", "continue the rest of the job"),
read IN ORDER — this is the cross-agent resume path; a session in one CLI can die mid-episode
and a session in the other CLI continues from here:
1. `CLAUDE.md` (channel deltas — applies to every agent, not only Claude)
2. `PRODUCTION_MASTER.md` (the ENTIRE production standard — pipeline, rules, audits, contract)
3. `PIPELINE_STATE.md` (exact current position + NEXT STEPS, each entry stamped with the agent
   that did it) — then continue from its next unchecked step through to the next user stop.
4. `build/STAGE_STATUS.md` when present (atomic tool checkpoint: last completed stage,
   active/interrupted run, actor, heartbeat, evidence hashes, command, and exact next action).
Or simply follow `SESSION_START_PROMPT.md` (agent-neutral) / `START_HERE.md`.

Hard contract (from the master, non-negotiable, identical in every mode and for every agent):
- **PRODUCTION MODE FIRST (stop #0).** No `build/production_mode.json` for the current episode
  → ASK THE USER which mode (`claude-only` | `codex-only` | `claude+codex`) and run
  `npm run mode -- <mode> --episode EPxxx`. briefing/guard_snap/pipeline-contract all refuse
  to run without it. Mid-episode switches only via `--switch --reason "<substantive>"`.
- `npm run preflight` MUST PASS before any episode work. First choice always — no silent
  fallbacks; the skill invocation map is master §14.
- Three user-facing stops only: mode declaration, image-prompts (user handoff in claude-only;
  GPT Image 2.0 generation in codex modes — the SAME prompts .md, same branded/alpha spec),
  and final-MP4-done.
- **AUTONOMOUS BY DEFAULT (2026-07-17, user-directed):** every review/audit/verification stage
  NOT listed as one of the three stops above runs autonomously — the agent IS the independent
  reviewer. This includes `media:library-review`, `history:review` (the independent-media-critic
  role: inspect strips/previews, write `selections.json` + `review_attestation.json` in a
  genuinely separate stage run from the producer), storyboard revision/critic passes, semantic
  frame QA, and every `audit_*`/`verify_*` gate. Never pause to ask the user to look at strips,
  a storyboard draft, or an audit result — run the check, and if it fails, diagnose and fix it
  yourself and re-run. Escalate to the user only when: (a) genuinely blocked (missing/expired
  credential, an external provider down beyond retries, a HARDCODED gate file — see below —
  needs to change), (b) the fix requires a decision only the user can make (a creative/business
  call no amount of hardened checking resolves), or (c) something is wrong in a way the existing
  checks did not anticipate and you are not confident an automated fix is safe. When in doubt,
  a short proactive note plus your recommended fix beats silence, but do not ask permission for
  normal-course passes, reruns, or self-corrections within the existing rules.
- **Image gates are ENGINE-AGNOSTIC**: every AI image — NanoBanana or GPT Image 2.0 — goes
  through ffprobe rgba verification and `npm run cutout`; logos through Gate 2C; AI-gen filler
  b-roll through the relevance scorecard with `verified_content`. No trust-without-verification.
- **STILL TREATMENT IS A LOCKED EDITORIAL DECISION:** every sourced or generated still follows
  `build/config/image_treatment_policy.json` plus the selected niche style profile. The agent
  chooses 2.5D parallax only with a real foreground layer, contextual evidence for proof/archive
  beats, layered blur for a single flattened image, or collage-build with 3–5 distinct images;
  texture is only a modifier. `motionTreatment` + substantive `motionRationale` are mandatory,
  no still is static for >3s, and gen may never silently replace the locked treatment.
- After EVERY completed pipeline step, update `PIPELINE_STATE.md` (done + next, naming which
  agent is mid-task). That file is the shared memory across agent instances — if you don't
  write it, the next agent (either CLI) is blind.
- Run `npm run audit -- videos/<Ep>/chapters --full` before any render; all gates must PASS.
- **ATOMIC STAGE TRIGGERS:** production npm scripts run through `stage_runner.mjs`, which writes
  `build/stage_journal.json` and `build/STAGE_STATUS.md` at START, heartbeat, PASS, and FAIL.
  Never remove the wrapper or launch an equivalent production stage around it. A fresh active
  heartbeat must not be duplicated; a stale record is an interrupted run whose exact idempotent
  stage is resumed from the last completed checkpoint. This journal supplements, but never
  replaces, the stricter committed evidence recorded by `state.mjs`.
- **GATE-CODE INTEGRITY (2026-07-14, hard conduct rule; rescoped 2026-07-17 into two tiers —
  ALL agents, Claude AND Codex):** gate code is sha256-pinned at `npm run mode`
  (build/gate_manifest.json) and every gate entrypoint verifies the pins via
  `build/tools/lib/gate_integrity.mjs`. That file's `GATE_FILES_HARDCODED` list (the gate
  mechanism itself, the invocation ledger, `state.mjs` anti-fake-completion, `final_acceptance.mjs`,
  `handoff_guard.mjs`, mode/stage tracking, `package.json`, and the doctrine docs) can ONLY change
  with USER re-approval (`npm run mode -- --reapprove-gates --reason "..."`) — an agent running
  that command itself is a hard conduct violation, ledger-logged and user-reviewed. Every such
  edit must be a git commit citing the motivating defect. `GATE_FILES_AUTO` (every audit, verify,
  storyboard, review, sourcing, provider, render, and concat file plus policy JSON) is still
  hash-tracked and every drift is permanently logged to the invocation ledger with before/after
  hashes, but self-repins with no blocking human action — fix a genuine defect there, run
  `npm test:architecture` and `npm test:providers` to confirm nothing broke, commit citing the
  defect, and continue; do not wait for reapproval. If you are ever unsure whether an AUTO-tier
  change preserves the user's actual intent (loosens what counts as a pass, changes a stated
  rule) rather than just fixing a bug, treat it as HARDCODED-grade and ask first — the split is a
  floor on required approval, not a ceiling on your judgment. Materializer-class tools
  (fabricating "assets" from storyboard metadata) are banned outright; assets/storyboard/ is a
  banned directory; build/approved_designed_assets.json is USER-ONLY (integrity-pinned, HARDCODED
  is a fixed list — moving a file between tiers is itself a HARDCODED-file edit).
- Semantic frame QA is mandatory before concat: `npm run audit:semantic -- EPxxx` extracts one
  frame per beat; review EACH frame against its final.json intent and record substantive
  verdicts in build/semantic_qa_pass.json; `--verify` (auto-run by visualqa) enforces 100%
  coverage and zero FAILs.
- TRANSCRIPTION (master §2 step 2, MANDATORY): ALWAYS
  `npm run transcribe -- TH_Converted.mp3 --language <xx> --output_dir videos/EpXXX/build/transcript/`
  (AssemblyAI). NEVER a local fallback unless AssemblyAI returns a key/quota error — then STOP
  and tell the user; no silent fallback.
- Assets follow the sourcing hierarchy (master §7): own library → `npm run stock` →
  `npm run logos` → `npm run openmedia`/`archive`/`nasa` → AI prompts LAST. All selections need
  the multidimensional scorecard (master §0d) — single-score records are retired everywhere.
- Storyboard is staged and machine-gated: structured semantic beats + query families at draft,
  independent critic subagent at review, sequence audit + scorecard checks at lock,
  `npm run storyboard:compile` before authoring data.mjs (guard verifies drift before gen).
- ASSEMBLY (slice/render/concat/ytmeta) is handed to the USER in EVERY mode:
  `cd "<this project root>"; node build/tools/run_episode.mjs EPxxx` — the agent afterwards
  reads ONLY `build/RUN_SUMMARY.md`, never the raw log. handoff_guard blocks render/concat
  processes not spawned by run_episode.mjs regardless of which agent tried.
- After every MANUAL step: `npm run state -- step "<name>" --status done --evidence "<path>"
  --commit "<sha>"`. Errors/fixes: `npm run state -- log "<msg>" --level error|fix` (feeds
  LESSONS.md — read it before starting).
- **ANTI-FAKE-COMPLETION GATE (2026-07-14, hard conduct rule — Claude, Codex, any agent, no
  exceptions):** `state.mjs step|render --status done` is REFUSED at the code level unless you
  pass `--evidence "<path>"` (a real artifact this step produced/modified, on disk) AND
  `--commit "<sha>"` (a real git commit containing that artifact, made after this subject's
  STEP START). There is no flag or env var an agent can pass to bypass this. Internal `--auto`
  additionally requires an approved producing tool, the live atomic stage ID, and its random
  capability whose hash was journaled by `stage_runner.mjs`; the producer's verified exit code
  is the evidence. An agent typing `--auto` or setting an environment marker cannot mint that
  capability and is refused. This
  exists because a background agent previously reported a completed production stage while
  having made zero commits and zero on-disk changes — PIPELINE_STATE.md must be verifiably
  ground-truth for cross-agent (Claude ⇄ Codex) resume, not a self-report. If you cannot
  produce real evidence + a real commit for a step, the only valid call is `--status fail
  --note "<blocker>"` — never a bare "done" you talk yourself into.
- **SYMMETRIC REPORTING (both directions):** whichever agent is mid-episode must leave
  PIPELINE_STATE.md in the same state a resuming agent of the OTHER CLI would need — same log
  format, same evidence/commit proof, same LESSONS.md discipline. Codex must follow this
  contract identically to Claude (see `PRODUCTION_AGENT=codex` above); there is no reduced or
  alternate reporting standard for either tool. A session that starts in Codex must be
  resumable in Claude and vice versa purely from these files, with zero extra context.
- No rudimentary fallbacks: fix the root cause or write build/BLOCKED.md and wait for the user.
- RETENTION/AVD are the #1 goals: no looping b-roll ever; hook rules (master §4) are strict.
- On any user-owned assembly failure, follow `RUN_FAILURE_PLAYBOOK.md`. Read
  `build/RUN_SUMMARY.md` first, classify the failed stage, and fix its producing artifact or
  generator. Never retry unchanged, never substitute unrelated media, and never edit a gate.
- Before sourcing, run `npm run media:preflight`. Every agent must try the complete configured
  provider suite in sourcing-hierarchy order; Pexels/Pixabay are not the whole API layer.
  Zero candidates from a provider whose network check failed is an infrastructure failure,
  not evidence that relevant media does not exist.
- **CONTEXTUAL EXHAUSTION BEFORE FALLBACK:** every API rung must execute all three ordered search
  passes (`literal-subject`, `visible-action`, `contextual-substitute`), with at least two concrete
  non-placeholder queries per pass, across every enabled capable provider. A truthful substitute
  may communicate the spoken context without repeating the noun literally. No miss can unlock
  the next rung without machine-complete provider/pass coverage and an independent exhaustion
  attestation. Generation remains last and cannot be preselected by placeholder or weak searches.
- **DOCUMENTARY EVIDENCE PROFILE:** history/documentary plans use `documentary-evidence-first`
  and add named-entity, date/era, location, primary-source-artifact, and archival-audiovisual
  passes. NARA/LOC/Wikimedia/Europeana/DPLA/Smithsonian/Internet Archive/Trove (when enabled)
  are reviewed before open media or stock. Every evidence pick preserves citation/date/rights,
  exact fact supported, and story function. Stock cannot be labeled as primary evidence.
- **GENERATED IMAGE FLOOR:** Codex uses its connected image generator; no separate OpenAI API key
  is required; Claude may use only AI33. Direct/bare OpenAI API generation is refused. Native
  4K is not required. Landscape stills must be at least 1600x900 (portrait
  900x1600) and independently verified clear, artifact-free, text-readable, and usable at 1080p.
- **CURRENT MEDIA-FIRST ORDER (schema v3; identical in Claude/Codex):** `media:preflight` ->
  write and run `media:plan` -> `media:library` -> separate `media:library-review` -> unified
  provider candidates -> current previews/strips/waveforms -> separate `history:review` ->
  apply -> `media:census` -> three distinct storyboard revision/review stages -> lock/compile.
  Every API route in package.json converges on the unified engine. Never first-result pick,
  never commit a partial failed-provider batch, never descend without a machine-attested miss,
  and never generate before all earlier applicable rungs have genuinely failed. See the
  current override at the top of `PRODUCTION_MASTER.md`; it supersedes older sourcing prose.
- **SHARED MEDIA REUSE LIBRARY (2026-07-17):** `build/tools/media_library.mjs` is a canonical,
  cross-project cache (shared by TQP hyper and every sibling, absolute-pathed so it is the same
  physical files regardless of which project is running) of media that has already been
  genuinely independently reviewed and applied. `fetch_history_media.mjs` offers matching
  library entries back into the candidate pool automatically before any fresh provider search —
  a real match still goes through the same selection schema, it just skips redundant
  search/strip work. Every successful apply registers its file into the library. If the project
  determines a library entry is wrong (bad subject match, revoked rights, superseded pick),
  remove it via `removeEntry()` rather than leaving a dangling bad reference for future episodes.

- **FINAL ACCEPTANCE + NO-ARCHIVE RESET:** After delivering the exact final MP4, ask the user
  whether it passes. A first affirmative reply only records `FINAL RENDER PASSES` through
  `npm run final:accept -- EPxxx --mark-pass --confirmation "FINAL RENDER PASSES"`; it never
  deletes anything. Then ask separately: “Are you sure the final is accepted and I can reset
  the workspace?” Only a later explicit second reply authorizes the token-bound reset with
  confirmation `FINAL ACCEPTED - RESET WORKSPACE`. No command can combine both phases. Reset
  permanently deletes every episode download, pulled candidate, generated image/audio, review
  artifact, source input, intermediate render, log, and old archive. It creates no archive and
  preserves only `videos/EPxxx/EPxxx_FINAL.mp4` plus reusable project infrastructure.
