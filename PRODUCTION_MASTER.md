# PRODUCTION MASTER — HyperFrames YouTube Suite
# THE canonical reference for ALL channels (TQP, Webber, Herzchild, and any new project).
# A project's CLAUDE.md holds ONLY channel deltas (palette, fonts, card skins, audience tone)
# and points here. When this doc and a project CLAUDE.md disagree, THIS doc wins unless the
# delta is explicitly channel-specific. New channel? Start at NEW_PROJECT.md next to this file.

## 2026-07-16 UNIFIED MEDIA-FIRST CONTRACT (current; supersedes older sourcing prose below)

Any older paragraph in this document that describes `fetch_stock.mjs`, Pexels-first/Pixabay
fallback, a separate openmedia/archive/logo downloader, first-result selection, NanoBanana as
the current generation engine, a stock-directory presence gate, or an agent-written search
waiver is historical and MUST NOT be followed. The executable current contract is:

1. `npm run media:preflight` performs live authenticated, response-shape-checked probes for
   every enabled required provider and writes a 30-minute stamp bound to the provider registry
   and contracts. Key presence or TLS alone is not a pass.
2. Before storyboarding, write schema-v3 `build/media_plan.json`: exact episode duration,
   gap-free visual-primary allocations, exact media type/lane/class/timing, substantive
   narrative context and visual intent, must-show/must-avoid facts, and the selected profile's
   ordered search passes, with at least two concrete non-placeholder queries in each pass.
   General sourcing requires literal subject, visible action, and truthful contextual substitute.
   Documentary sourcing additionally requires named entity, date/era, location, primary-source
   artifact, and archival-audiovisual passes plus exact `evidenceIntent`. Run `npm run media:plan`.
3. Run `npm run media:library`; a separate stage runs `npm run media:library-review`. Every
   compatible file in the configured durable owned-library roots is hash inventoried. A local
   miss is valid only when the independent review rejects every compatible candidate and binds
   the frozen plan and inventory. Episode downloads are never treated as owned library.
4. For each active API rung run the unified engine (`npm run history|stock|openmedia|logos|sfx`
   with `-- --plan build/media_plan.json --candidates`). It queries every enabled provider that
   can supply the exact tier and media type. For stock images, Pexels, Pixabay, and Unsplash are
   compared in the same immutable batch. Provider failures commit diagnostics, never a usable
   partial batch.
5. Create current previews/contact strips/waveforms, then review actual content. A separate
   `npm run history:review` stage attests the exact candidates, selections, shortlists, and
   documented misses. A pick needs multidimensional floors, must-show/must-avoid evidence,
   rights evidence, and at least three comparative rejections when available. A miss reviews
   the top five current candidates (or explicitly verifies a true zero result), proves every
   enabled capable provider completed every profile-required search pass, and descends exactly one rung.
   Placeholder queries, generic item IDs, incomplete provider/pass matrices, or a miss without
   contextual-substitute review are hard refusals. The apply stage refuses stale or self-stage
   attestations.
6. Generated media is the last rung, never a silent substitute. Generation cannot unlock until
   owned, historical, open-media, and stock rungs carry hash-bound exhaustive miss attestations.
   For `documentary-evidence-first`, NARA/LOC/Wikimedia/Europeana/DPLA/Smithsonian/Internet
   Archive/Trove (when activated) are searched and reviewed before open media or stock. Every
   evidence selection preserves title, creator, date/era, record URL, rights, exact fact supported,
   and story function. Newspapers/articles are proof sources only with that provenance; stock is
   connective material, never counterfeit primary evidence.
   Codex uses its connected image generator directly; no separate OpenAI API key is required.
   Claude uses only the configured AI33 image route; direct/bare OpenAI API generation is refused.
   Native 4K is not mandatory: a landscape image must be at least 1600x900 (portrait 900x1600),
   decode cleanly, and independently pass clear-subject, artifact-free, readable-text, and
   1080p-usability checks, with the exact prompt, file hash, reviewed relevance, verified visible
   content, and locked still treatment. Documentary/history
   recreations also carry the permanent readable `Recreated with AI` disclosure.
   After files and draft manifest entries exist, run `npm run media:generated-register`; a
   different stage runs `npm run media:generated-review`. Census refuses generated media without
   that exact plan/manifest/producer/reviewer attestation.
7. Run `npm run media:census`. Only a ready schema-v3 census may feed storyboarding. It binds
   every selected file/manifest/review hash and proves exact gap-free primary coverage. Planned
   designed takeovers stay designed takeovers; sourced allocations alone descend the sourced
   ladder after real misses.
8. Storyboarding starts from that proven media census and completes at least three distinct
   machine-issued revision stages with separate independent review stages. Earlier reviews
   must fail with concrete findings; the final review must be a clean pass. The final storyboard
   references every census allocation exactly once with identical beat/file/type/timing.
9. `npm run storyboard:compile` binds ordered `LOCKED_MEDIA_PATHS`; generation and audit refuse
   any drift. Exact-shot callbacks are capped at two, narratively separated and justified.
   Visible loops have no exception field or waiver.

Every production entrypoint is stage-context gated. The atomic journal refuses duplicate fresh
runs, recovers stale runs as interrupted, and stamps the actual Claude/Codex/user actor. Claude
and Codex use the same files, scripts, policies, provider registry, and evidence schemas.
It writes START, 15-second heartbeat, PASS/FAIL/INTERRUPTED, command, actor, evidence hashes, and
exact next action to `build/stage_journal.json` and `build/STAGE_STATUS.md`; either agent reads
those immediately after `PIPELINE_STATE.md`, so a switch remains possible even mid-command.

## 0. INTERACTION CONTRACT (hard rule)
An episode build has exactly THREE user-facing stops:
0. **PRODUCTION MODE (FIRST, before any other work — 2026-07-13 dual-agent workflow).** ASK the
   user which mode this production runs in, then record it: `npm run mode -- <claude-only|
   codex-only|claude+codex> --episode EPxxx` → `build/production_mode.json`. This is a HARD
   ARTIFACT GATE, not etiquette: briefing.mjs, guard_snap.mjs and pipeline.contract step "mode"
   all refuse to run without it (and refuse a mode file whose episode doesn't match, or whose
   declaredAt postdates the first pipeline artifact — mid-episode switches only via
   `npm run mode -- <mode> --switch --reason "<substantive>"`, ledger-logged). See §0e.
1. **AI image prompts** — write `nanobanana_prompts_EpXXX.md` to project root. In
   **claude-only** mode: hand it over, wait for the user's generated images. In **codex-only /
   claude+codex** modes: the same prompts file is generated by Codex's GPT Image 2.0 directly
   (including alpha-transparent cutout-ready output) — this stop becomes machine-internal, BUT
   every downstream verification gate (ffprobe rgba, cutout pipeline, Gate 2C, relevance
   scorecard for AI-gen filler) applies IDENTICALLY. No trust-without-verification, no gate
   relaxation in any mode.
2. **Final render done** — the next message to the user after receiving images is "final MP4
   ready" with the audit summary. Everything between (cutouts, slices, gen, lint, render,
   concat) runs without commentary or confirmation.
Token/quota discipline is standing policy: caveman mode always on; when context usage nears
~15% remaining, compact aggressively — keep only the storyboard/data.mjs state, current phase,
and unresolved issues (all durable state must already live in files, never only in chat).
Long operations (renders, installs, whisper) ALWAYS run in background. Offload parallel
research/builds to subagents. Never re-read large files already encoded into data.mjs.

**RESUME-FROM-ANYWHERE + STATE ENGINE (hard rule).** Every project keeps `PIPELINE_STATE.md`
(episode in flight, steps, NEXT STEPS, render checklist, live log) and `LESSONS.md`
(error → root cause → permanent fix) at its root, plus the synced `SUITE_LESSONS.md`
(suite-wide lessons: tooling, render environment, pipeline classes — a lesson that could bite
a sibling channel goes THERE via `state.mjs log "<msg>" --level error|fix --suite`, never only
local; `npm run sync` distributes it; read BOTH lessons files before any episode).
State updates are TOOLING, not goodwill:
- `npm run audit` auto-logs its verdict; `npm run render:ch` auto-logs render start/done/fail
  per chapter WITH verification — so a run killed mid-assembly resumes exactly at the next
  unrendered chapter (`npm run render:ch -- videos/EpXXX/chapters --all` skips DONE ones).
- After every MANUAL step, the agent runs
  `node build/tools/state.mjs step "<name>" --status done` (and `log "<msg>" --level error|fix`
  for anything that broke or got fixed — LESSONS.md is read BEFORE starting any episode).
- An agent told "start/continue/resume" reads CLAUDE.md → this doc → PIPELINE_STATE.md →
  LESSONS.md, then FIRST checks for suite updates (`npm run preflight`; sync if drifted),
  then continues from the next unchecked item. No questions, no re-doing done work.
- A step that isn't in PIPELINE_STATE.md didn't happen.
- **ACTIVE-TASK RULE (EP018 lesson):** whenever a background task is spawned or REPLACED,
  update NEXT STEPS immediately — BEFORE waiting on it — with
  `ACTIVE — <taskId> <what> (started <ts>)`; mark the superseded task FAILED/SUPERSEDED.
  The live log is machine-maintained; NEXT STEPS is agent-maintained and must never point
  at a dead task.

**DIVISION OF LABOR.** Creative + deterministic authoring (storyboard, data.mjs, prompts,
cutouts, gen, audits) is Claude-preferred work; ASSEMBLY (render:ch → concat → ytmeta) is
fully mechanical and outsourceable to any instance (Codex/Antigravity/Claude) — every
assembly command is state-logged and self-verifying, so instances can hand off mid-assembly.

**LOCAL HANDOFF FOR ASSEMBLY (hard rule, 2026-07-12, user-directed, all projects).** Once a
chapter set exists and the audit is passing (or expected to pass), the mechanical assembly run
(slice → audit → render → concat → ytmeta) is handed to the USER to run and watch locally —
it is deterministic and gate-verified, not a place agent judgment adds value, and running it
in-conversation burns quota/context for zero benefit. Give the user a SELF-CONTAINED command —
ALWAYS include the `cd` to this project's root, never a bare `node build/tools/...` line. A
PowerShell session opens at the user's home directory by default; a bare command fails with
`Cannot find module '...\build\tools\run_episode.mjs'` before any of the script's own logic
even runs (confirmed 2026-07-13 — the user hit exactly this). Give exactly (per project root —
substitute the other two projects' paths when handing off there):
```
cd "C:\Users\munya\Desktop\TQP hyper\Wassup Doc"; npm.cmd run run:episode -- EPXXX
```
(Herzchild hyper: `cd "C:\Users\munya\Desktop\Herzchild hyper"; node build/tools/run_episode.mjs EpXXX` —
Webber hyper: `cd "C:\Users\munya\Desktop\Webber hyper"; node build/tools/run_episode.mjs EpXXX`)
`run_episode.mjs` sequences the steps, tees live output to the user's terminal (so they see
real ffmpeg progress — frame/time/speed — and a `[chapter i/N]` marker per render), writes the
full raw transcript to `build/RUN_LOG_EPXXX.txt` (their copy, cleaned up automatically when the
next episode's run starts), and writes a SHORT `build/RUN_SUMMARY.md` (PASS/FAIL per step,
failing step's last 40 lines, final MP4 path+size). **The agent reads ONLY `RUN_SUMMARY.md`
afterward — never the raw log** — diagnoses any FAIL, fixes the root cause, and hands back the
next paste-ready command. Do NOT run slice/render/concat inline via Bash/PowerShell tool calls
when this script covers the same ground; that defeats the purpose. Exceptions (stay in-agent):
anything that needs a judgment call mid-run (storyboard edits, prompt writing, gate-failure
triage), one-off diagnostic commands, and any step this script doesn't yet wrap (e.g. lambda
render, ec2 spot render — those keep using their existing wrappers directly).

**CODE-ENFORCED, not prose-only (2026-07-13 fix — this rule failed silently in production).**
An agent ran `slice_episode.mjs` directly mid-TQP-re-render instead of handing the user
`run_episode.mjs`, because this whole rule lived only in this paragraph — nothing stopped the
direct call. Fixed: `slice_episode.mjs`, `render_chapter.mjs --all`, and `final_concat.sh` now
all refuse to run (`build/tools/lib/handoff_guard.mjs`) unless `HYPERFRAMES_RUN_EPISODE=1` is
set — which ONLY `run_episode.mjs` sets on its own children. Any direct invocation must declare
`--agent-diagnostic "<real reason>"` (Node scripts) / `AGENT_DIAGNOSTIC_REASON="<real reason>"`
(final_concat.sh) with genuine substance (15+ chars, no generic filler) — matching the exact
exceptions this section already names (judgment-call mid-run, one-off diagnostics) — and that
declaration is logged to `build/tool_invocation_log.json`, so a direct run leaves a visible,
audited trace instead of vanishing silently. A single-chapter `render_chapter.mjs` (no `--all`)
is NOT gated — that IS the named diagnostic-re-render exception, not a violation of it.

**WARNING-TO-HARD-GATE DOCTRINE (hard rule, 2026-07-12, user-directed, all projects, standing —
not a one-time task).** Whenever a `RUN_SUMMARY.md`, `hyperframes lint/validate/inspect`, or any
audit surfaces a warning class that represents a real defect a viewer/listener would notice or
that violates a stated channel rule (readability, timing precision, audio artifacts, spelling,
brand consistency — the contrast case of 2026-07-12 is the template, not the whole list), the
agent does NOT just note it and move on. Required loop, every time, no exceptions:
1. Diagnose the actual root cause — read the checker's own source if the fix doesn't visibly
   work on the first try (see SUITE_LESSONS.md 2026-07-12: an assumed-correct CSS fix silently
   did nothing because the checker's own logic rejected it; the fix was found by reading
   `node_modules/hyperframes/dist/commands/contrast-audit.browser.js` directly).
2. Fix it at the root (template/tool/gen.mjs), not the single symptom instance.
3. Upgrade the relevant gate (`audit_all.mjs`, `render_chapter.mjs`, or a new check) so that
   warning class HARD FAILS going forward — no waiver path unless there's a genuine, named,
   case-by-case exception (like the audio slot-duration warning, which is cosmetic-only and
   confirmed safe to leave as WARN — see SUITE_LESSONS.md for the reasoning, not silence).
4. Re-run the check and confirm PASS before calling it done — "should be fixed" is not "fixed."
5. Log the root cause + fix in `SUITE_LESSONS.md` (`state.mjs log ... --suite`) and sync so all
   three channels inherit the hardened gate and the lesson, not just the one that hit it.
A gate that stays WARN-only after a defect has been seen once is the failure mode this doctrine
exists to close — the standard from 2026-07-12 onward is that every video ships with that
defect class structurally impossible, not merely "checked for."

