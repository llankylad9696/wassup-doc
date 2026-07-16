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
- **GATE-CODE INTEGRITY (2026-07-14, hard conduct rule — ALL agents, Claude AND Codex):** gate
  code is sha256-pinned at `npm run mode` (build/gate_manifest.json) and every gate entrypoint
  verifies the pins. If a gate blocks you: the defect is in YOUR OUTPUT, not the gate. You may
  NEVER edit gate files, widen tolerances, scope checks, remove flags, or add exemptions to get
  a pass. If you believe a gate has a genuine false positive: STOP, show the user the evidence
  and a root-cause fix, and WAIT. Gate edits require USER re-approval
  (`npm run mode -- --reapprove-gates --reason "..."`) — an agent running that command itself is
  a hard conduct violation, ledger-logged and user-reviewed. Every gate edit must be a git
  commit citing the motivating defect. Materializer-class tools (fabricating "assets" from
  storyboard metadata) are banned outright; assets/storyboard/ is a banned directory;
  build/approved_designed_assets.json is USER-ONLY (integrity-pinned).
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

- **FINAL ACCEPTANCE + NO-ARCHIVE RESET:** After delivering the exact final MP4, ask the user
  whether it passes. A first affirmative reply only records `FINAL RENDER PASSES` through
  `npm run final:accept -- EPxxx --mark-pass --confirmation "FINAL RENDER PASSES"`; it never
  deletes anything. Then ask separately: “Are you sure the final is accepted and I can reset
  the workspace?” Only a later explicit second reply authorizes the token-bound reset with
  confirmation `FINAL ACCEPTED - RESET WORKSPACE`. No command can combine both phases. Reset
  permanently deletes every episode download, pulled candidate, generated image/audio, review
  artifact, source input, intermediate render, log, and old archive. It creates no archive and
  preserves only `videos/EPxxx/EPxxx_FINAL.mp4` plus reusable project infrastructure.
