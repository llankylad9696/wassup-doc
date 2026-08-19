# AGENTS.md — HyperFrames suite project (read me first, ANY agent: Claude Code, OpenAI Codex CLI, or other)

## Current Phase 3.4 normal-production override

The persistent supervisor owns prepare, configured production mode, preflight, recovery, S25
guarded assembly, QA, delivery completion, and S30 non-destructive close. Start normal production
with `npm.cmd run autopilot -- --watch`; do not ask a user to manually declare mode or run preflight
for each project. Manual mode/preflight commands are diagnostics or maintenance routes. User-only
gate reapproval remains user-only by default; this build may use the explicit, auditable delegated
authority described below. The separate optional destructive-reset authorization remains user-only;
neither final-render acceptance nor reset is required for normal S28-S30 delivery completion.

Codex CLI reads this file the way Claude Code reads CLAUDE.md. Both files route to the SAME
master docs — nothing in this suite is agent-specific: every tool and gate is a plain Node
script, all state lives in files. Set env `PRODUCTION_AGENT=codex` (or your agent name) so
state.mjs attributes your entries; default is `claude`.

## Model-cost and escalation boundary (hard project rule)

Routine production and monitoring must use deterministic project code first, then the cheapest
capable configured worker. Bulk text work routes through the OpenCode Go cheap families; high-volume
visual narrowing uses the configured Gemma lane; stronger multimodal models are reserved for the
independent judgments that require them. The project must never silently escalate to Sol.

Sol is an explicit human-paused escalation only: it may be selected for a named architecture,
security, or irreversible cross-system decision, but it must never monitor a job, poll a stage,
run routine fixes, review ordinary batches, or remain selected after that bounded decision.
If the current agent cannot change the model or a task would require Sol, it MUST pause and tell
the user the exact model/reasoning level and the reason before continuing. This rule survives
account changes and new sessions; `build/config/worker_orchestration.json` and its regression
test are the machine-readable enforcement point.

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