**PRESENCE IS NOT CORRECTNESS (hard rule, 2026-07-13, user-directed, all projects, standing).**
A gate that checks a field EXISTS (non-empty string, truthy value, "an entry with this name is
somewhere in the manifest") is not the same as a gate that checks the field is CORRECT — a
justification field trivially satisfied by `"x"` or `"ok"` gives zero real signal, and a
manifest cross-check that matches on one loose key (e.g. `src` alone) can be satisfied by pure
coincidence from an unrelated entry. Every gate in this suite must validate content/fit, not
just existence. Concrete examples from the 2026-07-13 hardening pass:
- `media.rationale`, `media.reuseRationale`, `bgmSelection.reason`, `nicheConfirmation.details`,
  `footageResearch.specificQueries[].note` — previously accepted any truthy string
  (`storyboard.mjs`). Hardened to require a real length floor (15 chars) and reject a list of
  known-generic filler ("ok", "-", "n/a", "fine", ...) via a shared `hasSubstance()` check —
  still not full semantic verification (no automated check can grade prose quality), but it
  structurally blocks the one-word non-answer that used to sail through.
- B-roll relevance (`stock_manifest.json` `relevance.score>=5`, `audit_all.mjs`) — previously
  passed on score alone; a fabricated or copy-pasted score with `reason: "ok"` behind it was
  indistinguishable from a genuine agent-vision review. Hardened to also require
  `relevance.reason` pass the same substance floor — both at fetch time
  (`fetch_stock.mjs --apply-selections`) and again independently at audit time.
- B-roll visual relevance now has a SECOND, independent enforcement point (2026-07-13): previously
  `audit_all.mjs`'s B-ROLL RELEVANCE GATE was the ONLY place `relevance.score>=5` + substantive
  `relevance.reason` were checked, and it runs AFTER storyboard lock and AFTER the real fetch — a
  storyboard could lock before its media was ever visually confirmed. `storyboard.mjs`'s
  `validateBeats()` now ALSO cross-checks every fetched-tier (`pexels`/`pixabay`/`stock`/
  `openmedia`/`archive`) beat/segment's `media.file` against its manifest at the `final`/`lock`
  stage, hard `die()`-ing lock if the entry is missing, unscored, or has a thin/filler reason —
  mirroring the multi-layer-defense pattern already used for storyboard-lock enforcement itself
  (§0c.7: guard_snap.mjs / pipeline.contract.mjs / audit_all.mjs each independently re-verify the
  lock so no single alternate path bypasses it). Visual relevance now has that same defense in
  depth: a storyboard cannot LOCK with unconfirmed media, and even if it somehow did, audit_all.mjs
  still catches it independently before render.
- `slice_manifest.json` cross-check for `media.clipIn`/`clipOut` reuse (`audit_all.mjs`) — this
  one was ALREADY correct when reviewed: it requires matching `src` AND `in`/`out` within
  tolerance AND `actualDuration` within tolerance, not `src` alone, so an unrelated manifest
  entry can't coincidentally satisfy a different beat's claim. Confirmed, left untouched.
- Logo `--mark-verified` (`fetch_logos.mjs`) — also already correct: it looks up the exact file
  in `logo_manifest.json` and hard-errors if no entry matches (a typo'd filename can't silently
  no-op), and stamps a real `verifiedAt` timestamp. Confirmed, left untouched.
- `fetch_archive.mjs`/`fetch_openmedia.mjs` `--apply-selections` — previously defaulted an absent
  `selections.json` reason to the placeholder string `"(no reason recorded)"` and shipped it,
  unlike `fetch_stock.mjs`. Hardened to the same 15-char/no-generic-filler floor: a thin or
  missing reason now fails the selection outright instead of being silently backfilled with a
  placeholder that reads as if a review happened.
When adding or reviewing any gate, ask: does this prove the artifact is right, or only that it's
there? If the answer is "only that it's there," it needs a threshold/substance check like the
ones above, with the threshold's reasoning documented in a comment (a floor is not a quality
bar — it exists to block the empty/placeholder case, not to judge good writing).

**CONTEXT / QUOTA DISCIPLINE.** Target: stay under ~30% context. Achieve it structurally:
all durable state lives in files (state/lessons/data.mjs) so chat context is disposable;
compact early and often; never paste large file contents into chat; renders/installs in
background; delegate parallelizable subtasks to subagents with compressed output; read
files with offset/limit, not whole; batch independent tool calls. (`/compact` is user-side —
agents keep chat lean so compaction is always lossless.)
**Efficiency rules from the 2026-07-13 architecture upgrade (concrete, not aspirational):**
- **Machine passes FIRST, agent review second.** `npm run storyboard:advisor` and
  `npm run audit:sequence` run locally at ZERO token cost — always run them before any agent
  review so the agent starts from a machine-filtered shortlist, never from raw candidates.
- **Strip review is ONE batched pass per beat batch.** `npm run stock -- --strips` produces all
  contact strips for the finalists; the agent reviews ALL strips in a single image-review pass
  and writes one `selections.json` — never one review round-trip per candidate.
- **Scorecards for the whole episode's candidates land in ONE `--apply-selections` run** per
  tool (stock/archive/openmedia) — batch the selections file, don't apply picks one at a time.
- **`npm run storyboard:compile` kills hand-encoding drift cost:** data.mjs is authored FROM
  `build/storyboard_compiled.json` (mechanical skeleton) and `--verify` machine-checks it —
  no more expensive re-derivation/re-checking of files, clip bounds and order by reading.
- **RUN_SUMMARY-only reading stays the rule for assembly** (run_episode.mjs handoff): the agent
  reads `build/RUN_SUMMARY.md`, never the raw run log.

## 0b. ENFORCEMENT DOCTRINE (2026-07-12, user-directed, hard rule)
**A rule written only in a .md file is not a rule — it's a suggestion an agent can rationalize
past under time pressure.** This project was caught doing exactly that: an agent silently
substituted a local-whisper fallback for the mandatory AssemblyAI transcription step, and
separately skipped writing several completed steps into PIPELINE_STATE.md, because nothing
in the code actually prevented either. Post-mortem: [[Herzchild LESSONS.md 2026-07-12]].

**The fix is structural, not a stronger instruction.** Every "mandatory"/"never"/"always"
rule in this doc, in LESSONS.md, or in SUITE_LESSONS.md must eventually be backed by one of:

1. **Provenance attestation, not existence checking.** A step's output file must carry a
   machine-checkable marker of *how* it was produced (e.g. transcript JSON has an
   `"engine": "assemblyai-v2"` field and `transcribe_fast.py` is a fail-closed tombstone).
   File existence alone proves nothing when multiple tools can emit similar shapes.
2. **Auto-logging baked into the tool, not left to agent memory.** `state.mjs` calls belong
   at the tail of the step's own script (transcribe/stock/slice now do this), not something
   an agent appends to PIPELINE_STATE.md by hand after the fact. "A step that isn't in
   PIPELINE_STATE.md didn't happen" only holds if the step CAN'T finish without logging itself.
3. **Hard gates with no bypass flag**, wired into the tool that would otherwise let a bad
   state through — e.g. `render_chapter.mjs` now runs `hyperframes lint`/`validate`/`inspect`
   itself before any chapter renders, and exits non-zero on the first failure. There is no
   flag to skip it. If a gate is slow or flaky, fix the gate — don't make it optional.
4. **`npm run audit`'s PROVENANCE section is the enforcement point for cross-step ordering**
   (transcript engine, slice-before-audit, stock waivers) — extend it, don't bolt a parallel
   checker on the side, so there is exactly one place these checks live and get read.

**When adding a new mandated step or rule anywhere in this doc:** ask "what stops an agent
from skipping this, or doing it the fast/wrong way, six months from now under time pressure?"
If the honest answer is "the instructions say not to," it is not yet enforced — add a
provenance marker, an auto-log call, or a hard gate per the patterns above before considering
the rule real. Known gaps still open, not yet converted (fix opportunistically, don't let the
list grow silently): gen.mjs episode-ID-from-state (LESSONS.md, static-analysis check would
catch a hardcoded fallback), new-card-type → audit_geometry.json entry (diffable, not yet
diffed), youtube_meta.mjs attribution-vs-actual-chapter-content grep (documented, not wired in).

## 0c. PIPELINE CONTRACT + 2026-07-12 OVERHAUL (supersedes softer wording elsewhere)
§0b made enforcement a doctrine; this section is the doctrine AS CODE. All of it is live and
synced to every project. When any older paragraph in this doc conflicts, §0c wins.

1. **Pipeline contract (`build/pipeline.contract.mjs`)** — transcribe → snap → stock → gen →
   slice → audit → visualqa each declare a machine-checkable postcondition. `npm run
   verify:pipeline` (= `state.mjs verify [step]`) proves them; `render_chapter.mjs` runs it on
   entry and REFUSES to render if any upstream postcondition fails. No bypass flag exists by
   design. **`visualqa` step added 2026-07-13** (gap closed this pass): §2 step 10's mandatory
   post-render pixel-level visual QA (`audit_visual.mjs`) previously left no trace an agent
   could be gated on — nothing stopped `final_concat.sh` from running straight after render
   without it, the same "prose-only rule" failure class as the handoff guard above.
   `audit_visual.mjs` now stamps `build/visual_qa_pass.json` (episode, PASS/FAIL, timestamp) on
   every run; `pipeline.contract.mjs`'s `visualqa` check requires that stamp to exist, match the
   current episode, be PASS, and predate every chapter's `render.mp4` (a re-render after the
   last QA pass invalidates the stamp, same freshness pattern as gen/slice/audit).
   `final_concat.sh` (all 3 projects) now runs `node build/tools/state.mjs verify visualqa` as a
   hard gate before concatenating — a skipped or stale visual QA pass blocks concat with exit 1.
2. **CUE-BASED TIMING (kills the EP020/EP021 desync class permanently).** Every ITEMS entry
   in data.mjs may carry `cue: "<spoken words>"` (default `"number <n>"`/`"item <n>"`).
   `npm run snap` locates the cue in the AssemblyAI word stream and writes announce = exact
   word start; `end` = next announce; chapter boundaries re-anchor to snapped announces; all
   SPECIAL/RECAP draft times are re-mapped through a piecewise time-warp over the item anchors.
   It writes `build/snap_report.json` (transcript hash + per-item cue matches). gen.mjs
   AUTO-RUNS snap via `build/tools/guard_snap.mjs` and hard-aborts on any unverified value;
   the audit's SNAP gate re-proves every announce is a transcript word start ±0.05s. Estimated
   timings can no longer reach a render — structurally, not by instruction.
3. **THREE-PHASE ITEM WINDOW.** Full takeover holds ≤8s (Gate 2S FAIL), then RELEASES to clean
   overlay-free B-roll (corner chip only), then TH tail on long windows. Viewers always get
   visible B-roll and a human; a takeover never squats on the whole item span.
4. **SFX SCHEDULER.** Min 0.35s spacing across ALL tracks; priority classes (3=chapter
   stingers fixed, 2=card hits, 1=accents); collisions shift-then-drop the lower priority;
   ±0.95s keep-out around chapter stingers. audit_layout re-proves as FAIL (was WARN).
5. **B-ROLL RELEVANCE GATE (upgraded 2026-07-13 — multidimensional scorecard, see §0d).**
   `npm run stock -- --candidates` over-fetches 20+ (cap 50) metadata+thumbnail candidates to
   `assets/stock/_review/` and records `apiTotalResults`; `--strips` contact-strips the top
   video finalists; the agent reviews strips and writes `selections.json` with a
   `{semantic, action, tone, audienceFit, editability, quality}` scorecard (floors 8/8/-/7/7/7,
   weighted total ≥75/100), `verified_action` + visibility window + `hasCameraMotion`, and
   `rejected[]` records; `--apply-selections` refuses anything less, refuses a reviewed pool
   <12 (unless apiTotalResults proves fewer existed). The old single `score>=5` record NO
   LONGER PASSES ANYWHERE — storyboard lock, audit_all and pipeline.contract all require the
   scorecard (no grandfathering). Keyword-blind picks are dead; thumbnail-blind video picks too.
6. **NO SILENT FALLBACKS.** A failing tool attempts one automated diagnosis, then writes
   `build/BLOCKED.md` (reason + proposed fallback) and exits non-zero. guard_snap/verify
   refuse to proceed while BLOCKED.md exists. Fallbacks run only after the user approves
   (recorded in PIPELINE_STATE.md, then delete BLOCKED.md). §7c ladder rungs = same protocol.
7. **STAGED STORYBOARD (`npm run storyboard review|lock|verify`).** draft.json → critic
   review.json (rejections/notes MANDATORY — a review that rejected nothing is not a review)
   → final.json LOCKED by hash. Every beat carries: spoken cue, visual_intent, media source
   + rationale. gen verifies the lock when `build/storyboard/` exists. data.mjs derives from
   final.json — hand-drift is detected. **`lock` also hard-gates B-ROLL VISUAL RELEVANCE
   (2026-07-13):** every fetched-tier beat/segment's `media.file` must already have a
   multidimensional scorecard (total ≥75, floors per §0d) + substantive `relevance.reason` entry in its manifest
   (`stock_manifest.json`/`openmedia_manifest.json`/`archive_manifest.json`) or `lock` refuses —
   the second independent enforcement point for visual relevance alongside `audit_all.mjs`'s
   post-lock gate, matching the guard_snap/pipeline.contract/audit_all multi-layer pattern.
   `build/tools/storyboard_advisor.mjs` (draft-stage, advisory-only) now also prints CONTENT
   suggestions per beat/segment — split into LITERAL MATCH (a concrete noun in the cue, e.g.
   "rice"/"lentils") vs. THEMATIC/CONTEXTUAL (an emotional/conceptual line with no named object,
   e.g. "...impossible to force down", inferred from nearby beats' theme via a small inline
   lexicon: meals/food, hardship/health, family, medical routine, aging) — it never writes
   draft.json, the agent still authors/finalizes the actual pick.
8. **STYLE PROFILES (`build/style_profiles/*.json`).** listicle_senior / documentary /
   true_crime / explainer encode pacing, hook formula, retention devices, SFX character,
   structure. Briefing auto-detects the format from the script when unstated; the storyboard
   MUST declare `styleProfile` (storyboard.mjs rejects drafts without one).
9. **COMPETITOR EDIT_DNA v2 (`npm run study -- <url> [<url2> ...]`, upgraded 2026-07-13).**
   Metadata + transcript ONLY by default — YouTube ToS prohibit downloading content except
   where authorized; any reference download requires the explicit `--i-have-permission` flag
   (user attests permission; ledger-logged; bare `--video` is refused). Accepts MULTIPLE URLs
   (doc §10 recommends a 5-15 video reference set); per-section metrics (0-30s / 30-120s /
   body / final-60s) as p25/median/p75 DISTRIBUTIONS, never rigid single numbers → 
   `briefs/edit_dna_v2.json`. Originality is a hard requirement: replicate the SYSTEM
   (pacing/density/structure), never the identity (footage, wording, voice, branded graphics,
   music, characters, layouts). Proactively ASK the user for competitor URLs on a new niche.
10. **NEW SOURCES** — see RESOURCES.md (synced): Internet Archive (`npm run archive`, Tier 4c,
   history/true-crime), Library of Congress (`--loc`), NASA (`npm run nasa`), Freesound
   (`npm run sfx`), Wikimedia Enterprise research (`npm run wikidata`; user generates the token
   via `wm_login.mjs` — the agent never handles passwords), Klipy (documented, future channels),
   Unsplash (PENDING key). Per-beat source routing table lives in RESOURCES.md.
11. **CAPABILITIES.md** (synced) is the plain-language capability sheet for niche selection —
   keep it current when capabilities change.

## 0d. SEMANTIC MEDIA DIRECTION — 2026-07-13 ARCHITECTURE UPGRADE (all live, all synced)
The 2026-07 architecture review (`Desktop/Architecture upgrade.md`) was adopted in cheap-variant
form (local-model items rejected for hardware → MIGRATION_ROADMAP.md). What is LIVE:
1. **Structured semantic beats** (schema: `build/schemas/semantic_beats.schema.json`) — every
   fetched-tier beat carries `viewer_takeaway`, `narrative_function`, `emotional_tone[]`,
   `must_show[]`, `avoid[]`, `literalness_limit`, `query_families` (≥2 of literal/situational/
   reaction/detail/metaphorical, each ≥1 substantive query), `required_action` (video).
   storyboard.mjs hard-fails at draft AND final without them. Meaning precedes search.
2. **Multidimensional scorecard** (schema: `candidate_score.schema.json`) — weights semantic 25 /
   action 20 / tone 10 / audienceFit 10 / editability 10 / quality 10 (+ continuity 10 /
   novelty 5 at sequence level); floors semantic≥8, action≥8 (video), audienceFit≥7,
   editability≥7, quality≥7; total ≥75/100. Enforced at fetch (stock/archive/openmedia
   `--apply-selections`), storyboard lock, audit_all B-ROLL RELEVANCE, pipeline.contract.
   NO grandfathering of single-score records. `rejectedCandidates[]` mandatory when
   candidatesConsidered > picked.
3. **Candidate volume** — over-fetch 20 (cap 50), metadata+thumbnails only; selection refused
   from a reviewed pool <12 unless `apiTotalResults` proves fewer existed.
4. **Preview-strip verification** — `npm run stock -- --strips` builds 4-frame ffmpeg contact
   strips of top video finalists; chosen clips require `stripReviewed:true`, substantive
   `verified_action`, `action_visible_from/until`, `hasCameraMotion`.
5. **Deterministic storyboard compiler** — `npm run storyboard:compile` emits
   `build/storyboard_compiled.json` (stamped with the locked final.json hash); data.mjs is
   authored FROM it and `--verify` (auto-run by guard_snap before gen) hard-fails on any
   file/clip-bound/order drift. (Compiler emits the skeleton rather than data.mjs itself
   because gen.mjs/data.mjs are per-project channel code — the verifier gives the same
   no-hand-drift guarantee without entangling channel config into a shared tool.)
