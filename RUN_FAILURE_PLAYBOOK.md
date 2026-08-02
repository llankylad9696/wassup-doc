# Run failure playbook — Claude and Codex

Read `build/RUN_SUMMARY.md` first. Do not retry a failed assembly unchanged and do not inspect
the raw run log unless the summary is insufficient. Gates stay fail-closed; fix the producing
artifact or generator, never the gate.

## Standing doctrine: no stuck jobs, no stale state, no waiting for a human "check in"

This section is binding for every future session, on any machine this project directory is copied
to. It is not this-instance operator memory — it is how this project must always be run. If you
are Claude or Codex resuming this project with zero prior context, follow this exactly.

**1. Never fire a background job against a gated stage without checking the lock first.**
Every `npm run <stage>` invocation is wrapped by `build/tools/stage_runner.mjs`, which records a
single active run per stage in `build/stage_journal.json`'s `active` map (keyed by `runId`, with
`stage`, `pid`, `startedAt`, `command`). Before launching a new background attempt on a stage,
read that file and confirm no `active` entry exists for the stage you're about to run. Launching
a second attempt while one is still in flight does not queue or retry — it throws
`stage <name> already has a fresh active run <id>` and wastes the whole attempt. This was the
actual root cause of a real multi-hour stall on 2026-08-02 (three separate background image-
generation batches launched back-to-back-to-back, each colliding with the previous one's still-
live lock, none of it a pipeline bug — pure orchestration error). Discipline: one job per gated
stage at a time, always confirmed via the journal before launch, never "fire and hope."