Legacy manual-agent contract (diagnostic/maintenance reference only; superseded for normal production by the Phase 3.4 override above):
- **PRODUCTION MODE FIRST (stop #0).** No `build/production_mode.json` for the current episode
  → ASK THE USER which mode (`claude-only` | `codex-only` | `claude+codex`) and run
  `npm run mode -- <mode> --episode EPxxx`. briefing/guard_snap/pipeline-contract all refuse
  to run without it. Mid-episode switches only via `--switch --reason "<substantive>"`.
- `npm run preflight` MUST PASS before any episode work. First choice always — no silent
  fallbacks; the skill invocation map is master §14.
- Four intentional user-facing stops: mode declaration; image-prompts (user handoff in
  claude-only; GPT Image 2.0 generation in codex modes — the SAME prompts .md, same
  branded/alpha spec); gate reapproval whenever a HARDCODED gate file changes; and final
  acceptance, which is two separate user messages. A `BLOCKED.md` pause is a fifth, conditional
  stop. Full classification with code citations: `build/audit/DOCTRINE_CONFLICTS.md` §B.
  (Corrected 2026-08-07 — this line said three and omitted gate reapproval.)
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
- **GATE-CODE INTEGRITY (2026-07-18 hardened contract, with explicit build delegation):** the
  persistent `build/gate_manifest.json` is created or reapproved by an interactive user terminal
  with `PRODUCTION_AGENT=user` by default. The sole temporary exception is the explicit durable
  user-delegated development-build authority in `build/runtime/build_delegation.json`: while it is
  active, `PRODUCTION_AGENT=agent` may re-pin a genuinely changed, clean committed protected
  baseline through the same route. Such approvals are always attributed as `agent` with
  `authority=delegated-by-user` and a delegation ID; they are never recorded as user approvals.
  The delegation automatically revokes at S30 project close, and `npm run preflight -- --final`
  fails while it remains active. Normal mode declarations verify and preserve the baseline; reset
  never deletes it.
  `GATE_FILES_HARDCODED` now contains every correctness judge (`audit_*`, `verify_*`,
  `validate_*`), policy JSON, token-minting orchestrator, destructive authorization tool, package
  trigger, stage/gate mechanism, regression test, user-only allowlist, and doctrine document.
  These files can change only after explicit user approval, a dedicated defect-citing commit, and
  either the normal user-only `npm run mode -- --reapprove-gates --reason "..."` command or the
  narrowly scoped active build-delegation route above. An agent must never impersonate the user,
  mint a delegation, approve without a changed protected baseline, or carry the delegation into
  normal/final production.
  `GATE_FILES_AUTO` is restricted to producers and retrieval/materialization plumbing whose output
  is independently judged by HARDCODED gates. AUTO drift may self-repin only from a clean commit
  and is permanently ledgered with that commit and before/after hashes; uncommitted AUTO drift
  fails closed. Moving a file between tiers is itself HARDCODED. Always inspect the exact lists
  before editing. `build/approved_designed_assets.json` is USER-ONLY/HARDCODED.
  **Gate integrity is CHANGE control, not RUN control (2026-08-08, recorded as the intended
  production contract).** Every `--reapprove-gates` in this project's history so far has come from
  modifying the agent itself — engine code, gate semantics, schemas, invariant-sensitive logic —
  which is exactly when a human must re-establish the trusted baseline. It is NOT what a healthy
  production run looks like. The end state is one command or UI action producing an episode
  top to bottom with no approval prompts:

      NORMAL PRODUCTION:  approved engine + approved profiles/config + episode inputs
                          -> startup integrity verification -> PASS -> unattended execution
      INTEGRITY MISMATCH: protected engine changed unexpectedly -> FAIL CLOSED, do not produce
      ENGINE/POLICY EDIT: deliberate change to protected files -> drift detected
                          -> explicit integrator/user reapproval of the new baseline

  Runtime variation — a different episode, topic, niche, language, channel, format, media set or
  pacing — must resolve through approved runtime profiles and context, never by editing a HARDCODED
  engine file. If a new episode cannot be produced without a reapproval, that is a defect in where a
  decision lives, not a property of the gate system. This is the reason channel/niche/audience/format
  decisions keep being moved out of universal code. Deliberate human checkpoints that remain later
  (final publish approval, credential changes, major policy changes, LOCKED profile edits) are
  product decisions, not engine limitations. Do not redesign the gate system to achieve this; it is
  recorded here so later autonomy work does not quietly turn change-control gates into runtime gates.

  `stage_runner.mjs` accepts only exact HARDCODED package-script stage/child prefixes.
  `requireStageContext()` validates the random capability hash, fresh heartbeat, and process
  owner; copied run IDs and static environment markers are not authority.
- **SOURCING PIPELINE HAS BUILT-IN INCREMENTAL CACHING (2026-07-18) — do not defeat it by
  guessing workarounds when something is slow or fails partway:**
  - `fetch_history_media.mjs --strips` skips re-downloading, re-hashing, and re-running ffmpeg on
    any candidate whose `reviewEvidence.batchHash` already matches the current batch and whose
    artifact file is intact — a partial fix-and-retry cycle (a handful of items out of hundreds)
    is now fast. If a run seems slow, it is materializing something genuinely new/changed, not
    redoing cached work.
  - `fetch_history_media.mjs --candidates` reuses an item's ENTIRE prior-batch record verbatim
    (zero network calls) when that item's search-relevant fields (`beatId`, `allocationId`,
    `rung`, `tier`, timeline bounds, `mustShow`/`mustAvoid`, `searchPasses`, etc.) are
    byte-identical to the immediately-prior `candidates.json`. Adding one new allocation to a
    300-rung plan no longer re-searches the other 299 — only run `--candidates` after a plan
    change; it will be fast for anything unchanged.
  - A selected pick that silently fails to materialize (most often the ~150MB review-download
    size cap) now prints a loud, unmissable `SELECTED PICK EXCEEDS REVIEW CAP` warning at
    `--strips` time, and `history:review`'s error names the exact cause instead of a generic
    "artifact missing, rerun --strips" (which can never fix a size-cap skip — pick a different,
    smaller real candidate instead of re-running the same command).
  - `verify_media_review.mjs` hard-caps a SELECTED item's `shortlist.json` entry at 5 candidate
    IDs (pick + up to 4 genuine comparisons) — `--strips` materializes every listed ID, so a
    padded shortlist is real wasted time, not a style nit. Keep shortlists minimal by design, the
    gate now enforces it.
  - HTTP 429 (any provider) and Unsplash's 403-flavored rate limit get the SAME retry budget (5
    attempts, backoff up to 60s, honors `Retry-After` when present) — a sustained throttle window
    on a large batch should ride out on its own; don't manually retry the whole command in a loop
    if you see 429s, let the built-in retry work.
  - **Hard-failed candidate acquisition is resumable:** `--candidates` writes
    `assets/history/_review/candidate_checkpoint.json` after each completed item as explicitly
    `interrupted-not-usable` evidence. A terminal failure still cannot publish a usable partial
    `candidates.json`, but the next run may reuse byte-identical completed item records from that
    checkpoint instead of discarding successful work. Do not delete the checkpoint merely because
    the failed batch itself is correctly unusable.
  - If a background sourcing/apply command shows a live stage-journal heartbeat but near-zero CPU
    time for many minutes with no new files appearing on disk, it is very likely hung (not merely
    slow) — safe to kill (`fetch_history_media.mjs`'s downloads/writes are atomic temp+rename) and
    retry fresh rather than waiting indefinitely.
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
- ASSEMBLY (slice/render/concat/ytmeta) is owned by the OUTER SUPERVISOR in EVERY mode through
  `npm.cmd run run:episode -- EPxxx`; it routes the resulting `build/RUN_SUMMARY.md` through
  deterministic S26-S30 completion, never the raw log. handoff_guard blocks render/concat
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
- On any outer-supervisor assembly failure, follow `RUN_FAILURE_PLAYBOOK.md`. Read
  `build/RUN_SUMMARY.md` first, classify the failed stage, and fix its producing artifact or
  generator. Never retry unchanged, never substitute unrelated media, and never edit a gate.
- **Every background/gated stage job, on every machine this repo is checked out on:** follow
  `RUN_FAILURE_PLAYBOOK.md`'s "no stuck jobs, no stale state, no waiting for a human check in"
  section before launching, while watching, and while recovering any background stage command.
  This is standing doctrine, not this-session memory — check `build/stage_journal.json`'s
  `active` map before launching, pair every background launch with an active stall-detecting
  watchdog, self-recover a genuine hang without being told to "check in," and never let a
  per-episode or cross-checkout artifact go stale-read.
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
- **GENERATED IMAGE FLOOR:** automatic generated stills are residual-only after terminal attested
  exhaustion and use Pollinations; AI33 is not an automatic still-image fallback. Codex's connected
  image generator/GPT Image route is not the normal automatic S17 route. Direct/bare OpenAI API
  generation is refused. Existing registration and independent review remain mandatory. Native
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

- **OPTIONAL DESTRUCTIVE RESET + NO-ARCHIVE:** Normal production completes non-destructively through S28-S30. Only when optional destructive workspace reset is requested, ask the user
  whether it passes. A first affirmative reply only records `FINAL RENDER PASSES` through
  `npm run final:accept -- EPxxx --mark-pass --confirmation "FINAL RENDER PASSES"`; it never
  deletes anything. Then ask separately: “Are you sure the final is accepted and I can reset
  the workspace?” Only a later explicit second reply authorizes the token-bound reset with
  confirmation `FINAL ACCEPTED - RESET WORKSPACE`. No command can combine both phases. Reset
  permanently deletes every episode download, pulled candidate, generated image/audio, review
  artifact, source input, intermediate render, log, and old archive. It creates no archive and
  preserves only `videos/EPxxx/EPxxx_FINAL.mp4` plus reusable project infrastructure.