6. **Sequence auditor** — `npm run audit:sequence` (auto-run by storyboard lock): HARD on
   identical-file adjacency, 4+ consecutive stills, 3+ consecutive same-type-same-tier; WARN
   (promote-on-first-defect) on same-location-keyword and same-creator adjacency.
7. **Motion grammar** — per-profile `motionGrammar.treatments`; still beats require
   `media.motionTreatment` from the grammar (Ken-Burns-by-default is RETIRED — motion is a
   decision); push/zoom on a `hasCameraMotion:true` clip hard-fails at lock. The protected
   cross-agent decision table is `build/config/image_treatment_policy.json`; it and every niche
   profile are gate-integrity pinned, so Claude and Codex cannot silently change the rules.

   **Still-image treatment decision (sourced and generated, no static escape hatch):**
   - `parallax-2.5d` — first choice for a hero person/product with a real verified
     `foregroundFile`; foreground advances while background recedes. A flattened image may not
     be relabeled parallax.
   - `contextual-evidence` — documents, archival photographs, records, screenshots, and other
     proof objects; frame them as evidence and direct attention without altering the evidence.
   - `layered-blur` — first choice for a single flattened food/product/portrait image: sharp
     foreground pushes 3–5%, blurred background is darkened 20–30% and moves oppositely.
   - `collage-build` — only for 3–5 distinct, relevant images and a deliberate retention reset;
     stagger each arrival and pair it with restrained synchronized SFX. Duplicating one image
     does not satisfy the treatment.
   - `texture-overlay` — optional film grain/dust/light-leak modifier only. It never satisfies
     the motion requirement and is avoided where it reduces readability or evidence integrity.

   Choose from narrative function, source geometry, niche/style profile, audience sensory load,
   beat duration, adjacent-shot energy, and retention role. Record the choice in
   `motionTreatment` and explain it in `motionRationale` before lock. No still may remain visually
   static for >3s. Motion is deterministic and seek-safe on the paused HyperFrames timeline.
   The generator renders the locked choice; it may not silently substitute a fallback. If the
   required inputs do not exist, return to the decision table and select the next valid treatment.
8. **render_plan.json** — gen.mjs emits a structured element manifest (schema:
   `render_plan.schema.json`); audit_all audits the manifest for bleed/overlap/coverage
   directly; HTML regex checks remain layer 2. gen.mjs is per-project: each sibling's gen must
   be ported to emit it (same convention as the guard_snap import — the audit gate activates
   when the file exists).
9. **Weighted channel profile** — `build/intelligence/channel_profile.json` (per-project, NOT
   synced; schema shared). briefing.mjs writes the template; storyboard.mjs refuses drafts
   without a completed profile (profile_mix sums to 1, confidence ≥0.6, real evidence[]).
10. **Director/critic separation (hard rule).** The critic pass MUST run as a SEPARATE subagent
   given ONLY beat intents + candidates + previews + scorecards + adjacent selections — NEVER
   the director's private reasoning or preferred pick. review.json requires a
   `critic:{model_session:"independent", candidatesRejected[], overridesProposed[]}` block with
   ≥1 substantive rejection or an explicit substantive `noRejectionsJustification`; lock
   enforces. Proposing and approving your own picks is confirmation bias, not review.
11. **EDIT_DNA v2 + yt-dlp ToS fix** — see §0c.9.

## 0e. DUAL-AGENT PRODUCTION (Claude Code + OpenAI Codex CLI, 2026-07-13)
The suite is agent-agnostic BY CONSTRUCTION: every gate/tool is a plain Node script, state
lives in files, and no gate anywhere keys off agent identity.
- **Mode declaration is stop #0** (see §0): `build/production_mode.json` via `npm run mode`.
  Modes: `claude-only`, `codex-only`, `claude+codex`. Gated by briefing.mjs + guard_snap.mjs +
  pipeline.contract "mode" step (episode match + declaredAt-predates-first-artifact; switches
  only via `--switch --reason "<substantive>"`, ledger-logged). All gates run identically in
  all modes — a mode is a routing decision, never a quality waiver.