**2. Never passively wait on a background job.** A backgrounded stage command must always be
paired with an active watchdog (the `Monitor` tool, or an equivalent polling loop), not a bare
"I'll check back later" or, worse, waiting for the human to say "check in." The watchdog must:
   - Detect real completion (`ALLDONE`/exit-code sentinel in the log) — the normal path.
   - Detect a **stall** independently: if the log file has not grown for longer than the stage's
     expected worst-case duration (a reasonable default is 5-6 minutes of zero growth for any
     network-bound stage; render/render-adjacent stages may legitimately run longer — use
     `build/STAGE_STATUS.md`'s own heartbeat cadence as the reference, not a guess), that is a
     hang, not "still working." Report the exact filesystem/log evidence, not a vibe.
   - On a genuine stall: do not keep waiting and do not launch a duplicate attempt next to it.
     Identify the actual OS process via `build/stage_journal.json`'s recorded `pid` for the
     active run (cross-check with `tasklist` / `ps` that it's still really alive — a dead PID
     under a stale-but-unreleased lock is a different, cheaper case, see point 3), kill it, and
     only then start one clean replacement run.
   - The point of this section: the agent self-detects and self-recovers a hang inside the run,
     the same run, without the user needing to say the words "check in." Every "check in" from a
     human is a signal that this doctrine was not followed — treat it as a bug in how the prior
     turn was run, not a normal cadence to expect.

**3. Stale locks left behind by a killed/crashed process are expected and self-heal — verify
that, don't hand-edit around it.** `stage_journal.mjs`'s `beginStage()` already checks
`process.kill(pid, 0)` liveness (`isAlive`) before honoring an `active` entry: if the recorded pid
is genuinely dead, the next run recovers immediately regardless of the entry's age; if the pid is
alive and the entry is under ~2 minutes old, it correctly refuses to double-run. Never hand-edit
`build/stage_journal.json` to force-clear an entry — killing the actual stuck OS process (and
confirming via `tasklist`/`ps` that it's gone) is enough; the framework's own liveness check does
the rest on the very next invocation. If a lock ever fails to self-clear after its owning process
is confirmed dead, that is a real bug in `stage_journal.mjs` worth reporting, not something to
route around by editing the journal file.

**4. No artifact may ever be stale-carried across episodes or across a fresh checkout of this
project.** Every per-episode working artifact under `build/` and `assets/history/_review/` is
scoped by the episode id (`episodeFrom()` in `lib/stage_journal.mjs` — never a hardcoded episode
literal, enforced by `test_execution_blueprint.mjs`) and by the immutable candidate `batchHash`
that stamps `candidates.json`/`shortlist.json`/`selections.json`/`misses.json` together (see the
`4144d5d`/`c24a528`/`b3e7fbc`/`a273a5b`/`81d31e0` commit lineage on `resolve_review_gaps.mjs` —
this exact class of cross-run staleness has been hardened repeatedly and must stay hardened, not
be reintroduced). If any of those review-chain files exist without a batchHash matching the
current `candidates.json`, treat them as absent and regenerate from the stage chain
(`history:candidates` -> `history:shortlist` -> `history:strips` -> `media:review:llm` ->
`history:review` -> `history:apply`) — never read through a stale one. `final_acceptance.mjs`/
`reset_episode.mjs` already delete all pulled/generated per-episode media on acceptance
specifically so a fresh episode never inherits another episode's working state; do not add a
"reuse across episodes" shortcut anywhere in this chain.

**5. Two independent enforcement points for the same constraint will eventually disagree — expect
it, and always resolve at the terminal fallback tool, never by re-running the same widen cycle
indefinitely.** The asset reuse-cap/spacing check in `author_stock_shortlist.mjs` (shortlist-
authoring time) and the identical check in `llm_review_media.mjs` (review time) can legitimately
converge on the same contested candidate for two different beats and oscillate — this is not a
bug to "fix" by picking a winner by hand each time; `build/tools/resolve_review_gaps.mjs`
(`npm run media:review:resolve-gaps`) is the already-built terminal resolution (documented-miss /
generated-image fallback using already-fetched candidates, no new search). If `history:candidates`
auto-widen reports the same beat as a gap twice in a row, stop widening and run
`media:review:resolve-gaps` instead of looping a third time.

**6. Provider outages are real and routine — verify independently, then route around, never
retry a dead endpoint blindly.** Before retrying a failed network stage more than twice, verify
the actual endpoint directly (`curl -m <timeout> ...` against the literal URL the tool logged, or
`nslookup` for DNS-class failures) so you know whether you're looking at a transient blip, a full
outage, or a wrong assumption in the calling code. `build/tools/lib/env.mjs`'s `loadEnv()` reads
credentials straight from the `.env` **file** on disk — shell-level `env -u VAR` or
`VAR= npm run ...` has **no effect** on it; the only way to force a different credential/route for
one run is to actually edit `.env` (back it up first, restore it immediately after, never leave a
credential permanently disabled without telling the user). When a provider is confirmed fully
down (not just slow), switch to the episode's documented fallback ladder (e.g. Pollinations
unified -> Pollinations legacy -> AI33, per this project's `CLAUDE.md` routing rule) rather than
continuing to retry the same dead host with a longer timeout.

## VISUALQA reports 10/10 chapters but semantic QA is missing

1. Confirm chapter renders exist.
2. Put the bundled binary on PATH for this shell on Windows:
   `$env:PATH=(Resolve-Path 'node_modules/ffmpeg-static').Path+';'+$env:PATH`.
3. Run `node build/tools/audit_semantic_frames.mjs EPxxx`.
4. If beat windows are unresolved, fix real transcript cues and ensure `build/data.mjs` exposes
   parseable item timing records (`n`, `announce`, `end`). Re-review and re-lock the storyboard.
5. Review every extracted frame against `review_sheet.json`. Never stamp a repeated, irrelevant,
   or contradictory visual. Write substantive verdicts, then run `--verify`.

## Many semantic frames show the same unrelated item

Audit `build/gen.mjs` media binding before rendering again:

- Every item must consume its own locked storyboard media.
- Reviewed stock in `beat.media` must enter that item's b-roll chain.
- Never use an episode-wide generic designed-image pool for every item.
- Finite unique item visuals should cover the semantic checkpoint; return to talking head for
  uncovered time rather than looping or substituting unrelated media.

## Storyboard lock rejects sourced-media action windows

The separate stock manifest flow is retired. The current chain is
`assets/history/_review/candidates.json` -> current strips/previews/waveforms ->
`selections.json`/`misses.json`/`shortlist.json` -> separate `review_attestation.json` ->
`assets/history/history_manifest.json` -> `build/storyboard/media_census.json`. Never hand-edit
the manifest to repair a review. Fix the exact current review evidence, rerun
`npm run history:review`, and apply the attested batch. Video entries use `stripReviewed`,
`verifiedContent`, `actionVisibleFrom`, `actionVisibleUntil`, and `hasCameraMotion`; the action
window must stay within the probed clip duration.

## Re-run strategy

Run generation and the full pre-render audit after fixes. The user-owned wrapper remains the
only assembly entrypoint. Existing matching slices/renders may be reused only when the wrapper
and content hashes allow it; never add a skip or stale-pass escape hatch.

## A generated or sourced image looks static, cheap, or uses the wrong motion

1. Read the beat's locked `motionTreatment` and `motionRationale`; do not patch rendered HTML.
2. Check `build/config/image_treatment_policy.json` and the episode's style profile.
3. For `parallax-2.5d`, verify the real `foregroundFile`; for `collage-build`, verify 3–5
   distinct relevant `collageFiles`. Never fabricate or duplicate inputs to satisfy the gate.
4. Use `contextual-evidence` only for an evidence/archive/proof function. Use `layered-blur` for
   a single flattened image. Texture is optional and cannot replace motion.
5. Confirm the still meets the generated-image production floor (1600x900 landscape or 900x1600
   portrait), is clear and artifact-free, is tinted where Gate 2N requires it, and is never visually
   static for more than 3 seconds. Fix the source/prompt or storyboard choice, run a fresh
   independent critic, re-lock, compile, regenerate, and re-audit.

## API sourcing must remain first choice

Run `npm run media:preflight` before candidate sourcing. API-first means the complete configured
suite: Pexels, Pixabay, Unsplash, Wikimedia, Internet Archive, Logo.dev, Brandfetch, Freesound,
Klipy, Openverse, and NASA—not only the stock-video pair. A valid key is not enough. If DNS
resolves but provider TLS fails, record an API-network blocker and stop the sourcing stage;
do not interpret zero candidates as a legitimate media search result and do not silently make
the local library the first choice. Once connectivity is restored, run the schema-v3 plan ->
immutable candidates -> strip/preview/waveform review -> separate `history:review` attestation
-> apply -> media census flow. If candidate generation fails, inspect
`assets/history/_review/candidate_failure.json`; no usable partial batch is written.

If a full-provider run is interrupted before that terminal failure artifact exists, inspect
`assets/history/_review/candidate_progress.json`. It is deliberately stamped
`running-not-usable` or `failed-not-usable` and can never satisfy review, census, storyboard,
or render gates. Resume only after the atomic stage is no longer active. The sourcing engine
uses fixed bounded concurrency while preserving deterministic provider/query order; do not
replace it with serial requests or unbounded `Promise.all`. On a normal provider/plan failure,
the invocation ledger must retain a redacted uncaught-error summary and
`candidate_failure.json` must name every failed provider/query. A missing usable
`candidates.json` always means sourcing did not pass.
# Contextual sourcing refusal

If a media plan or review fails for placeholder queries, incomplete passes, or premature
generation, do not edit the gate and do not accept the existing miss. Re-author the allocation
with literal-subject, visible-action, and contextual-substitute passes (minimum two concrete
queries each), rerun the complete applicable provider suite, inspect current artifacts, and only
then attest a miss or selection. A contextual substitute may communicate the narration truthfully
without repeating its exact noun.

# Documentary evidence sourcing refusal

For `documentary-evidence-first`, do not descend because a literal keyword was weak. Verify the
named-entity, date/era, location, primary-source-artifact, archival-audiovisual, and contextual
passes across every enabled archival provider. A selection must preserve title, creator, date,
record URL, rights evidence, exact fact supported, source class, and story function. Stock can
bridge a sequence but cannot be represented as an archival fact. If NARA/LOC/Wikimedia/Europeana/
DPLA/Smithsonian/Internet Archive or activated Trove fails its live contract, fix that provider;
do not count the route as exhausted. Generated reconstruction remains last and disclosed.