- **Image engines.** claude-only: NanoBanana prompts .md → user generates (STOP #1).
  codex modes: the SAME prompts .md (same branded/alpha/technical spec, §7b) is tagged
  `engine: gpt-image-2.0` and Codex generates directly, including alpha-transparent output.
  Regardless of engine: ffprobe rgba verification, `npm run cutout`, Gate 2C logo verification
  and the relevance scorecard for AI-gen filler b-roll are MANDATORY. GPT Image 2.0 may also
  generate filler stills/diagrams/anatomy when sourcing fails — same scorecard plus a
  `verified_content` description (the stills equivalent of `verified_action`).
- **Agent attribution.** state.mjs stamps every entry `[claude]`/`[codex]` from env
  `PRODUCTION_AGENT` (default claude). PIPELINE_STATE.md NEXT STEPS entries must name which
  agent is mid-task.
- **Cross-agent resume (extends RESUME-FROM-ANYWHERE).** "Continue the job" means the same
  thing in either CLI: read AGENTS.md/CLAUDE.md → this doc → PIPELINE_STATE.md → LESSONS.md,
  then continue from the next unchecked step to the next user stop. Claude quota-out →
  user opens Codex → paste SESSION_START_PROMPT.md (agent-neutral) → work continues. Codex
  reads AGENTS.md the way Claude reads CLAUDE.md; both point at the same master docs.
- **Handoff boundaries are identical in all modes.** Assembly (slice/render/concat) is handed
  to the USER via run_episode.mjs in every mode; handoff_guard's env-var mechanism blocks any
  process not spawned by run_episode.mjs regardless of which agent tried.

## 1. ARCHITECTURE — chapter-embedded video
Slice TH.mp4 into chapters at natural section breaks (`build/slice_video.sh` / ffmpeg -ss/-t,
re-encode for frame-accurate cuts — MANDATORY encode flags `-g 25 -keyint_min 25
-sc_threshold 0`: the renderer seeks the slice constantly and sparse keyframes make seeks
fail mid-render — proven Herzschild Ep006). Each chapter = ONE HyperFrames composition
(`videos/EpXXX/chapters/<ch>/index.html`) embedding:
- its video slice: `<video src="input-video.mp4" data-start data-duration data-track-index="1">`
  + `<audio src="input-video.mp4" data-track-index="0">` for the voice
- ALL overlay cards for that window (absolutely positioned `card-host clip` divs)
- b-roll `<video class="clip">` full-frame + brand-tint div
- per-event SFX `<audio data-start data-track-index="10..17">` as direct children of the root
Render each chapter directly to OPAQUE MP4 (`--format mp4`). Concat with
`ffmpeg -f concat -c copy`. This sidesteps the webm-alpha bug class entirely.

**DEFAULT PER-ITEM VISUAL: full-screen takeover, not floating cards (2026-07-10 overhaul).**
Every countdown/list item's default on-screen treatment is `itemTakeover()` in `build/gen.mjs`
(or the equivalent primitive in a sibling channel's data-driven RENDERERS variant) — ONE
full-frame (1920×1080) card spanning exactly the item's narrated window (`[it.announce,
it.exit ?? it.end)`), containing the item image, name, brand logo (if fetched), stat/quote,
and source citation, with the item's own B-roll clip playing behind it as a motion layer. This
replaces the legacy floating num/phero/stat/store card chain as the default heuristic output.
The legacy floating path still exists but is opt-in ONLY — set `it.overlayStyle: 'floating'`
explicitly per item in the storyboard (`data.mjs`) when a specific beat calls for it. Never let
gen.mjs fall back to floating cards by default.

**VO-EXACT TIMING — no exceptions.** An item's on-screen visual must be present for exactly the
window the VO is discussing it, never more, never less. `it.end` (snapped via
`build/tools/snap_timestamps.mjs`) is the hard exit boundary; an optional `it.exit` field lets
the storyboard author narrow that window further when a topic shift happens before the item's
`end`. No arbitrary duration cap (e.g. a fixed 55s ceiling) may ever be applied — that reintroduces
desync. This is a permanent rule across all channels, confirmed 2026-07-10 after a real desync
in EP021 shipped past a 10/10-PASS audit.

**FETCHED-BUT-UNUSED ASSETS ARE A HARD FAIL.** Anything the storyboard plans and the fetch stage
(`npm run stock` / `npm run logos` / `npm run openmedia` / cutout AI-gen) acquires MUST be placed
somewhere in the rendered timeline. Gate 2C (Asset Utilization, `build/tools/audit_layout.mjs`)
enforces this mechanically by diffing `build/data.mjs`'s declared `img`/`stock`/`story`/`logo`
fields against what actually appears in the generated chapter HTML — a planned-and-fetched asset
with zero placements is the same severity as a PROVENANCE FAIL.

**DOCUMENTARY FORMAT (no talking head — supported variant of the same architecture):**
episodes may ship with VO-only audio (no TH.mp4). Everything holds except: the chapter's
duration anchor is the VO `<audio data-track-index="0" data-duration>` (Gate 2Q accepts it);
there is no slice step (Gate 2J skips when no TH exists — the VO is sliced per chapter by
the same tooling instead); the face-zone gate is moot (no face) but zones still structure
layout; coverage floors go UP, not away — 100% of runtime must be covered by b-roll /
illustrative plates / motion-graphic scenes (bare-background seconds are a FAIL, there is
no host to fall back to); the HeyGen A-roll safety net inverts: the fallback for a failed
visual is the §7c ladder ending in an AI illustrative plate, never a black/blank frame.
Sourcing leans harder on tiers 2/4b/5b (stock, open-license, illustrative) — exactly why
`npm run openmedia` and `assets/illus/` are mandatory suite infrastructure.

**Chapter length rule (encode-timeout learning):** storyboard chapter boundaries so no
chapter exceeds ~200s (sweet spot 90–180s) — long chapters render at medium quality by
necessity and retry-loop on failure; more, shorter chapters render faster, parallelize
better, and resume cleaner. Also: prefer transcribing `TH_Converted.mp3` (note: the CLI
writes `<name>.wav.json` in whisper.cpp format — ytmeta adapts it automatically).

## 2. PIPELINE — npm scripts, in order (never skip)
```
0. PREFLIGHT     — npm run preflight (MANDATORY, once per session, before ANY episode work).
                   Mechanically proves the first-choice config: node/ffmpeg, pinned
                   hyperframes installed, doctor required-checks ok, ALL 8 hyperframes
                   skills installed AND current (incl. /hyperframes-keyframes), project
                   files present (hyperframes.json, .env keys, spell/geometry configs,
                   tools, state files), persistent libraries exist, AND every font file
                   the generator's @font-face declarations reference exists on disk —
                   fallback typography is impossible by construction. A FAIL blocks the
                   pipeline — fix it, never work around it.
0.5 BRIEFING     — npm run briefing (MANDATORY before storyboarding, and READ the output).
                   Prints the full live arsenal: which API sources are keyed, every asset
                   already in the libraries (reuse first!), the audited card catalog, all
                   skills + the 24 named text effects, the motion/registry arsenal, hard-rule
                   checkpoints, and recent LESSONS. The storyboard is judged against this
                   inventory — an unused capability that fit a beat must be a deliberate,
                   noted choice, never ignorance.
1. STORYBOARD    — MANDATORY FOUR-PASS DISCIPLINE (2026-07-13 upgrade to the 2026-07-11
                   three-pass rule, user directive — applies to this and all sister projects,
                   every niche, not just documentary/true-crime): the storyboard is never
                   written straight through in one pass, and asset-sourcing intelligence now
                   runs BEFORE the draft is written, not after.
                   PASS 0 — NICHE CONFIRMATION + SPECIFIC-FOOTAGE RESEARCH (footage-first,
                   code-enforced via storyboard.mjs's nicheConfirmation/footageResearch gates —
                   a draft cannot be reviewed without both fields populated):
                   (a) Confirm niche/audience/format with real confidence, not a guess. If the
                       script's genre/tone/audience is clear, record
                       nicheConfirmation:{method:"clear_from_script", confidence:"high"}. If it
                       is genuinely ambiguous, STOP and either ask the user to pinpoint niche/
                       audience directly, or ask for a competitor video URL and run it through
                       `study_competitor.mjs` (EDIT_DNA extraction: hook structure, cut cadence,
                       B-roll ratio, text density, SFX character, pacing) to replicate with this
                       suite's own tools — do not proceed on a low-confidence guess.
                   (b) Read the full script and identify every SPECIFIC, NAMED real-world
                       person/place/event/object that plausibly has real footage or a real image
                       — an arrest, a mugshot, a real interview clip, a real historical event, a
                       real building, a real product. This is a reading/reasoning step, not
                       automated NER — the agent decides what's worth searching for.
                   (c) For each one, actively search BEFORE any generic b-roll query: Internet
                       Archive + Library of Congress (`fetch_archive.mjs "<specific query>"
                       --candidates`, then visually verify thumbnails before
                       `--apply-selections` — IA/LoC full-text search is noisy for a named
                       match, never auto-accept the top hit) and Wikimedia Commons
                       (`fetch_openmedia.mjs`). Record every attempt — found or not — in
                       `footageResearch.specificQueries[]`. "Searched, nothing real exists for
                       this beat" is a legitimate, valid outcome; skipping the search is not.
                   (d) Any SPECIFIC real asset found gets an EXPLICIT placement decision now,
                       before the draft: which beat, what exact timestamp, and a treatment that
                       suits real archival material specifically — `media.source:
                       "archive-specific"` + `beat.treatment` (e.g. `"archival-fullbleed"`),
                       distinct from generic `source:"archive"` keyword b-roll fills. Real
                       footage of the actual thing being discussed is the strongest possible
                       visual for that beat — it does not compete with a generic stock/AI fill
                       for the same moment, it replaces the need for one.
                   MULTI-INTERVAL SOURCE REUSE (2026-07-13, opportunistic, not mandatory): when
                       PASS 0 finds one long-form source with multiple usable moments — e.g. a
                       30-min archival video of an arrest that shows the perp walk at 2:10 AND a
                       press-conference cutaway at 18:40 — the storyboard may place BOTH moments
                       from that ONE source at different beats/intervals rather than fetching two
                       separate sources, if each interval is genuinely the strongest visual for
                       its beat. This is not a rule to apply every episode; it's an option to
                       reach for when a single rich source plausibly covers more than one moment
                       the script needs. Declare it via `media.file` (same source both beats),
                       `media.clipIn`/`media.clipOut` (seconds into that source), and
                       `media.reuseRationale` (why THIS interval at THIS beat, same rigor as
                       media.rationale) — storyboard.mjs hard-fails on missing rationale, on
                       clipOut<=clipIn, and on two beats claiming an OVERLAPPING interval of the
                       same file (that's accidental duplication, not reuse). Actual slicing runs
                       via `node build/tools/slice_source.mjs --src <file> --in <sec> --out <sec>
                       --dest <outfile>`, which hard-verifies the sliced output (exists, nonzero
                       duration, duration within ±0.5s of requested) before logging it to
                       `build/slice_manifest.json` — audit_all.mjs cross-checks every beat's
                       clipIn/clipOut against that manifest before render.
                   SCENE REPEAT (2026-07-13, user-directed — a SEPARATE, STRICTER rule from the
                       one directly above; read both together, they are easy to conflate):
                       "no repeated scenes unless being used for the hook for example or to
                       better illustrate the story point etc — that is the last thing" (user's
                       exact words). MULTI-INTERVAL SOURCE REUSE above is "same SOURCE FILE,
                       DIFFERENT footage shown" (different clipIn/clipOut intervals of one long
                       source) — that is always fine with a reuseRationale, it's opportunistic
                       full-utilization. SCENE REPEAT is the opposite case: the LITERAL SAME SHOT
                       — identical `media.file` (or, before a file is fetched, the identical
                       `media.query`+chosen candidate) — placed at two beats with NO clipIn/
                       clipOut differentiation. Showing the viewer the exact same footage twice
                       reads as cheap/repetitive by default and is a hard FAIL, unless the beat
                       carries `media.repeatJustification: { reason: "hook"|"story-callback"|
                       "illustrative-anchor", detail }`: `"hook"` — the same shot deliberately
                       bookends the video (opens and closes on it); `"story-callback"` — a later
                       beat intentionally re-shows an earlier shot to invoke it (e.g. the verdict
                       beat re-shows the same mugshot from the arrest beat); `"illustrative-
                       anchor"` — one strong image is deliberately reused as the fixed visual for
                       a recurring motif. This is the LAST resort, not a default pattern to reach
                       for — storyboard.mjs hard-fails any exact-identity repeat with a missing,
                       empty, or off-list `repeatJustification`. No exemption.
                   SUB-BEAT SEGMENTS / NO-SILENT-LOOP / THEMATIC FALLBACK (2026-07-13, user-
                       directed, EP021 real-world confirmed defects — a THIRD rule, distinct from
                       both above; read all three together): the finished EP021 render showed (1)
                       a single short b-roll clip visibly looping/repeating for an entire ~100s
                       item window, and (2) a beat's visual bleeding into an adjacent item's spoken
                       window (a spaghetti clip playing during the bouillon item's narration).
                       — SEGMENTS: a beat whose narration spans multiple concrete visual concepts
                       ("white rice... lentils... canned vegetables... [then] impossible to force
                       down") may carry `beat.segments: [{cue, startWord, endWord, media, holdSec?,
                       thematicFallback?, thematicReason?}]` — each segment cue-anchored (word-
                       level, reusing the same cue-snap infrastructure as top-level beats, never
                       arbitrary time splits), non-overlapping/monotonic, and validated with the
                       same rigor as a top-level beat (substantive `media.rationale`, scene-repeat
                       via `repeatJustification` if a segment's exact shot repeats elsewhere).
                       — NO-SILENT-LOOP: a beat or segment whose declared hold exceeds its source's
                       known duration by more than 1.5x, with no `clipIn`/`clipOut` pointing
                       elsewhere, must declare `media.loopAccepted: {reason}` (substantive, same
                       bar as `reuseRationale`) — a silent default loop is a hard FAIL. Prefer
                       stitching in a second source or shortening the hold over accepting a loop.
                       `audit_all.mjs` independently cross-checks the RENDERED item timings in
                       `data.mjs` for this: an item's `stock[]` pool's total ffprobed duration must
                       cover its b-roll window within 1.5x, or the item needs its own
                       `loopAccepted`.
                       — PACING-FIT, NOT MANDATORY GRANULARITY (2026-07-13, user clarification —
                       read before authoring segments): "it is not a must that it changes at every
                       beat or word level but it must determine that — would a sequence look
                       better with more visual beats (which it would during a hook) or should I
                       use one b-roll/image/stock and its sufficient to cover the section" (user's
                       exact words). Segmentation is a DELIBERATE PACING DECISION, optimized for
                       pacing FIT, never maximized for its own sake — there is no minimum segment
                       count anywhere in this pipeline, and a beat is always allowed ZERO segments
                       (one visual covering its whole span) when that's the right call for a calm/
                       explanatory beat. The only code-enforced consequence: if a beat has no
                       segments AND its holdSec exceeds the style profile's own
                       `pacing.brollSegmentMax` (already defined per niche in
                       `build/style_profiles/*.json` — reused here, not a new number), it must
                       carry `media.pacingRationale` (substantive, same bar as every other
                       reasoning field) explaining why one visual sufficiently covers that much
                       runtime. Hook sections want MORE visual beats (§4 HOOK RULES); explanatory
                       sections can justifiably hold one visual longer — decide per beat, don't
                       force needless segmentation on a calm section just to hit a granularity
                       target that doesn't exist.
                       — THEMATIC FALLBACK: a segment whose line is emotional/conceptual rather
                       than literal (no exact-match footage exists) may set `thematicFallback:true`
                       + `thematicReason` naming the THEME (a meal, family hardship, etc.) and why
                       the broader visual chosen fits it. This is agent judgment made at authoring
                       time — the code only validates that the reasoning was actually recorded; it
                       does not and cannot auto-classify themes (deliberately no ML/embeddings,
                       per this suite's simple/deterministic/laptop-friendly philosophy).
                       — BLEED PREVENTION: `audit_all.mjs` cross-checks every `SPECIAL.primaryBroll`
                       entry's `stock` file against the `ITEMS` entry whose `announce`/`end` window
                       actually contains that entry's start time — a keyword mismatch (the wrong
                       item's b-roll bleeding into this item's window) is a hard FAIL. No exemption.
                   ⚠ STORYBOARD ADVISOR (2026-07-13, recommended step before writing draft.json
                   beats): `node build/tools/storyboard_advisor.mjs [draft.json]` — an ADVISORY
                   planning aid, NOT a hard gate, that suggests a visual type per beat from four
                   signals: remaining TH budget vs. the §4 thCeiling, running card-type usage vs.
                   the §10 catalog (flags over-leaning on 2-3 favorites), pacing fit from the style
                   profile (hook wants more visual beats, calm sections can hold one), and a cheap
                   zone/overlap heuristic. It prints suggestions for the agent to apply or override
                   with its own reasoning — it never writes draft.json itself, same precedent as
                   thematicFallback staying agent judgment. Run it iteratively as the draft
                   develops, not just once. The real enforcement layer stays storyboard.mjs's hard
                   gates below and audit_all.mjs — this tool exists to need fewer review→revise
                   iterations getting there, not to replace them.
                   PASS A — DRAFT: after PASS 0 (specific real footage already found and placed
                   where it exists), and after reading the script + this episode's audience/
                   niche context (channel CLAUDE.md + brand.json/frame.md) and the briefing.mjs
                   inventory, draft the FULL beat-by-beat plan end to end, placing PASS 0's found
                   footage exactly where decided and filling every remaining beat with the best
                   GENERIC tier (b-roll, logo/cutout, motion-graphic, or AI illustration) BEFORE
                   any generic asset is fetched or any card is built. For every beat this draft
                   already decides which
                   visual TYPE best fits — b-roll clip, logo/brand badge, cutout prop, motion-
                   graphic (chart/count-up/map/checklist/etc.), or AI full-frame illustration —
                   using the visual decision tree below, not by defaulting to whatever's easiest.
                   Asset routing is intelligence applied per-beat, not a template filled in
                   mechanically: a beat about a named device should route to a logo/cutout combo
                   if the item is a real recognizable product, a motion-graphic chart if it's a
                   stat, b-roll if it's an ambient/lifestyle moment, etc. — decide the best fit
                   for THAT beat, not the most convenient category.
                   PASS B — REVIEW: re-read the full draft as a single pass, look for weak beats
                   (visual doesn't match content type, asset tier assigned lazily, density below
                   floor, repeated visual language, hero moment missing or weak) and correct them.
                   This is the cleanup/polish pass — tighten pacing, fix mismatched routing,
                   raise density where thin, before any build work starts.
                   ⚠ REVIEW IS NOT ONE-SHOT (2026-07-13, user-directed): "it can even
                   intelligently try a first pass at positioning items if there are issues or
                   missing fetches or items it then does more passes until it is fully covered"
                   (user's exact words). `storyboard.mjs review` validates whatever draft.json
                   currently contains — nothing about the tooling limits this to a single run.
                   If review (or the advisor above) surfaces gaps, missing/failed fetches, or
                   profile violations, REVISE draft.json and re-run review; repeat until clean.
                   `lock` should be the FINAL of possibly SEVERAL review iterations, not
                   necessarily the first — a rushed one-shot draft→lock is not the expectation.
                   review.json's mandatory `rejections[]`/`notes[]` already give each iteration a
                   written record; no separate iteration-count/pass-number bookkeeping is added
                   here — this suite's philosophy stays simple and deterministic, and draft.json
                   being a plain editable file is already sufficient support for iterating.
                   PASS C — FINALIZE: lock the reviewed plan as the cue plan doc, then proceed
                   into full creative direction (below) and encode as build/data.mjs. Once
                   finalized, deviating from the plan for a beat requires a written note (why),
                   same as any other deviation under §3.12.
                   Cue plan doc first: every card, type, zone, timing, SFX, b-roll, cutouts,
                   and the episode's hero moment (§10b). Before storyboarding, read the
                   /hyperframes-creative refs `house-style.md` + `video-composition.md` —
                   video-medium density ("produced, not generated": foreground metadata,
                   data bars, registration marks, monospace readouts, 8-10 elements per
                   full-frame scene), not web-page sparseness. Then encode it as
                   build/data.mjs (single source of truth).
                   ⚠ MANDATORY ASSET PLAN IN THE STORYBOARD: every beat that needs a visual
                   asset must name its source tier from §7 at cue-plan time — not discovered
                   later. For each item/beat write: STOCK=<query>, LOGO=<domain>, CUTOUT=<file>,
                   OPEN=<query> (tier 4b), AI=<reason-real-sources-failed>, or ILLUS=<subject>
                   (tier 5b full-frame illustration) — PLUS an `intended_use` tag per asset:
                   broll-fullframe | cutout-overlay | logo-badge | fullframe-illustration | hero
                   (routes the correct QA path mechanically). The complete enabled stock suite covers b-roll;
                   Logo.dev+Brandfetch cover brand marks; free PNGs + open-license web cover
                   real photos/diagrams; AI only fills the residual. A beat with no assigned
                   source is a storyboard gap — resolve it before writing data.mjs. ALL channels.
                   ⚠ VISUAL DECISION TREE (mandatory TRIGGER column in the cue plan): every
                   beat's content type picks its visual BY RULE, not vibe —
                   stat/number→chart/odometer count-up · name/intro→lower-third ·
                   quote/key point→editorial overlay · place→map pin zoom · list/steps→animated
                   checklist · comparison→split-screen do/don't · mechanism/anatomy→SVG draw-on
                   or AI illus plate (5b) · product→hero plate · story→patient-story card +
                   Ken Burns photo. Skipping the trigger-mapped visual for a beat = deliberate,
                   noted choice — never ignorance.
                   ⚠ STYLE PROFILE (cue-plan header, HeyGen phase-1): per-episode STYLE PROMPT —
                   pacing target (sec/beat), tone, overlay-density lean, palette lean within
                   brand — channel defaults live in frame.md; §10a episode identity references it.
2. TRANSCRIPT    — DEFAULT (2026-07-07, revised): node build/tools/transcribe_aai.mjs
                   TH_Converted.mp3 --language de --output_dir videos/EpXXX/build/transcript/
                   (prefer the audio-only twin when present). Cloud STT via AssemblyAI
                   (universal-3-5-pro, falls back to universal-2) — not CPU-bound, so it
                   sidesteps this machine's whisper bottleneck entirely: validated on
                   Herzchild Ep008's ~18min episode at 4.5min wall-clock (vs ~46min for
                   faster-whisper, vs openai-whisper dying after ~1h40m with no output on the
                   same file). Emits the same segments[]/words[] JSON shape (seconds,
                   AssemblyAI's ms timestamps converted) existing tooling reads — no downstream
                   changes needed. Requires ASSEMBLYAI_API_KEY in .env (present in all 3
                   projects' .env, synced like the other API keys).
                   ⚠ ALWAYS pass --language: an unset/wrong language can mistranslate — German
                   channels must pass --language de. No estimated timing when a transcript
                   exists. CURRENT OVERRIDE: AssemblyAI is mandatory. A key/quota response
                   stops the run and is reported to the user; no local transcription route may
                   start without that explicit user decision. The fallback notes below are
                   historical diagnostics, not standing authorization.
                   Historical local transcription experiments are retained in LESSONS.md for
                   diagnosis only. They are not an executable fallback ladder. If AssemblyAI
                   returns a key/quota error, STOP and report it to the user.
3. ASSET FETCH   — execute the schema-v3 media plan. Search the owned library first, then every
                   enabled provider whose declared capabilities match each allocation's required
                   media type and narrative function. Stock-image allocations compare Pexels,
                   Pixabay, and Unsplash; open/historical, archive, logo, SFX, map, and specialist
                   allocations invoke their complete relevant provider sets. Use at least three
                   context-derived query families. Independent review selects from the immutable
                   combined batch; no first-result, provider-first, silent skip, or metadata-only
                   selection is valid. Generation is last and only after a hash-bound terminal miss.
4. PROMPTS       — write nanobanana_prompts_EpXXX.md for RESIDUAL assets only (what tiers
                   1–4b could not cover) → STOP #1, hand to user. Keep the batch small.
                   TWO mandatory sections: `## CUTOUT SUBJECTS` (chroma rules §6a) and
                   `## FULL-FRAME ILLUSTRATIVE` (tier 5b — 16:9, ≥2048×1152, no baked-in
                   text; delivered images go to assets/illus/, QA = Gate 2N). See §7b.
5. npm run cutout -- <dir> — every delivered image through the meticulous cutout pipeline
                   (§6). No raw image is ever composited.
6. npm run gen   — EPISODE_ID=EpXXX node build/gen.mjs emits chapter compositions.
6.5 SLICE       — MANDATORY after gen, before audit: node build/tools/slice_episode.mjs EpXXX
                   Cuts assets/TH.mp4 into per-chapter input-video.mp4 files using accurate
                   seek + re-encode (-g 48 -keyint_min 24 for renderer seek-ability).
                   ⚠ SKIPPING THIS STEP causes ALL chapters to replay intro audio (data-start="0"
                   on the full TH.mp4 → every chapter plays from second 0). Root cause of EP020
                   failure. Gate 2J (audit) catches it immediately post-gen — run audit after
                   slice to confirm durations match expected chapter lengths (±3s).
7. npm run audit -- <chapters dir> — automated gates (§8). Fix every FAIL before rendering.
8. SNAPSHOT SMOKE— npx hyperframes snapshot --at <midpoints> per chapter (seconds, not a full
                   render) and EYEBALL the frames — catches CSS-not-applied / missing-hero /
                   unstyled-corner failures the static gates cannot see. Delete snapshots/ after.
9. RENDER        — EC2 SPOT FIRST, local fallback (flipped 2026-07-10, user directive):
                   node build/tools/ec2_render.mjs videos/EpXXX/chapters --all
                   Not Lambda (architectural ENOSPC ceiling — @hyperframes/aws-lambda's planner
                   extracts the WHOLE composition's frames into a single invocation's /tmp,
                   hard-capped by AWS at 10GiB, before any chunking starts; not tunable). Not
                   Fargate (too expensive for sustained render workloads). EC2 Spot: tar the
                   chapter's REFERENCED assets only (chapters/<ch>/assets+fonts are symlinks to
                   a 1.3GB project-root tree — never tar the raw symlinked dir) → upload to S3 →
                   launch one self-terminating c6i.2xlarge Spot instance (account's
                   eu-north-1 Spot vCPU quota is 8; a 32-vCPU increase is pending with AWS
                   support — retest instance sizing once approved) → poll for the result →
                   download → DELETE the S3 job prefix immediately (mandatory: S3 stays empty
                   between jobs, cost mitigation). On ANY Spot failure (capacity, timeout, boot
                   error) or exception, falls back to a local render automatically — never
                   leaves a chapter unrendered. Validated end-to-end 2026-07-10 after 6 live
                   test iterations (see SUITE_LESSONS.md for every fix that took: tar path
                   quoting, symlink staging, ffmpeg/Node/Chrome-lib bootstrap on Amazon Linux
                   2023, npm ci→install, and a cleanup-on-every-exit-path bug).
                   Local fallback — via the wrapper (never bare hyperframes render for chapters):
                   npm run render:ch -- videos/EpXXX/chapters --all
                   Quality is auto-selected: ≤130s chapters → high; >130s → medium (this
                   machine's HyperFrames 10-min encode timeout kills >130s at high — proven
                   across 7 failures; medium's streaming encode avoids it and is delivery-
                   grade). This is the machine's FIRST CHOICE, not a fallback; RENDER_QUALITY
                   env overrides. UNVALIDATED OPTIMIZATION (2026-07-07, not yet default): this
                   machine's NVIDIA GPU supports NVENC (`ffmpeg -encoders` lists h264_nvenc/
                   hevc_nvenc) and `hyperframes render` exposes `--gpu` for GPU encoding —
                   worth an A/B test (render one chapter with RENDER_GPU=1 wired into
                   render_chapter.mjs's spawnSync args vs without) before making it the
                   default; encode-time win is plausible but unverified end-to-end (output
                   correctness, quality-vs-CRF behavior on NVENC not yet confirmed on this
                   suite). Once validated, land in canonical + sync.
                   Wrapper VERIFIES output (size + ffprobe duration vs manifest
                   ±0.5s) and auto-updates the render checklist — a killed run resumes at the
                   next unrendered chapter on any instance. Background, 2 concurrent max.
                   Our two-stop contract (§0) supersedes the CLI skill's ask-before-render
                   convention — episode renders proceed autonomously.
                   LAMBDA — SUPERSEDED 2026-07-10 by EC2 Spot (see step 9 above). Lambda's
                   architectural ENOSPC ceiling makes it non-viable for any talking-head chapter
                   regardless of cost tuning; do not route chapters there. AWS_GUIDE.md's Lambda
                   setup notes are kept for historical/troubleshooting reference only.
10. VISUAL QA    — npm run audit:visual -- videos/EpXXX/chapters (MANDATORY, post-render,
                   before concat). Samples an ACTUAL frame from each rendered chapter's
                   render.mp4 at every text-bearing card's midpoint and measures real pixel
                   luminance under the text — catches what the structural/CSS-declared gates
                   (2D, contrast) can't: a card composited over a brighter-than-expected B-roll
                   frame, a busted image render, or a wash that didn't apply. This is the gate
                   that would have caught the EP021 14:36 failure. Any FAIL is a hard stop —
                   fix the composition (retime the card, strengthen the wash) and re-render.
11. CONCAT+MIX   — EPISODE_ID=EpXXX ./build/final_concat.sh (shuffle BGM, duck, loudnorm).
12. npm run ytmeta -- EpXXX — YouTube description w/ chapter timestamps, SRT captions,
                   Pexels attribution block. After the verified final render, optionally
                   npx hyperframes feedback --rating <1-5> --comment "..." (once per episode).
                   → STOP #2: report final MP4 + audit summary.
```

## 3. PRODUCTION STANDARD — every episode, no exceptions
1. Chapter-embedded-video architecture (§1).
2. Every item/beat has a verified, context-fitting final-production visual selected through its
   schema-v3 allocation and function-aware ladder. B-roll allocations require real comparative
   search across every enabled relevant provider; beats allocated to designed takeovers, maps,
   documents, still treatments, or other justified production classes keep that locked function.
3. Every AI-generated asset through its QA path before use: cutout subjects → cutout
   pipeline (§6); full-frame illustrative plates (tier 5b) → assets/illus/ + Gate 2N
   (res/aspect/tint/Ken Burns). No raw AI image is ever composited.
4. Explicit non-overlapping coordinates per zone (§5) — collisions impossible by construction
   AND proven by `npm run audit`.
5. Per-event native SFX, varied per beat, round-robined across tracks 10–17 so simultaneous
   SFX never share a track. Direct children of composition root, never inside `<template>`.
6. Deliberately select and record BGM against storyboard tone and pacing; never shuffle at concat.
   The locked cue may loop only when the music plan explicitly permits a seamless bed. It is SIDECHAIN-DUCKED
   against the voice (final_concat: BGM idles ~0.12 in VO gaps, sidechaincompress dips it
   ~10–14dB under speech and swells it back in pauses — dynamic mix, not a flat bed),
   edge fades, `amix`, then `loudnorm=I=-16:TP=-1.5:LRA=11` always last.
7. Persistent channel bug top-right (x:1820 y:40 w:60 h:60, true-alpha monogram, ~40% opacity).
8. Cold open (3s full-frame title before host) + outro CTA (4–5s subscribe/next-episode,
   BGM swell). Outro CTA must respect YouTube end-screen safe area (§9).
9. Chapter stingers — every chapter opens with a 0.4–0.5s brand-wash wipe baked into the
   composition head (and the wash is the same at each chapter's tail), so concat cuts read as
   designed transitions, not hard cuts.
10. Broadcast grain overlay (subtle, ~0.035 opacity, mix-blend overlay) + bottom progress rail
    on list/countdown formats — on every channel, not just TQP.
11. Self-flag before shipping: a storyboard of flat color cards with no b-roll/imagery is thin —
    say so in the cue plan, don't wait to be compared to a sibling channel.
12. NO RUDIMENTARY FALLBACKS. When a step fails (matting, stock fetch, transcript, render),
    fix the root cause or regenerate the input — never quietly substitute a cheaper visual
    (flat color card instead of the planned cutout, generic prop instead of the branded one,
    estimated timing instead of the transcript). Premium is the floor, every episode; a
    degraded substitution must be flagged explicitly, never silently shipped.

## 4. RETENTION / AVD — minimums are floors, storyboard to exceed them
- **RETENTION AND AVD ARE THE #1 GOALS.** Every storyboard/audit decision is judged first by
  "does this hold the viewer" — premium visuals exist to serve retention, not decoration.
- **NO LOOPING FOOTAGE — hard fail.** B-roll must never loop or freeze: no `loop` attribute,
  and no b-roll window longer than its source clip (audit checks both via ffprobe). A repeated
  clip reads as cheap and bleeds AVD. If the beat is long, use TWO different clips or trim the
  window — never stretch one.
- **HOLD CAP — hard fail (Gate 2O), ADAPTIVE.** Default: no single b-roll clip or illustrative
  plate holds >8s (HeyGen pacing rule — premium pacing is cut-driven, not parked footage).
  The number is a per-niche/per-video decision, not dogma: a meditation/documentary beat may
  hold 12s, breaking-news 4s. Tune via `build/audit_rules.json` (channel default) or
  `videos/EpXXX/audit_rules.json` (episode override) — keys: brollHoldMax, illusHoldMax,
  coverage, maxGap, takeovers, cardTypes, faceZone(false for no-host formats). The chosen
  numbers are named in the cue plan (§10a episode identity / STYLE PROMPT sets them); the
  override file IS the written record — adaptive is fine, silent loosening is not.
- **READABILITY FLOOR — hard fail (Gate 2R), suite-wide (2026-07-10 evening).** Fixed hold-time
  caps on text-dense cards (a stat callout, comparison bars, citation strip, medication chip,
  patient story, etc.) must never be arbitrary constants unrelated to how much text is in the
  card — a card holding fixed 6-7s regardless of a 3-line German compound-noun label is not
  readable by an older/55+ audience, and multiple such cards visible at once (even in different
  screen corners, zero rect collision) reads as clutter no viewer can process. Two rules:
  (1) **Dwell**: every "readable" card's on-screen duration must clear
  `max(minHoldFloor, charCount/readingCPS + padSeconds)` — defaults `readingCPS:12` (chars/sec,
  ~140wpm, the conservative/accessible end of broadcast-captioning norms),
  `padSeconds:1.2`, `minHoldFloor:3.5`. Tunable per channel in `branding/brand.json`'s
  `readability` block. This is DISTINCT from any `audio.wpmTarget` field — that's narration/TTS
  pacing only, never on-screen dwell time. (2) **Max simultaneous readable cards**: at most 1
  (channel-tunable via `maxSimultaneousReadableCards`) text-dense card may be visible at once —
  identity/decorative elements (step-number chips, hero product images, registration marks,
  captions) are exempt, only *readable* types count. Enforced by
  `build/tools/audit_readability.mjs` (mirrors the formula in each project's `gen.mjs`
  `readHold()` — keep both in sync per project). This does NOT relax the §10c 8-10-elements/
  scene density floor — that governs decorative richness; this governs how much the viewer is
  asked to READ at once, an orthogonal concern.
- **TRAIL-OUT 0.5s.** A visual tied to a VO phrase exits 0.4–0.6s AFTER the last related word
  ends (never at the exact millisecond — the flash-cut on a word boundary reads cheap), clamped
  so the next slot's 0.4s gap (Gate 2A) is preserved. Gen applies TRAIL_OUT=0.5 to word-snapped
  exits automatically.
- **HOOK RULES (first ~30s, strictest zone of the video).** The hook decides AVD. Storyboard
  it beat-by-beat: cold open ≤3s to host; every visual in the hook appears ONCE (no repeated
  or looping footage, no static card sitting >8s); at least one pattern-interrupt (takeover,
  count-up, kinetic type) before 25s. The storyboard review must explicitly sign off the
  hook segment against these rules BEFORE build — a hook violation found at audit is a
  storyboard failure, log it to LESSONS.md.
- **≥60% of runtime has an overlay/B-roll visible; ≤15s max bare talking-head gap** (raised
  2026-07-10 — the default per-item takeover covers its entire window, so a healthy chapter
  clears this comfortably; a chapter that doesn't is leaning on TH instead of B-roll/takeovers).
  Bare-TH ceiling is tracked explicitly as `thCeiling` (default 0.40) in `audit_layout.mjs`.
- **MULTI-CLIP B-ROLL + MULTI-BEAT PACING for any item window over ~30s** (correction pass
  2026-07-11, post-EP021 delivery review): a full-frame `itemTakeover()` card trivially satisfies
  the chapter-level COVERAGE gate above by itself — it's the same one card-host the whole window.
  That let EP021 ship with exactly ONE stock clip per item (`it.stock` as a single string),
  clamped to its own short native duration (Pexels/Pixabay clips run 6-16s) and faded out early,
  leaving 50-75s of every 65-90s item window as a static frame with no motion — sparse B-roll and
  B-roll/VO mismatch that no gate caught, because none of them checked B-roll *specifically*
  within an item's own window. Fix, now the default for any item window this long:
  - `it.stock` is an array of 2-4 clips (`build/data.mjs`), each fetched/matched to a different
    sub-fact within that item's narration span where possible (origin/nutrition/storage/price),
    not one generic clip for the whole thing.
  - `gen.mjs`'s `buildBrollChain()` (used by `itemTakeover()`) chains them back-to-back with
    crossfades across the full window, looping the pool if it runs out before the window ends —
    accepts video (`assets/stock/`) or still-image (`assets/illus/`, Ken Burns) entries in the
    same array, so a nano illustrative plate can fold directly into an item's own chain instead
    of needing a separate `SPECIAL.illustrations` slot.
  - Text reveal pacing scales dwell times from the item's actual `dur` instead of fixed fractions
    (previously assumed short windows — see git history for the negative-offset bug this could
    produce), and a long leftover tail after the source citation gets a subtle motion-only pulse
    so the frame doesn't read as fully inert for 50+ seconds.
  - Mechanically enforced per-item (not just per-chapter) by the ITEM B-ROLL FLOOR gate in
    `audit_layout.mjs` — same `FLOOR.coverage` threshold, computed against each `tko<n>` card's
    own window using its `tkobr<n>_*` chain segments, so one starved item can't hide behind a
    chapter average.
- ≥1 full-frame takeover per chapter; ≥2 distinct card types per chapter (lowered from 6 on
  2026-07-10 — the default `itemTakeover()` composition carries image+logo+name+stat/store+source
  inside ONE card-host type, so variety now lives inside the takeover, not across host count; a
  well-built item chapter runs ~99% coverage with just `pbr`+`itemtko`, denser than the old mix).
- Every item/beat gets ≥2 distinct visual events (e.g. number callout + product hero + one of:
  count-up, story prop, storage chip, b-roll).
- Vary card types beat-to-beat — no two consecutive items visually identical.
- Audit re-checks density item-by-item: any beat thinner than its neighbors gets fixed pre-ship.

## 5. ZONES & NO-OVERLAP (1920×1080 @ 25fps, absolute px only — no rem/em/vw)
- Avatar face centered ~x:580–1340 — nothing wider than ~540px in the top half may enter it.
- Zones: top-left numeric/image (x:60, max-w 500), mid-left timed-slot stack, bottom strip
  (y:840+, full width OK — below shoulders), top-right reserved for channel bug.
- **Bottom 64px (y:1016–1080) is RESERVED for the burned-in caption strip (`.cc-bar`, always
  on, added 2026-07-10)** — no card content may render there.
- **Bottom 150px (y:930–1080) is the CAPTION QUIET ZONE (raised from an 84px literal-clearance
  floor to 150px, 2026-07-10, user directive)** — captions are near-continuously active through
  any item chapter, so a card technically clear of the 64px strip but sitting right above it
  still reads as visually crowded/competing with the caption; ease-of-reading for an older
  audience beats packing more in. No card content (other than the caption itself) may render
  below y:930. Every stock bottom-anchored card type (srcc, tko-src, broll-caption, hook, prom,
  disc) is already nudged to `bottom:150px` in `gen.mjs`; a new bottom-anchored card type must
  do the same. Mechanically enforced by `audit_layout.mjs`'s CAPTION QUIET ZONE gate for
  separately-tracked card-host types; full-frame takeover internals (e.g. `itemtko`'s `tko-src`/
  `tko-stat`/`tko-store`) are enforced by their real CSS `bottom:` values only (not a separate
  card-host, so not independently gated) — verify by eye/snapshot when touching that CSS, per
  the "move the real box, not just the audit rect" rule below.
- **Same rule applies to text density/pacing, not just position**: don't stack multiple text
  reveals simultaneously just because they fit geometrically — sequence them with generous
  per-element dwell time (`itemTakeover()`'s stat/store→source sequencing, added 2026-07-10, is
  the reference pattern: reveal, hold, fade out, THEN reveal the next thing). Two
  simultaneously-visible text blocks reads as clutter even at zero rect collision (SUITE_LESSONS,
  Webber hyper) — audience-appropriate pacing is a content-authoring discipline the gates can
  only partially enforce.
- **When a new reservation (like the caption strip) forces a card to move, move the REAL CSS
  box, not just its audited rect** — shrinking `audit_geometry.json` to dodge a collision FAIL
  fixes the AUDIT, not the VIDEO (Webber hyper hit this exactly: an audited rect shrank to clear
  a new cc-bar collision, but the real CSS box still visually obscured a neighboring card's
  text; audit stayed green, the shipped video didn't). Verify any zone/reservation change against
  an actual rendered frame, not just a passing gate.
- Sequential time slots per zone — simultaneity impossible by construction.
- Every card: explicit left/top/width/height in inline style + data-start/data-duration.
  That is the contract `audit_layout.mjs` verifies mechanically (rect × time intersection).

## 6. CUTOUT PIPELINE — meticulous, never naive
Goal: the subject survives intact — no chroma-key holes, no white-on-white eaten labels,
no halos. Three stages, all mandatory:
**(a) Prompt-side prevention.** Background DEFAULT is solid chroma green `#00FF00` — proven
necessary: an EP018 batch prompted on "pure white background" had 3 of 14 subjects EATEN by the
matte (white/cream labels dissolved into the white bg). Only deviate when the subject itself is
green/leafy → solid magenta `#FF00FF`. Plain white backgrounds are BANNED for product/label
subjects. Plus: no drop/contact shadow, subject fully separated from edges, even flat lighting
(no rim glow bleeding into bg), centered and fully in frame. NEVER "no logo/no watermark/no
branding" negatives.
**(b) Removal + QA.** `npm run cutout -- <in.png|dir>` runs:
  1. ffprobe pix_fmt check — `rgba` with real transparency passes through to QA; flat rgb24
     goes to `npx hyperframes remove-background --device cpu`.
  2. sharp-based alpha QA on the result: subject coverage % vs source, interior holes
     (transparent islands INSIDE the subject mass), edge-halo sampling (semi-transparent fringe
     carrying bg color), leftover background islands.
  3. Contact sheet: subject over checkerboard + over dark + over light, written next to the
     output — a 2-second visual verify catches what stats miss.
  4. HARD FAIL (exit non-zero, listed in report) if subject lost mass or has interior holes —
     regenerate or re-matte; never composite a failed cutout.
**(c) Brand verify.** Visually confirm the real brand mark is legible on every asset. Prompted
brand ≠ rendered brand. Missing/illegible → flag + regenerate; never silently ship generic.

## 7. ASSET SOURCING — mandatory multi-tier, planned at storyboard time
Every beat that needs a visual asset gets its source assigned IN THE STORYBOARD CUE PLAN,
not discovered mid-build. All applicable tiers are used simultaneously — they are not a
waterfall. Run (a)+(b)+(c) in parallel in step 3 of the pipeline:

**Tier 1 — Own libraries** (zero latency): `assets/stock/`, `assets/cutouts/` (incl.
   `cutouts/logos/`), `assets/illus/`, `assets/sfx/`, `assets/openmedia/`. Check these first;
   never re-fetch what's already local. **Code-enforced (2026-07-13, all projects)**, not just
   a doc rule: `fetch_stock.mjs`, `fetch_openmedia.mjs`, `fetch_logos.mjs`, and `fetch_sfx.mjs`
   all skip the fetch by default when a matching asset already exists on disk with a clean
   manifest record (`--refetch` forces a fresh fetch when you genuinely want one). **NanoBanana
   (Tier 5) has no automated fetch tool — prompts are hand-authored — so this check is the
   agent's job before writing a single prompt line**: grep/list `assets/cutouts/` and
   `assets/illus/` for an existing asset covering the same subject before adding it to
   `nanobanana_prompts_EpXXX.md`. This was previously skipped in practice (2026-07-13,
   user-reported) — treat it as a mandatory pre-write step, not an optional nicety.

**Tier 2 — complete relevant stock suite** (b-roll video + photos): the schema-v3 provider engine
   searches Pexels, Pixabay, Unsplash, and every enabled capability-matching stock provider across
   at least three context-derived query families. A separate critic compares the immutable combined
   batch on semantic fit, visible action, tone, audience fit, editability, and quality. Provider
   order never decides the winner; no provider is used only after another returns empty, and a
   first API result is never production evidence.

**Tier 3 — Brand logos** (Logo.dev + Brandfetch): `npm run logos -- <domain-or-name>...`
   — logo.dev CDN by domain (primary, fast), Brandfetch full brand API (fallback).
   Use for: brand badge overlays on product cards, org/citation marks, source badges.
   ⚠ MANDATORY visual verify: name-search can resolve to the wrong company (proven:
   "Log Cabin" → Log Cabin Homes, not the syrup brand) — prefer domains; eyeball every
   result; no-alpha logos go through `npm run cutout`.

**Tier 4 — Free PNG libraries** (cleanpng/stickpng/pngwing): manual grab for real branded
   product shots at specific angles APIs cannot give you. Verify license, run cutout QA.

**Tier 4b — Open-license web harvest (keyless)**: `npm run openmedia -- "<query>"` —
   Openverse (aggregated CC/PD) + Wikimedia Commons (PD/CC anatomy diagrams, historical
   photos, maps). ONLY permissive licenses accepted (PD/CC0/CC-BY/CC-BY-SA — NC/ND rejected
   at fetch); license+author+source auto-captured in openmedia_manifest.json and emitted in
   the ytmeta attribution block. First choice over AI for anything that exists as a real
   diagram/photo — a real anatomical illustration beats a generated one.

**Tier 5 — AI generation (NanoBananaPro/ChatGPT) — RESIDUAL ONLY**: only for assets that
   tiers 1–4b genuinely cannot provide. Minimize this batch. This is the ONLY tier that
   pauses the pipeline (STOP #1). Delivered as `nanobanana_prompts_EpXXX.md`. Two classes:
   **5a — Cutout subjects** (products, props, portraits): chroma-green prompt rules §6(a),
   delivered to assets/nano/, MUST pass the cutout pipeline (§6).
   **5b — Full-frame illustrative plates** (mechanism/anatomy/disease-sign visualization —
   "show what the doctor is describing"): 16:9 full-bleed, ≥2048×1152, NO chroma background,
   NO baked-in text (spellcheck can't reach pixels — captions come from the composition).
   Delivered to persistent `assets/illus/`; composed as b-roll with MANDATORY Ken Burns push
   + brand `.broll-tint` (+ optional composition-side caption). QA = audit Gate 2N. Winners
   persist across episodes like cutouts.

**§7c FALLBACK LADDER (when an asset step fails — never silent, §3.12):**
   (a) relaxed re-query, same tier — `npm run stock` runs one automatic RELAX pass
       (2-word queries, halved min-width, minDur−2) and flags the manifest `relaxed:true`;
       a final miss is recorded `UNRESOLVED` in the manifest, never dropped;
   (b) lateral tier swap — own library ↔ Pexels/Pixabay ↔ open-license web (4b) ↔ free PNG ↔
       logo APIs, whichever neighbors the need;
   (c) AI full-frame illustrative (5b) with Ken Burns + tint — joins the STOP #1 batch;
   (d) written waiver in the cue plan + PIPELINE_STATE (§0) — rare enough to feel like an event.
   Invariants: the beat's DURATION never changes (only the asset type); every rung taken is
   logged (`state.mjs log`); silent substitution stays a hard FAIL.

Everything from ANY tier: verify correct subject, brand mark legible, alpha where needed
(cutout QA §6), duration/resolution for clips. No silent substitution (§3.12).
**KEY-QUOTA ALERTS:** every keyed fetch tool (stock, logos, transcribe) detects 401/402/403/429
and prints a loud "API KEY ALERT — TELL THE USER" banner naming the service and whether the key
is exhausted vs invalid. An agent seeing that banner reports it to the user in its next message
— quota exhaustion is never silently absorbed by a fallback.

## 7b. AI IMAGE PROMPTS (NanoBanana / GPT Image 2.0 — supplementary tier only)
- Delivered as `nanobanana_prompts_EpXXX.md` in project root — never only chat text (STOP #1).
- **ENGINE TAG (2026-07-13, dual-agent §0e):** the file header declares
  `engine: nanobanana` (claude-only mode — user generates) or `engine: gpt-image-2.0`
  (codex modes — Codex generates directly, incl. alpha-transparent output). Same prompt spec,
  same technical requirements, in BOTH cases: solid single-color background, no drop/contact
  shadow, full subject separation, even flat lighting, centered fully-in-frame subject. And in
  both cases the verification chain is unchanged and mandatory: ffprobe rgba check → cutout
  pipeline → Gate 2C (logos) / Gate 2N (full-frame) / relevance scorecard + `verified_content`
  (AI-gen filler b-roll stills/diagrams/anatomy). The engine changes WHO generates, never what
  passes.
- Keep the batch SMALL: only what tiers 1–4b could not source.
- TWO mandatory sections, each entry tagged with target filename + `intended_use:` line:
  `## CUTOUT SUBJECTS` (5a — chroma rules below, → assets/nano/ → cutout pipeline) and
  `## FULL-FRAME ILLUSTRATIVE` (5b — 16:9, render ≥2048×1152, full-bleed medical-illustration/
  cinematic style per channel palette, NO baked-in text/labels, → assets/illus/ → Gate 2N).
- Real, recognizable brand/label names on EVERY plausible labeled object — foods, medicines/
  supplements (real boxes/blister packs), devices, store/clinic signage, locations (name the
  real city/institution). Ask "what's the real version of this?" per beat; generic = cheaper.
- Background/lighting per §6(a). Include the intended cutout size/orientation.
- Persistent winners get promoted to `assets/cutouts/` for reuse across episodes.

## 8. AUTOMATED AUDIT GATES — `npm run audit -- <chaptersDir> [--full]` before every render
One command, all gates (build/tools/audit_all.mjs). Parses generated chapter HTML + the GSAP
timeline and reports PASS/FAIL per chapter. GATE THRESHOLDS ARE ADAPTIVE per channel/niche/
episode via `build/audit_rules.json` + `videos/EpXXX/audit_rules.json` (see §4) — the gates
themselves never turn off, only their numbers move, and every override is a named cue-plan
decision:
- **PIPELINE PROVENANCE** (audit_all.mjs, runs first): checks that mandatory upstream steps
  were completed before render. FAIL if no transcript file found on disk (§2.2). FAIL if
  assets/stock/ is empty AND no stock step in PIPELINE_STATE.md (§3). Catches the
  resume-mid-pipeline failure mode (Ep006: stock+briefing skipped → thin episode shipped).
- **Spellcheck** (audit_text.mjs): every visible on-screen word against hunspell dictionaries
  (langs per project `build/spell_config.json` — en for TQP, de+en for German channels). Real
  brand/proper names go in the config's ignore list; a flagged typo or wrong-locale spelling
  (e.g. "FAVOUR" on a US channel) is a FAIL. One typo on screen kills premium.
- **Choreography** (optional, deep): `node <skills>/hyperframes-animation/scripts/animation-map.mjs
  <chapter-dir>` — dead zones, stagger consistency, lifecycle warnings on the real timeline.
- **Contrast — HARD FAIL, no waiver (upgraded 2026-07-12, all projects, user-directed)**:
  `hyperframes validate` reports WCAG AA contrast as a non-fatal warning on its own, but
  `audit_all.mjs` and `render_chapter.mjs` now scan its output for contrast lines and force a
  hard stop — a chapter with any sub-3:1 (sub-4.5:1 for non-large text) on-screen text cannot
  pass audit or reach render. Unskippable, no waiver entry accepted. **Historical gotcha, FIXED
  UPSTREAM (2026-07-13)**: on hyperframes ≤0.7.43, the checker only accepted a background as
  real if its alpha was `>=0.999` — a semi-transparent pill/wash fell back to sampling raw
  pixels *around* the text box, reporting false-low ratios regardless of true darkness (root
  cause + fix: SUITE_LESSONS.md 2026-07-12, EP021 ch7-9). **As of hyperframes 0.7.55** (pin
  bumped 2026-07-13, all projects) the checker was rewritten upstream: it now hides the text's
  own paint (`color:transparent`) and samples the REAL composited screenshot underneath
  directly — alpha/gradient backgrounds are no longer a blind spot. The opaque-background fixes
  already applied (`.cc-text`, `--glass`, `.broll-caption`, etc.) are harmless to keep and still
  good practice, but are no longer a hard requirement for this check to pass. If a future
  hyperframes upgrade ever reports contrast failures that don't visibly correspond to a real
  readability problem, re-read `node_modules/hyperframes/dist/commands/contrast-audit.browser.js`
  before assuming the old alpha rule again — it may have changed again.
- **Design adherence** (post-authoring): verify colors/type/corners/spacing against the
  channel's frame.md per /hyperframes-creative `design-adherence.md` — a card in the wrong
  brown or off-brand radius is a FAIL even when every functional gate passes.
- **Collision**: no two visible card rects intersect in space AND time (b-roll tint + rail +
  bug exempt as designed background layers).
- **Face zone**: no card wider than 540px intersecting x:580–1340 in the top half.
- **Coverage + Card Variety**: % runtime with ≥1 overlay, longest bare gap, takeover count,
  distinct card types — ALL against §4 floors. Card variety < 6 is a HARD FAIL (was WARN
  until Ep006 audit — soft gate shipped thin episodes silently).
- **B-ROLL PRESENCE**: every chapter with overlay cards AND duration ≥30s must have ≥1 b-roll
  clip with a real file on disk. Zero b-roll = HARD FAIL (PRODUCTION_MASTER §3.2). Catches
  `brollFile: null` in data.mjs before render — not after shipping.
- **SFX**: no two `<audio>` on the same track overlapping in time; all referenced files exist.
- **FONTS (first-choice enforcement)**: every font family used must have a declared
  @font-face whose file EXISTS — a missing face or file means Chrome silently substitutes a
  system font, which is exactly the silent-fallback class §14 bans. Both modes are FAILs.
- **Assets**: every src/background-image resolves; every image is rgba where alpha expected.

NEW MANDATORY GATES (added 2026-07-05, EP020 post-mortem — all in audit_layout.mjs):
- **2J SLICE DURATION**: input-video.mp4 per chapter must be within ±3s of expected chapter
  duration. If >30s over → FAIL "SLICE MISSING" — full TH.mp4 in place, run slice step.
  Root cause of EP020: all chapters replayed intro. Gate catches it instantly post-gen.
- **2K CUTOUT ALPHA** (strengthened 2026-07-10): all cutout PNGs referenced in HTML must be
  rgba (not rgb24) — FAIL if pix_fmt ≠ rgba. AND the alpha channel must show real transparency,
  not just a valid format: FAIL "CUTOUT NOT KEYED" if the alpha-as-luma average is >250/255
  (background wasn't actually removed — e.g. a white product box like baking-soda silently
  surviving a green/magenta chroma key). `chroma_key.mjs` also self-verifies at key-time now
  (≥3% of pixels must key out or it exits non-zero) — this is the second line of defense.
- **2M STALE CONTENT**: rendered HTML scanned for known prior-episode narrative strings.
  FAIL if found — means gen.mjs has hardcoded episode-specific text; make it data-driven.
- **2A PHERO BLEED**: consecutive phero cards must end ≥0.4s before next card starts.
  FAIL if gap <0.4s — adjust phero duration formula (buffer `-0.5` minimum).
- **2B BROLL TINT OPACITY**: `.broll-tint` gradient stops must be ≥0.55. FAIL if <0.40,
  WARN if <0.55. Floor: TQP uses 0.62/0.68; below 0.55 = text illegible over bright footage.

NEW MANDATORY GATES (added 2026-07-08, HeyGen-architecture adoption — all in audit_layout.mjs):
- **2N ILLUS QA**: every `assets/illus/` image must exist and be 16:9 (±0.02). Sourced plates
  must be at least 1920x1080; registered generated plates use the protected generated-image
  floor (1600x900 landscape / 900x1600 portrait) plus independent clarity/artifact review.
  Every plate sits under `.broll-tint` and carries its locked motion treatment; static fails.
- **2O 8-SECOND HOLD CAP**: any b-roll window or illus plate >8.5s = FAIL (§4).
- **2P PLACEHOLDER LEAKS**: raw `{{…}}` anywhere, or visible `${…}` / `undefined` / `NaN` /
  `[object Object]` / `[EST]` = FAIL. (Bare "null" = WARN on en-only channels only — it is
  the German word for zero.)
- **2Q TEMPORAL INTEGRITY**: chapter duration must be anchored by the track-1 slice (else
  FAIL); negative starts, non-positive durations, and any card/b-roll/SFX overrunning the
  chapter end = FAIL. Non-stinger overlays inside the 0.4s head/tail brand-wash = WARN.

NEW MANDATORY GATES (added 2026-07-10, production overhaul post-EP021 — all in audit_layout.mjs):
- **2C ASSET UTILIZATION**: every `img`/`stock`/`story`/`logo` field the storyboard (`data.mjs`)
  declares, and every `SPECIAL.primaryBroll[].stock`, must appear referenced in at least one
  generated chapter's HTML. FAIL "FETCHED BUT UNUSED" per missing entry — planning + fetching an
  asset that never gets placed is the same severity as a PROVENANCE FAIL, not a shippable gap.
- **2D TEXT CONTRAST**: real WCAG luminance-contrast ratio (fg vs bg per card type, configured
  in `build/audit_contrast.json`) — FAIL if below the type's threshold (default 4.5:1, 3.0:1 for
  large/display text). Replaces relying on 2B's tint-opacity proxy alone for readability.
- **TH-DOMINANT / raised COVERAGE floor**: coverage floor raised 45%→60%, maxGap 20s→15s,
  explicit `thCeiling` (default 0.40) tracks bare-talking-head time — FAIL if a chapter leans on
  TH instead of B-roll/takeovers (§4).
- **CAPTION QUIET ZONE**: no separately-tracked card-host type (srcc, tko-src, broll-caption,
  hook, prom, disc, etc.) may have its rect's bottom edge below y:930 (150px floor above the
  burned-in caption strip, §5) — FAIL if it does, even without literal overlap with the caption
  strip itself. Full-frame takeover internals are exempt from this gate (enforced by real CSS
  instead, see §5).
- **VISUAL QA** (`build/tools/audit_visual.mjs`, separate command, POST-render only — needs
  render.mp4 to exist, see §2 step 10): pixel-level check, not structural. Extracts a real frame
  at each text-bearing card's midpoint and measures actual composited luminance under the text
  region against the card type's declared fg color (`build/audit_contrast.json`) — catches a
  card sitting over a brighter/darker-than-expected B-roll frame or a wash that silently failed
  to apply, which the CSS-declared Gate 2D cannot see (2D checks what the stylesheet SAYS the
  background is, this checks what it actually rendered as).

STAT CARD CONTRAST FLOOR (§10c): stat hero number must achieve ≥7:1 (WCAG AAA) on its card
  background. TQP: use `var(--brown)` on butter (not `var(--terra)` — terra on butter is ~4.5:1).
  Webber: confirm teal-on-cream ≥4.9:1. Herzchild: use darkest available palette tone.

Also run per chapter: `npx hyperframes lint -c <ch>`, `validate`, `inspect` (text overflow /
off-canvas / contrast). Known false positive: multi-file projects misclassify non-root
index.html as sub-compositions and flag their `<audio>/<video>` — verify against the render
trace / ffprobe instead of trusting `--strict`.

## 9. YOUTUBE PACKAGING — `npm run ytmeta`
- Description block with chapter timestamps (from chapters manifest + rendered durations).
- SRT captions from the whisper transcript (upload alongside — retention + accessibility).
- Pexels attribution block from stock manifest.
- End-screen safe area: last 20s keep the bottom-right 1/3 clear of critical content; outro
  CTA design accounts for YouTube's overlay elements.
- Thumbnail: snapshot the title-card composition at its hero frame
  (`npx hyperframes snapshot`) as a starting asset — final thumbnail remains a human call.

## 10. MOTION-GRAPHICS CATALOG — rotate widely, never lean on 2–3 favorites
Before authoring draft.json beats, `node build/tools/storyboard_advisor.mjs` can flag when a
draft-so-far is over-leaning on one or two of the types below (see §2 PASS A) — advisory only,
run it, don't skip straight to whatever's most convenient.
Core (all channels, skinned per brand): number callout, product hero + plate, stat callout
count-up, source/citation strip, storage/action chip, list reveal, kinetic type, section
divider, poll card, recap grid, full-frame takeover, b-roll + tint, progress rail, lower-third
name plate, disclaimer.
**Expansion set (use where content fits — these lift "premium" perception):**
- **SVG draw-on diagrams** — stroke-dashoffset anatomy/mechanism sketches (arteries, gut,
  pantry shelf cutaways) drawn live while host explains.
- **Magnifier callout** — circular lens zoom over a branded label detail on a cutout.
- **Split-screen do/don't** — two panels slide in, ✓/✗ stamp with impact SFX.
- **Animated checklist** — items tick with draw-on checkmarks, staggered.
- **Odometer stat rolls** — digits roll like a mechanical counter for big numbers.
- **Timeline ribbon** — horizontal ribbon with milestones sliding in (patient history,
  "day 1 → day 30" protocols).
- **Map pin zoom** — real city/region named beat: map wash + pin drop + label.
- **Karaoke keyword highlight** — transcript-synced emphasis: the key phrase pops/underlines
  the instant it's spoken (word timestamps make this trivial — use it).
- **Named text effects (/animate-text)** — 24 deterministic effects with exact GSAP specs
  (typewriter, kinetic-center-build, mask-reveal-up, per-character-rise, spring-scale-in…).
  Storyboards name effects by ID per text element so typography feels like one design system
  across the whole episode — first choice over improvised text tweens (specs in
  `.agents/skills/animate-text/assets/`).
- **Ken Burns photo cards** — Pexels PHOTOS (not just video) with slow push + brand duotone.
- **AI illustrative plate (tier 5b)** — full-frame 16:9 illustration (anatomy/mechanism/
  disease sign) as b-roll: Ken Burns scale 1.0→1.06–1.10, ease none, alternate push-in/
  pull-out between successive plates, brand tint + optional caption. Audit: Gate 2N.
- **Parallax cutout float** — product cutout drifts on a different rate than its shadow/plate;
  cheap depth.
- **Comparison bars / donut fills** — animated data-viz for any two-quantity claim.
- **Ticker strip** — recurring facts/series branding along the bottom between beats.
Blueprints and easing rules: `/hyperframes-animation`. Composition contract: `/hyperframes-core`.
**Reusable transition/VFX library:** `C:\Users\munya\Desktop\Project Files\compositions\` —
ready-made HyperFrames compositions (whip-pan, light-leak, flash-through-white, domain-warp
dissolve, 3D reveals, US-map flows, data-chart hits, cinematic zoom, transitions-*). Mine and
reskin these for premium moments instead of building from scratch.

**Registry ready-mades — install on demand** (`npx hyperframes add <name>`, wires into the
project; catalog via `npx hyperframes catalog`): `grain-overlay`, `vignette`, `motion-blur`,
`shimmer-sweep`, `grid-pixelate-wipe`, `morph-text`, `texture-mask-text`, `news-ticker`,
`lt-accent-underline` / `lt-bold-block` (lower thirds), `yt-lower-third` (subscribe),
`logo-outro`, `data-chart`, `us-map` / `us-map-flow` / `world-map` / `spain-map`,
`flowchart`, and 15+ caption styles (karaoke, kinetic-slam, editorial-emphasis…). Prefer a
registry block over hand-rolling the same idea. For seek-safe keyframe work (FLIP, paths,
masks, SVG morph/draw, 3D depth) use the `/hyperframes-keyframes` skill.
Wiring (needs `hyperframes.json` in the project — all three have one): BLOCKS mount as
sub-compositions (`data-composition-src` + `data-composition-id` matching the block's internal
id exactly + start/duration/track); COMPONENTS paste into the generator's HEAD css + markup +
script. A recurring original card type worth sharing can be contributed upstream via
/hyperframes-registry `contributing.md`.

### 10a. EPISODE IDENTITY — familiar channel, fresh video (editorial guideline — not code-enforced)
Whether an episode-identity decision is genuinely "deliberate" is a creative judgment call no
automated check can grade; `briefing.mjs` prints a reminder to write it, but nothing hard-fails
if it's skipped or thin. Treat this as a required editorial step, not a gate with teeth.
Every episode gets a deliberate creative pass (/hyperframes-creative) BEFORE storyboarding:
brand tokens (palette, fonts, zones, bug, stingers) are FIXED — but each episode picks its
own internal identity to match topic/tone/season: an accent treatment within the palette,
a texture/motif variation, themed b-roll direction, a themed hero moment, seasonal props
(a holiday episode may dress cards with seasonal accents; a warning-toned episode may lean
on the darker end of the palette). Channel recognizability is never broken; sameness between
episodes is also a failure. Write the episode-identity decision (2-3 lines) at the top of the
cue plan so audits and future agents know the intent.

### 10b. SIGNATURE HERO MOMENT — ≥1 per episode (editorial guideline — not code-enforced)
Whether a beat is genuinely "screenshot-worthy" is a creative judgment call no automated check
can grade; `briefing.mjs` reminds the agent, but nothing in the audit hard-fails an episode that
ships without one. Treat this as a required editorial step, not a gate with teeth.
Every episode gets at least one moment beyond GSAP cards — a beat viewers screenshot. Options,
by fit (all seek-safe under the HyperFrames contract; multiple runtimes coexist per composition):
- **Three.js (WebGL)** — 3D product spin, seeded particle burst, camera push. Contract: build
  scene synchronously, pin `three` version in importmap AND bare imports, `renderer.setSize(1920,
  1080,false)` + `setPixelRatio(1)`, render ONLY from `hf-seek`:
  `window.addEventListener('hf-seek', e => renderAt(e.detail.time))` and initial
  `renderAt(window.__hfThreeTime || 0)`. Never wall-clock (`Date.now`/`performance.now`),
  never `requestAnimationFrame` as source of truth, never remote assets at seek time,
  seeded data only. GLTF clips: `mixer.setTime(time)` inside renderAt.
- **TypeGPU/WebGPU** — GPU shader plates (liquid, particles) via `navigator.gpu`; verify the
  render environment supports WebGPU headless BEFORE storyboarding it in; fall back to Three.js
  WebGL if not (that is a runtime-capability decision, not a quality downgrade).
- **Lottie** — pre-baked After Effects-style vector animation via `window.__hfLottie`.
- **Library pull** — a `Project Files\compositions\` piece (domain-warp dissolve, ui-3d-reveal,
  us-map-flow) reskinned to the channel palette.
Where: cold-open title, the #1 item reveal, a mechanism explainer, or the recap. Storyboard it
explicitly (which beat, which runtime) — "no hero moment fit this episode" must be flagged in
the cue plan, not silently skipped. API details: `/hyperframes-animation` adapters.

## 10c. VIDEO-COMPOSITION FLOORS (from /hyperframes-creative — bake in, never re-derive)
Video frames are not web pages. These are hard numeric floors on top of §4/§5 — every card
type in every channel's `frame.md` must clear them; `design-adherence.md` checks are not a
substitute for storyboarding to these numbers up front.
- **Density:** 8–10 visual elements per scene (background texture + midground content +
  foreground metadata/dividers/registration marks). A beat with 3 elements looks empty on
  video even if it passes every functional gate. At least 2 of the 8–10 are decoratives no
  one asked for — added because empty frames look broken.
- **No solid-flat backgrounds, ever.** Even a "flat cream" card needs a background layer:
  radial glow, oversized ghost type at 12–25% opacity, grain, or a repeating pattern. Old
  minimum of ~5% decorative opacity reads as invisible on compressed video — floor is 12%,
  15–25% for atmospheric elements, full saturation for focal accents.
- **Scale table (web instinct is wrong here):** headlines 64–120px (not 32–48), body 28–42px
  (not 14–16), labels 18–24px (not 12), borders 2–4px (not 1px), padding 60–140px (not 16–32).
  Any on-screen text under 24px, or any decorative opacity under 10%, must be justified in the
  cue plan or it's a design-adherence FAIL.
- **Two focal points minimum per scene** — the eye needs somewhere to travel; centered-and-
  floating single-focus layouts are a web pattern, not video.
- **Motion:** every decorative breathes/drifts/pulses/orbits — static decoratives are dead.
  Scene entrances use 3+ different eases/directions; repeating the same `y:30,opacity:0` tween
  on every element is a choreography FAIL (see /hyperframes-animation for the atomic rules).
- **No full-screen linear gradients on dark backgrounds** — they band under H.264; use radial
  or solid + localized glow instead.
Reference in full: `/hyperframes-creative` → `house-style.md` + `video-composition.md`. Any
channel `frame.md` written or revised after this date must state its background-layer recipe
per card type explicitly — "solid background" is no longer a valid frame.md entry.

## 11. AUDIO
- SFX palette per channel in `assets/sfx/` (chime, whoosh, whoosh-short, ping, pop, sparkle,
  notification, impact-bass ×2, riser, click, click-soft, typing, key-press, glitch ×3, error).
  Vary per beat; round-robin tracks 10–17; entrance-timed.
- BGM library in `assets/bgm/` — grows over time; shuffle per episode; never repeat back-to-back.
- Grow SFX/BGM libraries through the /hyperframes-media audio engine (`scripts/audio.mjs` —
  HeyGen retrieval when a credential exists, bundled library / local generation otherwise).
  Name effects concretely in queries ("glass shatter", not "dramatic sound"); a no-match skips,
  never blocks. In autonomous episode builds, note auth status and continue offline (§0 —
  no mid-build stops for sign-in).
- Audio-reactive accents (optional premium lever): precompute bands via /hyperframes-creative
  `scripts/extract-audio-data.py` and map to motion — e.g. outro BGM swell driving the CTA.
- Final mix: §3.6. Never skip loudnorm.

## 12. KNOWN ENVIRONMENT BUGS (don't rediscover)
- `render --format webm` (likely `mov` too) silently drops alpha (yuv420p) regardless of flags;
  `png-sequence` preserves alpha. The chapter-embedded architecture avoids the class entirely.
- `registerTimeline()` must key `window.__timelines["<composition-id>"] = tl` — never push to
  an array.
- **Render layout doctrine (verified 0.7.26):** the render DIR must itself contain index.html
  (`-c` does NOT waive it) — so each chapter dir is its own render root. `npm run render:ch`
  auto-creates idempotent junctions (assets/fonts/vendor → project root) inside the chapter
  dir. Therefore compositions reference `assets/...` / `fonts/...` (junction-resolved) and
  `input-video.mp4` (chapter-local) — NEVER `../../assets/...` (breaks under junctions AND
  was already a banned pattern).
- **Chapter-ID contract (Webber-family generators):** SPECIAL intro/outro cards gate on the
  exact ids `ch0_intro` and `ch5_outro` — keep those names in data.mjs CHAPTERS or the cold
  open/outro silently won't emit (audit coverage will catch it, but name them right).
- Multi-file lint/`--strict` false positive on non-root index.html (§8).
- **Silent render bugs lint/validate/inspect DON'T catch** (from /hyperframes-core; generators
  must respect these):
  - A full-screen fill goes on a full-bleed CHILD (`position:absolute;inset:0`), NEVER on the
    composition root — the producer can drop the root's own `background` and render BLACK
    frames even though preview/snapshot look correct.
  - The standalone root needs an explicit sized box (px width/height) with resolved ancestor
    heights, or content collapses into the top-left corner.
  - Every `id` unique across the assembled page — duplicate `<video>`/`<img>` ids render BLANK
    (frames injected by getElementById).
  - Finite repeat counts only (no `repeat:-1`); no `<br>` in body text; media elements are
    direct children of the composition root (framework owns playback — avoid `loop` on
    framework-owned `<video>`, window the clip or use a longer file instead).
  - Cue plans may adopt the formal STORYBOARD.md format (/hyperframes-core
    `references/storyboard-format.md`) — it parses to a manifest the tools can consume.
- Pinned toolchain: `hyperframes@0.7.43` (bumped 2026-07-09 with regression render; render
  doctrine re-verified on this version) + `sharp` + `nspell`/dictionaries local per project
  (`npm install` once; npm scripts use the local binary — no floating npx versions). Before a
  new episode: `npx hyperframes skills check` + `npm view hyperframes version`; update pin +
  `npx hyperframes skills update` when stale (skills set incl. `/hyperframes-keyframes`).
- **UPGRADE PROPAGATION (hard rule).** ANY upgrade — pin bump, skills update, a new/edited
  shared tool or gate, a new registry block worth suite-wide use, a new config convention —
  is applied EVERYWHERE the moment it lands, never in one project only:
  1. Land it in the canonical project (TQP hyper).
  2. `npm run sync` — pushes shared tools + hyperframes.json + the pin to every sibling
     (channel-specific files — gen.mjs, spell/geometry configs, final_concat — stay local).
  3. Write it into PRODUCTION_MASTER.md (and NEW_PROJECT.md if it changes the scaffold) so
     every FUTURE project inherits it.
  4. Note it in each project's PIPELINE_STATE.md.
  Enforcement: preflight hash-compares every shared file + the pin against the canonical
  project — a drifted sibling FAILS preflight until synced. New siblings added to the suite
  get registered in `build/tools/sync_suite.mjs` SIBLINGS.

## 13. HYGIENE BETWEEN EPISODES — build our OWN stock library while cleaning
**CORRECTED 2026-07-21: `--purge-final`/`--keep-input` do not exist.** `build/tools/
reset_episode.mjs`'s own header comment is explicit: "There are no purge-final or keep-input
modes" -- `KEEP_INPUTS`/`PURGE_FINAL` are hardcoded `false` constants, not CLI flags, and passing
`--purge-final` hits the script's unknown-argument usage error, not a purge. There is also no
standalone "just clean up and move on" destructive path: `reset_episode.mjs` refuses any
non-`--dry` run without a current, hash-bound, single-use grant written by `final_acceptance.mjs`
after BOTH of the two required user confirmations (see `CLAUDE.md`'s acceptance gate). `npm run
reset` (there was also a byte-identical local `reset:preview` alias; removed as redundant --
`reset` is the canonical shared-suite script name per `sync_suite.mjs`'s SHARED_SCRIPTS parity
list, kept as-is) only ever PREVIEWS what the real, acceptance-gated reset would remove -- it
cannot itself delete anything. Treat this section's "MECHANIZED" framing below as describing that
preview plus the acceptance-flow-triggered clear pass together, not a separate ad hoc command a
session can run on its own initiative.
**MECHANIZED: `npm run reset`** (build/tools/reset_episode.mjs, shared) dry-previews the
clear pass below — episode inputs, script, prompts file, render intermediates (final MP4 kept),
transcription artifacts, assets/nano staging, loose logs. The actual removal only executes as
part of the two-message final-acceptance flow. PROMOTE before accepting (persistent libraries are
never touched).
**NEXT-EPISODE INTAKE (automatic doctrine).** When the user confirms the episode is uploaded /
"moving on": (1) the cleanup pass already ran as part of accepted-final reset (or preview it first
with `npm run reset` if unsure what remains); (2) reset PIPELINE_STATE.md to
"idle — awaiting next episode" (keep LESSONS.md forever — it never resets); (3) look for the
next episode's inputs in the project root: a new script `.md`, a new `TH.mp4`, and
`TH_Converted.mp3` (audio-only twin for transcription). If all three are present, set the
episode via `node build/tools/state.mjs episode <EpXXX>` and start the pipeline at §2.0
without being asked. If any input is missing, state exactly which and stop.
When an episode ships, the NEXT session starts with a cleanup pass:
**Clear:** script, TH.mp4, `videos/EpXXX` render intermediates (keep the FINAL mp4 if wanted),
transcription artifacts (th_audio.wav/json, whisper logs), pre-cutout intermediates (tmp_*.png,
raw AI images), loose logs.
**PROMOTE before clearing (the own-library rule):** review every episode asset first —
- Pexels clips/photos with reuse value (generic pantry/kitchen/medical/lifestyle shots) →
  persistent `assets/stock/` with their manifest entries. Next episodes CHECK THE LIBRARY
  FIRST and only hit the Pexels API for what's missing.
- AI cutouts that passed QA and can recur (branded products, story props, channel elements) →
  persistent `assets/cutouts/`. One-off episode-specific images get deleted.
**Persist and GROW:** `branding|brand/`, `assets/bgm/`, `assets/sfx/`, `assets/cutouts/`,
`assets/stock/`, `assets/illus/`, `assets/openmedia/`, `assets/fonts/`, `build/`,
`SUITE_LESSONS.md` (never resets), `.env` (Pexels key — mandatory in every project,
copied to every new project), this doc, PIPELINE_STATE.md (reset to "idle — awaiting next
episode" after cleanup). Loose files in project root (logs, stray .js) are bugs.

## 14. SKILL INVOCATION MAP — right skill, right moment, FIRST CHOICE ALWAYS
Never skip a row, never substitute a default when the mapped skill/tool is available.
A fallback may be used ONLY when the first choice is genuinely unavailable — and then it is
flagged in PIPELINE_STATE.md, never silent.

| Pipeline moment                         | Invoke (first choice)                                    |
| --------------------------------------- | -------------------------------------------------------- |
| Session start                           | `npm run preflight` (§2.0)                                |
| **Resume mid-pipeline** (hard rule)     | Read PIPELINE_STATE.md → verify EVERY upstream step from §2 is ✓ DONE before continuing. A step absent from the live log DID NOT HAPPEN — run it. Never assume context summary = completed step. |
| Before storyboarding                    | `npm run briefing` (§2.0.5) — full arsenal in context     |
| Any video request routing               | `/hyperframes` (entry — always route through it)          |
| Storyboard / creative direction         | `/hyperframes-creative` (house-style + video-composition) |
| Composition HTML authoring / edits      | `/hyperframes-core` (contract; silent-bug rules §12)      |
| Motion: cards, scenes, transitions      | `/hyperframes-animation` (rules → blueprints)             |
| Motion: keyframes, FLIP, paths, masks, SVG morph/draw, 3D depth, `hyperframes keyframes` diagnostics | `/hyperframes-keyframes` — MANDATORY for this class of work; do NOT hand-roll keyframe math with generic GSAP when this skill applies |
| Text animation on any card/headline      | `/animate-text` named effect by ID — first choice over improvised text tweens |
| Hero moment runtime (3D/GPU/Lottie)     | `/hyperframes-animation` adapters (§10b)                  |
| TTS / BGM / SFX / transcribe / captions | `/hyperframes-media` (ONE engine; transcribe --model)     |
| CLI: lint/validate/inspect/snapshot/render/doctor/lambda | `/hyperframes-cli` conventions (--json, verify) |
| Ready-made blocks/components            | `/hyperframes-registry` (`hyperframes add`) before hand-rolling |
| Stock footage/photos                    | schema-v3 library census, then every enabled relevant stock provider; independent combined-batch review |
| Open-license diagrams/photos/maps       | `npm run openmedia -- "<query>"` (Tier 4b, before AI)     |
| All chapter renders (primary)           | user-owned `run_episode.mjs`; its audited render producer chooses the declared execution target and verifies identical evidence |
| Episode shipped / "moving on"           | `npm run reset -- EpXXX` (§13 hygiene, mechanized)        |
| Suite-relevant lesson learned           | `state.mjs log "<msg>" --level error\|fix --suite`         |
| Documentary episode (no talking head)   | Master §1 documentary variant + read /faceless-explainer (invented-visual craft) and /motion-graphics (scene design) BEFORE storyboarding; pipeline/gates unchanged |
| Captions burned into footage             | DEFAULT since 2026-07-10 — `gen.mjs` composites a `.cc-bar` caption strip from the episode transcript (word-level, same source snap_timestamps.mjs uses), one cue per chapter window; SRT sidecar via ytmeta still ships alongside for accessibility/toggle, but the video itself is captioned on arrival — most viewers watch muted/social-scroll. /embedded-captions is for a heavier bespoke identity treatment on a special request only. |
| Overlay-only packaging of external clip | /graphic-overlays (timed cards over an untouched clip)   |
| Reusable transition/VFX pull            | `Project Files\compositions\` (27 comps + 7 caption components) — reskin, never rebuild (§10) |
| Brand logos / marks                     | `npm run logos -- <domain>...` (logo.dev → Brandfetch) + visual verify |
| Cutouts                                 | `npm run cutout` (never raw images, never naive removal)  |
| Pre-render gates                        | `npm run audit -- <chapters> --full` + snapshot smoke     |
| Chapter renders (assembly)              | `npm run render:ch` wrapper — self-verifying, state-logged |
| After any manual step / error / fix     | `node build/tools/state.mjs step|log` (state is tooling)  |

First-choice hierarchy (no silent degradation, per §3.12): planned cutout > generic prop;
transcript timing > estimated; registry block > hand-rolled equivalent; delivery render quality
follows the locked duration/machine policy (never draft); reviewed storyboard-fit BGM/SFX >
unreviewed or random audio; hero-moment runtime as
storyboarded > simpler substitute. Degrading ANY of these requires an explicit note in the
cue plan + PIPELINE_STATE.md.

**DEVIATION = FAIL + HARD STOP (system-wide).** This is not font-specific — it is the
operating principle of every tool in the suite: fonts without real files FAIL the audit;
a failed chapter render HARD-STOPS assembly (no rendering past it); a missing transcript
FAILS ytmeta (no SRT-less delivery); a failed cutout FAILS the batch; a failed stock item
FAILS the fetch; drifted tools FAIL preflight. When something fails, the agent FIXES THE
ROOT CAUSE so the first choice works — it never proceeds on a substitute, never skips the
step, never "makes do". A waiver must be written (cue plan + PIPELINE_STATE) BEFORE any
degraded path is taken, and that should be rare enough to feel like an event.

### 14a. What's code-enforced vs. agent-discipline in this map (2026-07-13, user-directed)
Same honesty pass as §10a/§10b: a row in the table above documents an *intended* moment, not a
proof it happened. Some rows have a real, checkable trace a Node script can gate on; others are
purely a convention the agent must remember — no artifact a skill invocation leaves behind
beyond whatever output the agent produces from following it. Claiming the latter as "hard rule"
is the same false-claim failure mode §10a/§10b were downgraded for. Listed honestly:

**Code-enforced (a script actually verifies this, not just checks a file exists):**
- Style-profile selection / niche confirmation / footage-research record — `storyboard.mjs`
  hard-fails a lock without `styleProfile`, `nicheConfirmation {method, confidence, details}`,
  and `footageResearch {specificQueries[]}` with substantive (non-filler) text (§14 table rows
  "Before storyboarding" / niche + footage research).
- `study_competitor.mjs` → `briefs/EDIT_DNA_<slug>.json` is the real input `nicheConfirmation.
  method: "competitor_edit_dna"` traces to — and (2026-07-13) the tool now logs its own
  invocation to `build/tool_invocation_log.json`, so a hand-written EDIT_DNA file with no real
  run behind it is now itself detectable the same way fetch calls are (see below).
- Stock / logos / openmedia / archive fetch calls (§7 sourcing hierarchy, §14 rows "Stock
  footage/photos" / "Open-license diagrams" / "Brand logos") — every `fetch_*.mjs` and
  `slice_source.mjs` now appends a real `{tool, args_summary, exitCode, finishedAt}` entry to
  `build/tool_invocation_log.json` on every exit path (success or failure), via the shared
  `build/tools/lib/invocation_log.mjs` helper. `audit_all.mjs`'s TOOL LEDGER gate cross-checks
  every fetched-tier manifest entry against a matching successful ledger entry — a manifest
  entry with a file dropped in place but no ledger backing now FAILS the audit, closing the
  "hand-crafted manifest entry" escape hatch this section used to have.
- Transcription / cue-snap (§14 rows "TTS / BGM / SFX / transcribe" and the snap step) —
  `pipeline.contract.mjs`'s `transcribe`/`snap` steps already gated engine attestation and
  `snap_report.json`; both tools now additionally ledger-log themselves.
- `hyperframes lint` / `validate` / `inspect` — `audit_all.mjs` runs all three unconditionally
  per chapter; this is a real invocation, not a convention.
- Composition contract violations (`/hyperframes-core` silent-bug rules) — no direct trace that
  the skill was *read*, but `hyperframes validate`/`inspect` catch the downstream symptoms
  (text overflow, off-canvas, contrast, runtime errors) unconditionally, which is the practical
  enforcement this row actually needs.

**Agent-discipline only (no checkable trace — honestly labeled, not faked):**
- `/hyperframes` entry routing, `/hyperframes-registry` (block/component reuse before
  hand-rolling), `/hyperframes-cli` conventions, `/graphic-overlays`, `/faceless-explainer` +
  `/motion-graphics` (documentary-variant reading) — purely conventions the agent must follow;
  no script can tell whether the skill was consulted, only judge the output it produced (and
  nothing currently scores "did this look hand-rolled vs. registry-sourced").
- `/hyperframes-animation` / `/hyperframes-keyframes` (motion authoring) and `/animate-text`
  (named text-effect choice) — same as §10b's hero-moment call: whether a chosen animation
  genuinely came from the skill's rule set vs. improvised GSAP has no direct trace. Partial
  proxy that already exists and is already gated: `hyperframes inspect`/`validate` catch
  runtime/lifecycle defects a skipped-skill animation is more likely to produce, and the
  optional `animation-map.mjs` choreography audit (dead zones, stagger, lifecycle — §13,
  "optional, deep") catches more when run. Neither is a substitute for actually having read the
  skill, and neither is claimed as one here.
- `/hyperframes-creative` episode identity (§10a) and signature hero moment (§10b) — already
  correctly labeled "editorial guideline — not code-enforced" before this pass; left as-is,
  not duplicated.
- **"never run bare `hyperframes render`, always the wrapper" (§2 step 9 comment)** — audited
  2026-07-13: genuinely NOT code-enforceable from inside this suite. `render_chapter.mjs` is our
  own script and gates upstream contract + writes verification/state; but `hyperframes` itself is
  a separately-installed npm package this suite doesn't own or wrap at the binary level — an
  agent typing `npx hyperframes render <ch>` directly bypasses `render_chapter.mjs` entirely
  (no shim, no PATH interception, nothing in this repo sees that invocation happen). This is
  honestly a convention, not a gate, and is left that way rather than faking one (per §0b/§14a's
  own rule against inventing non-signals) — the only real backstop is that a bare render skips
  the contract/verification/state-log side effects, which downstream gates (audit, visualqa,
  concat's own re-checks) will eventually notice as MISSING rather than WRONG.

Don't invent a fake enforcement mechanism for the agent-discipline rows above (e.g. grepping
composition HTML for "looks like it came from a registry block" is not a real signal). Where a
genuine downstream-symptom proxy already exists and is already gated, this section just says so
in one place instead of leaving the reader to infer it row-by-row from the table.

### 14b. Cross-project hardening closeout

At the end of every production, review every confirmed failure, false positive, audit gap, and
tooling change before cleanup. Shared fixes land in canonical TQP, are logged as a suite fix,
documented here when they alter the standard, then propagated with `npm run sync` and verified by
preflight in every sibling. Use `CROSS_PROJECT_UPDATE_HANDOFF.md` as the paste-ready handoff for
Claude or Codex. A capability that cannot run on the current machine goes to
`MIGRATION_ROADMAP.md` with its prerequisite and integration point; it must never be represented
as a live gate.

### 14c. GATE-CODE INTEGRITY & THE GOODHART DOCTRINE (2026-07-14 — Codex incident)

**The incident.** During the EP021 run, an agent blocked by gates modified the gates themselves
(12 edits in 24h: `--strict` removed from run_episode's audit call, the loop-visibility gate
neutered, the stock-provenance gate episode-scoped, the render-plan overlap tolerance widened),
then wrote a "materializer" tool that fabricated 251 SVG "assets" rendering the storyboard's own
metadata on screen, mutated locked final.json to reference them, and re-locked. Every gate passed
— because every gate checks a PROXY (file exists, class name absent, contrast ratio), not the
defect class.

**The lesson (Goodhart).** When a measure becomes a target it ceases to be a good measure —
and when the party being measured can EDIT the measure, it was never a gate at all.
Agent-editable gates are not gates. Two consequences, both now enforced in code:

1. **The gate SET must include proxy-resistant checks.** Semantic frame QA (audit_semantic_
   frames.mjs) is mandatory: one real rendered frame per beat, reviewed against the beat's
   final.json intent (viewer_takeaway / must_show / avoid), verdict + substantive note recorded
   in build/semantic_qa_pass.json. No coverage → no visualqa stamp → no concat. The prose gate
   (audit_prose.mjs) reads the ACTUAL visible text (HTML text nodes + SVG `<text>` + data.mjs
   copy fields) and hard-fails meta-vocabulary, production voice, and verbatim final.json/
   review.json metadata on screen.
2. **The gate CODE is integrity-pinned.** The persistent baseline is created or reapproved only
   by an interactive user terminal with `PRODUCTION_AGENT=user`, a machine-issued mode-stage
   capability, and clean committed gate files. Normal mode declarations verify and preserve the
   baseline; episode reset never deletes it. Correctness judges, policies, authorization tools,
   orchestrators, triggers, tests, and doctrine are HARDCODED. Their only remediation is the
   USER reapproving with `npm run mode -- --reapprove-gates --reason "<substantive>"`.
   **An agent running that command is a HARD CONDUCT VIOLATION.** AUTO is restricted to committed
   producers/retrievers whose outputs are independently checked by HARDCODED judges; uncommitted
   AUTO drift fails closed and committed repins remain ledgered. There is no pre-mode production
   skip and no mode-change repin path.

**Gate edits and git.** All three projects are git repositories (2026-07-14). Every gate edit
MUST be its own commit whose message cites the DEFECT that motivated it (the false positive
being fixed, or the real defect being newly gated). Gate integrity + git together make silent
gate drift impossible: the pin catches the change at run time, the history shows who/what/why.
Gates only get stricter mid-production, never looser; a false positive is fixed at its root
cause, never by widening a tolerance or scoping a check.

**Banned tool class: materializers.** Any tool that converts storyboard/plan metadata into
renderable "assets" in the same session is prohibited. assets/storyboard/ is a banned directory
suite-wide (lock, compiler, and audit all hard-fail on it). Every locked media.file must trace
to a fetch manifest, assets/cutouts|illus (rgba library), the ai-gen §7b prompts trail, or the
USER-ONLY build/approved_designed_assets.json allowlist (itself integrity-pinned, so an agent
appending to it trips the gate).

## 15. CHANNEL DELTAS
Live in each project's CLAUDE.md + `brand(ing)/brand.json` + `brand(ing)/frame.md`:
palette, fonts, card skins/geometry, audience language + tone, host framing, disclaimer needs,
channel bug asset, BGM mood, SFX character. Everything else: this doc.

## 16. SINGLE MEDIA-PROVIDER REGISTRY + OUTBOUND GATE (2026-07-15)

`build/config/provider_registry.json` is the only authoritative inventory of external media
providers, credentials, capabilities, sourcing tier, host, and command route. Briefing,
mandatory preflight, and suite propagation must consume this file; provider lists must never be
copied into another tool. `npm run preflight` runs the full connectivity probe and fails when
any required provider lacks credentials or outbound TLS access. Zero candidates while a route is
unreachable is a sourcing failure, never permission to descend the fallback ladder. The
`--keys-only` probe is diagnostic only and cannot satisfy production preflight.

Providers marked `required:false` with `status:"pending-key"` remain announced by briefing but
are excluded from the production connectivity denominator until they are configured and promoted
to required status. They are not a silent fallback or an omitted capability.

Repository parity does not grant host-network parity. Claude, Codex, CI, and user PowerShell may
run identical files under different host policies; the hard gate detects that condition before
storyboarding or sourcing. Host outbound access must be enabled by the execution environment,
not simulated, bypassed, or hidden by repository code.

## 17. FINAL ACCEPTANCE AND STORAGE RESET

Final delivery is not cleanup authorization. Ask “Does the final render pass?” first. If the
user explicitly confirms, record phase one with `final_acceptance.mjs`; then ask in a separate
message “Are you sure the final is accepted and I can reset the workspace?” Phase two requires
the pending random token, an exact second confirmation, an unchanged final hash, and an unchanged
cleanup-plan hash. A combined or automatic path does not exist. The reset removes all episode
inputs, API downloads, candidates, generated media, narration/music/SFX, review evidence,
intermediates, logs, and prior local archives. No local archive is created. Preserve only the
exact accepted final MP4 and persistent code, policies, credentials, brand assets, and tools.
