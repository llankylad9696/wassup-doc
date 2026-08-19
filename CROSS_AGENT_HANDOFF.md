# CURRENT CROSS-AGENT HANDOFF

> **AUTHORITATIVE 2026-08-19 OVERRIDE:** EP002 is at the S15 terminal-quality boundary, not S08
> and not EP900. There is no active persistent owner or S15 child. The current immutable candidate
> batch is `9ac4ac530d34476f82445664436e3047f9d34f022dc18eb29ec8d2769a0d9b45`. The job is
> `failed-nonretryable` with typed `review-resourcing-exhausted`; no generic replay is authorized.
>
> The latest bounded assignment/action recovery preserved 151 provisional selections and left 43
> residuals: 9 assignment conflicts, 2 action-window rows, and 32 semantic floors (29 image proof
> rows, 3 video rows). Provider coverage, provider defer, transport, and ledger-miss residuals are
> zero. The existing terminal resolver found no eligible illustrative/designed image residuals.
> Do not hand-edit job, cursor, journal, lease, candidate, or review state. The protected baseline is
> current through `4b52f40`, pinned by `agent` with `authority=delegated-by-user`; this is not a
> user approval and normal production remains user-only after S30 revokes the delegation.

## LIVE POSITION

- **Current boundary:** S15 terminal-quality boundary for EP002, current batch `9ac4ac...`.
- **Current blocker:** 43 typed residuals remain and no existing terminal/card route is eligible;
  S16 must not apply provisional selections and S17 cannot open without a valid terminal attestation.
- **Last completed engineering action:** `4b52f40` isolated the one-shot action-window recovery;
  the live action-only run completed with no broad S12/S13/S14 replay and no active owner.
- **Next exact action:** remain parked. Any future work must be a separately proven residual-class
  repair (solver conflict-core analysis, local action-window treatment, or a protected product
  decision for source-backed proof beats). Do not launch generic S15, S12, S13, or S14.

The remainder of this document is historical engineering provenance. Its older Phase 3.4/EP900
checkpoints, gate-pending language, ACL instructions, and speculative next-actions do not override
the live position above; consult the machine job, stage journal, gate manifest, and `PIPELINE_STATE.md`
for current truth.

Single copy-paste block for resuming work in a *different* agent session — a fresh Claude Code
session, a Codex/Sol session, or a manual ChatGPT conversation when the Codex quota is exhausted.

**This file is a pointer, not a second doctrine.** Stable architecture, stage contracts and gate
rules live in the canonical documents referenced below and are not restated here. What this file
owns is the volatile cross-agent position: where we are, what is accepted, what is blocked, and
what happens next.

Maintenance rule: rewrite the **POSITION**, **CURRENT BLOCKER**, **CLAUDE ↔ CODEX HISTORY**,
**LAST COMPLETED ACTION** and **NEXT EXACT ACTION** sections whenever any of them changes. Leave
the rest alone unless the underlying canonical document changed.

---

## POSITION

**Current Phase 3.4 position (supersedes the older engineering checkpoint below):** accepted at `e2d9241`, with the approved 244-file protected baseline and persistent zero-touch supervisor runtime. No further Phase 3.4 architecture work is pending. The next milestone is the Phase 3.5 live fresh-job zero-touch canary; it has not run. EP900 remains a synthetic fixture (last valid S18, first required S19) and is not that canary.

```
repository path          C:\Users\munya\Desktop\TQP hyper\Wassup Doc
BASE ENGINEERING HEAD    16ba976
CURRENT REPOSITORY HEAD  verify with `git rev-parse --short HEAD`
worktree state           verify with `git status --short`
as of                    2026-08-09
```

**GATE REAPPROVAL IS PENDING, and slices B and C added to it.** Slice B:
`build/tools/author_storyboard_draft.mjs`, `build/tools/storyboard_cycle.mjs`,
`build/tools/lib/scene_bindings.mjs`. Slice C + the hold decision: `build/config/legacy_data_contract.json`, `production/FORMAT_DNA.json`,
`build/tools/lib/editorial_scenes.mjs`, `build/tools/lib/gate_integrity.mjs`, and two new
HARDCODED files `build/tools/lib/render_input.mjs`, `build/tools/test_render_input.mjs`.
Everything below still applies.

Slice A edited four HARDCODED files
(`build/config/legacy_data_contract.json`, `build/config/storyboard_intelligence.json`,
`build/tools/storyboard.mjs`, `build/tools/lib/gate_integrity.mjs`) and added two new HARDCODED
files (`build/tools/lib/editorial_scenes.mjs`, `build/tools/test_editorial_scenes.mjs`). Every
gated `npm run` command will hard-exit until the user reapproves. That is expected, not a fault.
Unwrapped test scripts (`npm run test:editorial`, and any `node build/tools/test_*.mjs`) still run,
because they are in `test_architecture_regressions.mjs`'s `allowedDirect` set and do not call
`verifyGateIntegrity`. **Do not batch the reapproval yet** — slices B–I touch more pinned files, and
the whole point of one batched reapproval is that it happens once, after A–I, against one commit.

**BASE ENGINEERING HEAD** is the last repository state *before* this cross-agent documentation
checkpoint was created — i.e. the newest commit carrying engineering work rather than handoff
bookkeeping. It is deliberately not the live HEAD: the commit that adds or updates this file
advances HEAD by definition, so a "current HEAD" recorded here would be wrong the moment it was
written. Never trust a HEAD value read out of this document as the live one. Read the live one from
Git, and treat any commits between the base and live HEAD as this file's own documentation history
unless a diff shows otherwise.

`2ca42ab` — `chore(EP900): run state from the post-reapproval library/census chain`
`f0dee85` — `fix(library): owned-library candidacy separates media kind from declared media role`

Between those two commits nothing in production logic changed. `2ca42ab` is pure pipeline
run-state (history manifest, media-library index, stage journal, invocation log, `STAGE_STATUS.md`,
plus the new `build/storyboard/media_census.json`) produced by re-running the library → review →
preflight → census chain after the media-role gate reapproval. Selected media was not reopened;
every selected asset's `fileSha256` is unchanged.

Independently corroborated: a read-only Codex session on 2026-08-09 reported the same folder,
the same short HEAD `2ca42ab`, and a clean worktree.

---

## PROJECT GOAL

Wassup Doc is the production engine behind the **Grocery Verdict** YouTube channel and is intended
to become a *channel-neutral* autonomous long-form video pipeline. The user supplies two files — a
narration MP3 and a finished, placeholder-free script — and the system performs transcription,
script-package completion, evidence-first media planning, owned-library and provider search,
independent visual review, storyboard revision and lock, HyperFrames composition authoring, audits,
render, semantic QA and delivery preparation, with durable resumable state at every stage
(`CONTINUE_HERE.md`, "Simple interface, strict internals").

The end state is explicitly **not** "an autonomous media pipeline". Per `AFTER_AUTONOMY_V1.md`, the
planning layer must become an *adaptive creative director* whose production strategy is **resolved
per episode, not fixed**, and the renderer must only execute decisions it did not invent.

Portability is a hard requirement, not an aspiration: episode → episode, audience → audience,
niche → niche, channel → channel, format → format, language → language, project → project, all
**without editing universal pipeline code**. A new channel needs a profile; a new niche an adapter;
a new episode only episode inputs.

---

## ARCHITECTURAL NORTH STAR

```
Universal Engine
  → Platform Profile
    → Channel Profile
      → Audience Profile
        → Niche Profile
          → Format Archetype
            → Episode
              → Beat/section decisions
```

**Provenance note, so a reviewer does not over-trust this rendering.** The repository's canonical
statement of this stack is in `AFTER_AUTONOMY_V1.md` ("Adaptive Creative Director"), where it reads
`platform -> channel -> audience -> niche -> format -> language/locale -> episode -> beat`. The
layer names *Universal Engine* and *Format Archetype* are the user's vocabulary from the current
session and do **not** appear anywhere in the repository. Treat the `AFTER_AUTONOMY_V1.md` chain as
authoritative and this one as the same idea in the user's words, with `language/locale` sitting
between format and episode.

Canonical sources — read these rather than trusting a summary:

| Document | What it owns |
|---|---|
| `AFTER_AUTONOMY_V1.md` | The north star, the deferred-scope gate, the portability requirement, and what current work must not foreclose |
| `AGENTS.md` | Cross-agent rules binding on both Claude and Codex |
| `PRODUCTION_MASTER.md` | The production doctrine (schema-v3 section at the top is current) |
| `PRODUCTION_EXECUTION_BLUEPRINT.md` + `production/EXECUTION_MAP.json` | The stage graph and exact cross-agent execution contract |
| `CONTINUE_HERE.md` | The resume front door and mandatory startup sequence |
| `PIPELINE_STATE.md` | Committed milestone state and the machine-appended live log |
| `build/STAGE_STATUS.md` | The immediate operational checkpoint written by tools |
| `LESSONS.md`, `SUITE_LESSONS.md` | Engineering lessons; why several floors and defaults are the way they are |
| `CAPABILITIES_FOR_CLAUDE.md` | Authoritative map of retrieval/narration/image/map/sound/motion/review capabilities |
| `build/audit/DOCTRINE_CONFLICTS.md` §B | The enumerated intentional user boundaries (never restate the count in prose — every prose copy has drifted) |
| `build/audit/AUTONOMY_REMEDIATION_BASELINE.md` | Phase 0 before-numbers |

---

## LONG-TERM IR DIRECTION

```
ClaimGraph
  → BeatGraph
    → MediaIntentGraph
      → CandidateGraph
        → SelectionGraph
          → EditGraph
            → renderer RenderPlan
```

**Provenance note.** Of these seven, only three have any repository presence today:
`build/tools/lib/selection_graph.mjs` exists and is live; `EditGraph` is named in
`AFTER_AUTONOMY_V1.md`'s explicitly-deferred capability list; `MediaIntentGraph` is named as future
work in the 2026-08-08 owned-library decision and was explicitly ruled **out of scope for Phase 2**.
`ClaimGraph`, `BeatGraph`, `CandidateGraph` and `RenderPlan` appear nowhere in the repository — they
are the user's session vocabulary for the intended direction. Nothing in the current phase may be
justified by them.

The Phase 3.0 render-input artifact described below is deliberately a **narrow compatibility
render-input model, not the canonical IR**. Do not start the full IR during Phase 3.0.

---

## CURRENT PHASE

**Phase 3.0 — eliminate the `build/data.mjs` manual autonomy bridge.**

Objective, as corrected by the 2026-08-09 Sol review and accepted by the user. **Creative authoring
happens before the deterministic bridge, never inside it:**

```
authored script / evidence
  → storyboard creative direction
    → LOCKED STORYBOARD
        beats[]           beat-level cardHeadline / cardClaim   (already exists)
        editorialScenes[] global/editorial card copy + placement (to be added)
      → deterministic render-input producer
        → typed renderer-neutral render_input  (hash-bound)
          → deterministic compatibility serializer
            → generated build/data.mjs
              → legacy consumers (geometry, audits, slice, concat, gen)
```

The producer and the serializer **must not write missing editorial prose and must not invent scene
placement**. Missing required storyboard-owned editorial data fails closed. `build/data.mjs` stays
compatibility-only; new code should read `render_input` directly where practical.

### PROVEN CANONICAL ORDER (traced 2026-08-09, not aspirational)

```
accepted media state -> media:census
  -> storyboard revision cycle -> storyboard lock
    -> storyboard:compile            (PRODUCER — no data.mjs)
      -> media:geometry              (reads storyboard_compiled.json, NOT data.mjs)
        -> render_input              (consumes measured geometry incl. luminance)
          -> data.mjs serializer     (write-once, immutable thereafter)
            -> compile_storyboard --verify   (LEGACY PARITY — consumes data.mjs)
              -> gen / audits
```

Two dependency cycles were suspected and both are resolved. Neither needs a two-pass writer.

**Cycle 1 — `data.mjs` -> `media:geometry` -> `needsPlate` -> `data.mjs`. CONFIRMED, removable.**
`measure_media_geometry.mjs` imports `data.mjs` at `:62` to reach exactly one value,
`LOCKED_MEDIA_PATHS` at `:87`, which it then unions with a filesystem sweep of `MEDIA_ROOTS`
(`:69`, `:84-89`). It is a convenience completeness source, not a real dependency, and carries no
creative data whatsoever. Replacement: `build/storyboard_compiled.json#mediaRows[].file`, which
`compile_storyboard.mjs:44-46` already asserts is element-by-element identical.

Geometry nonetheless stays **after** the storyboard lock, because `measure_media_geometry.mjs:38-57`
reads `final.json` for each asset's *declared* media kind. Its own header states why: "a scanned
newspaper and a food photograph are both `.jpg` and only the plan knows which is which." Extension
fallback misclassifies documents and maps, which is the silent centre-crop the stage exists to
prevent. So the dependency that moved is the `data.mjs` one, not the storyboard one.

**Cycle 2 — does `storyboard:compile` itself need `data.mjs`? NO.** `compile_storyboard.mjs` imports
only node builtins and `gate_integrity.mjs`. The producer path writes `storyboard_compiled.json`
from `final.json` + `storyboard_lock.json` and **exits at `:37`** before any `data.mjs` reference
exists. The `data.mjs` import at `:41` sits inside the `--verify` branch only. The file is therefore
**already split** along exactly the right line — authoritative producer pre-render, legacy parity
verifier post-`data.mjs` — and needs no restructuring. `guard_snap.mjs` runs `--verify` before `gen`,
by which point `data.mjs` exists. `guard_snap.mjs:33-35` independently states the intended flow:
"data.mjs is authored FROM the locked storyboard ... then author build/data.mjs from the compiled".

This was verified from the producer path, not from the presence of a stale
`storyboard_compiled.json`.

`build/data.mjs` must stop being creative source-of-truth and become a generated compatibility
artifact. The same producer must serve the EP900 fixture and real production episodes with no
source-code changes.

**Phase numbering is session vocabulary, not a repository document.** There is no canonical
phase-plan file; `MIGRATION_ROADMAP.md` covers deferred *hardware*-gated upgrades and is a different
axis entirely. If a future session needs the phase history, it is in the conversation, not the repo.

Status: **BLOCKED** at the field-ownership trace, before any code was written. See CURRENT BLOCKER.

---

## ACCEPTED / CLOSED WORK

Phase 2 (media truth, selection, evidence, offline regression) is accepted. Do not reopen any of
this without a genuine recurrence.

```
canonical media selection          ACCEPTED
history:review                     PASS   (26 selections, 0 misses, five named reviewer models)
history:apply                      PASS   (26/26 assets present)
semantic review golden             FROZEN
final-selection golden             FROZEN (finalSelectionInputHash
                                   37e3715355b88f578b462a7f8a740283c5279ebd66b50ee1dc97c48688c30089)
golden invalidation proofs         13/13 PASS
routine EP900 remote
  semantic-review calls            0      (measured by diffing llm_spend.json media-review
                                          entries: 6276 before, 6276 after; 26 reuses, $0.0000)
reviewer attribution               complete
owned-library role filtering       PASS   (0 of 14 decorative backdrops admitted to a video
                                          evidence beat)
media:library-review               PASS   (26 verified misses, 0 selected assets)
media:census                       READY  26/26 allocations
```

Historic rights failures remain in the `historical case not reproduced` state; do not reopen them
without recurrence.

Subsystems repaired and accepted during Phase 2, worth knowing so they are not re-derived: library
geometry propagation; the starved-beat vs corpus-miss misdiagnosis; three latent bugs in the
frontier materialization path; the reviewer-authorship attestation hole in the review ledger;
episode provenance across three artifact types (`episodeFrom()`, fail-closed, never `episode: ""`);
separation of the two golden identities; and the media-kind vs media-role candidacy contract
(`build/tools/lib/media_role.mjs`, `build/config/media_library_roots.json` schema 2).

---

## CURRENT BLOCKER

No active Phase 3.4 architecture blocker. The Phase 3.5 fresh-job zero-touch canary is the next operational milestone; do not advance EP900. The checkpoint material below is historical provenance, not active work.

### TERRA D+E CHECKPOINT — 2026-08-09 (authoritative; supersedes the stale needsPlate blocker below)

Slices D and E are implemented and focused tests pass. `ITEMS[].needsPlate` is now
`CREATIVE_AUTHORED`, required on every locked `editorialScenes[]` item, and copied unchanged through
`render_input` and the generated compatibility module. `production/FORMAT_DNA.json#graphics.productHero.backingPlate`
owns channel treatment policy; geometry is material provenance only and does not derive the boolean.
`measure_media_geometry.mjs` now reads `storyboard_compiled.json#mediaRows[].file` instead of
`build/data.mjs`, preserving declared media-kind handling and completeness checks.

The new producer/serializer files are registered HARDCODED but cannot be exercised through their
gated CLIs until the user reapproves the changed baseline. No reapproval was run. Pure tests passed:
`test:item-structure` 11/11, `test:editorial` 33/33, `test:render-input` 29/29,
`test:render-bridge` PASS, and architecture regression PASS. The bridge test is non-EP900-shaped and
proves byte-identical serialization, material mutation invalidation, explicit needsPlate/hold
propagation, opaque-id item structure, compiled media order, six-export projection, and missing
authored needsPlate fail-closed behavior.

Commit attempt is blocked by this environment's read-only `.git` permission (`.git/index.lock` cannot
be created). Changes remain unstaged in the working tree; an integrator with git write authority must
commit D and E before reapproval. Do not start F. Historical renderer `[1,4,5,7]` needsPlate fallback
and hold fallback/clamp remain untouched pending explicit end-to-end propagation proof.

**NEEDSPLATE POLICY OWNER BLOCKER — opened 2026-08-09. `ITEMS[].needsPlate` is `renderRequired`,
but no policy anywhere owns the rule that decides it, and the contract's stated derivation is wrong.**

Traced on the user's instruction not to invent a threshold. What exists:

```
gen.mjs:599   /* cream backing plate for originals that still have white bg */
gen.mjs:600   .phero .img.needs-plate{background-color:var(--cream);border-radius:18px;
                padding:16px;box-shadow:...;background-origin:content-box;}
gen.mjs:1750  <div class="img${(it.needsPlate||[1,4,5,7].includes(it.n))?' needs-plate':''}" ...>
gen.mjs:1830  the same expression again
```

Three findings, in order of importance:

1. **The contract's `meaning` and `source` for this row are both wrong.** It reads "the hero still
   needs a **contrast plate behind the text**", derived from "measured mean luminance". There is no
   text over the hero image. `.phero .img` is a `background-size:contain` product shot with a
   drop-shadow, and the plate is a cream panel behind the IMAGE. The renderer's own comment states
   the actual intent: *originals that still have a white background*.
2. **"Has a white background" is not mean luminance.** A mean cannot separate a white-background
   product cutout from a bright outdoor photograph, which is the discrimination the rule needs. The
   honest signal is border/edge sampling or an alpha check — a different measurement, not a
   threshold on the one already being taken. So the derivation contract cannot be frozen until the
   rule is chosen.
3. **No rule exists to move.** `luminance` appears in no file under `build/config/`.
   `production/BACKDROP_LIBRARY.json` and `build/config/media_framing_policy.json` do own a
   *different* plate — the opaque `paper-plate` backdrop for text-bearing insets (documents, maps) —
   which is a backdrop-selection rule for inset framing, not this per-item hero decision, and must
   not be borrowed for it. The only executable "rule" for this field is
   `[1,4,5,7].includes(it.n)`: four hand-picked EP001 item numbers, i.e. a per-item human judgment.

**Decision needed: who owns "when does a hero still get a backing plate", and on what evidence.**
Claude has not chosen a threshold and has not touched `measure_media_geometry.mjs`. The measurement
half (currently `meanLuminance` only for `framing === "inset-card"`, `measure_media_geometry.mjs:193`)
is a deterministic correction that can follow once the rule names which fact it needs. Until then
slice D cannot emit a `renderRequired` `needsPlate`, and the `[1,4,5,7]` renderer fallback must stay.

---

**FIELD OWNERSHIP BLOCKER #2 — `ITEMS[].n`. RESOLVED 2026-08-09 by user decision, option (b).
Implemented; the record below is kept because the evidence in it is still load-bearing.**

Resolution: item ordering is **first-class script structure**, not beat-id syntax and not storyboard
creative authoring. Beat ids are opaque identifiers. `scripts/<EP>/beats.json` item beats now declare
`itemGroup` (which ranked list) and `displayRank` (the number shown on screen, within that list), and
`build/tools/lib/item_structure.mjs` reads them and derives legacy `ITEMS[].n` as a compatibility
encoding. Option (a) was rejected as preserving id-as-database; option (c) as letting the storyboard
re-decide structure the script already fixed.

**Two fields, not one, and the consumer trace is what decided that.** Legacy `n` carries three live
concepts: the number PRINTED on screen (`gen.mjs:1597` `.tko-pno`, `:1683` `.big`), ranked-LIST
membership (`n>=100` at `gen.mjs:793-803` and `scene_bindings.mjs:65`), and a stable JOIN KEY that is
also a DOM id and the per-item track `30+it.n` (`gen.mjs:1154`). Sequence position is deliberately NOT
stored — script beat order already gives it and nothing reads a second field.

**The historical `n` was not one rule, which is why the encoding deliberately differs from EP001.**
History numbered the countdown by display rank (`item10_` → 10) and the bonus list by sequence
position (`safe01_` → 101) — yet that item's own cue is *"Best option number 3."*
(`git show 5c940f4:build/data.mjs:31`). Two rules, each mirroring an id spelling. One coherent rule
gives that list 103/102/101 in script order; the countdown half is byte-identical to history, which is
what proves it is the same rule and not a re-typing. `test_item_structure.mjs` holds EP001's numbering
as a read-only oracle and asserts the divergence rather than accepting it quietly. EP001 was not
reopened and no per-episode production override was introduced.

**Consequence to schedule, not a regression:** `verify_transcript_sync.mjs:88-100` and
`audit_semantic_frames.mjs:164` still rebuild `n` from `item(\d+)_` / `safe(\d+)_` and will disagree
with the new encoding on a multi-list episode. They are the same legacy parsers slice G/H retires.
Also exposed: `gen.mjs:1597`/`:1683` print `${it.n}`, so EP001's bonus cards printed "101/102/103"
while the narrator said "Best option number 3" — once `displayRank` reaches the renderer, that is what
those two elements must print.

**Original report, retained as evidence.**

The contract declares `ITEMS.n` as `DETERMINISTIC_DERIVATION` with source *"script beat id rank
(`item<NN>_` / `safe<NN>_`), per lib/scene_bindings.mjs itemForBeat()"*, and the slice-D source map
repeats it. That rule resolves **no items on the fixture episode and 10 of 13 on the only real
episode**. Verified against the repository, not inferred:

```
lib/scene_bindings.mjs:49-56   itemNumberForBeat matches ^item(\d{2})_ and ^safe(\d{2})_ only

scripts/EP900/beats.json       item_3, item_2, item_1            -> 0 matches
                               role:"item" IS present, but NO beat carries a rank field;
                               the rank exists only as the id suffix "_3"
build/storyboard/media_census.json
                               storyboard beat ids are <scriptBeatId>_shotNNN
                               (item_3_shot001 ...) -> 0 matches there either

scripts/EP001/beats.json       item10_.. item01_                 -> 10 matches
                               ownership_structure               -> 0  (historically n=5)
                               best03_/best02_/best01_ezekiel..  -> 0  (historically 101/102/103,
                                                                   and REVERSE-ordered: best03 -> 101)
```

`git show 5c940f4:build/data.mjs` lines 21-33 is the evidence for the historical numbers, including
`img: 'history/item05_shot003_stock.jpg'` for the `ownership_structure` beat and
`history/safe01_shot002_stock.png` for `best03_ezekiel`. Those storyboard beat ids cannot be produced
from today's `scripts/EP001/beats.json` at all, so the historical mapping was hand-assigned; it is not
recoverable by any regex over the current script package.

**Why this stops slice D rather than being routed around.** Item enumeration is the spine of the
producer: `items[]`, `chapters[].start/.end` (first member item's announce), `recap[]`, the
`expectedItemNumbers` coverage check, and stat traceability all hang off it. A producer that
enumerated items by a rule that silently returns `[]` would fail closed on EP900 with a message
blaming the author for missing editorial scenes, which is the opposite of naming the real defect.

**It is also already live, one slice upstream.** `author_storyboard_draft.mjs:378` builds the
scaffold's `itemNumbers` from the same function, so on EP900 the authoring scaffold publishes
`itemNumbers: []` and `validateEditorialScenes()`'s coverage check would then reject every authored
item scene as "not corresponding to any item in this episode". Slice B is not wrong — it correctly
delegated to the one declared convention — but the convention underneath it does not hold.

**Decision required, because every honest fix is an ownership change to a HARDCODED contract row:**

```
(a) declare the convention as CHANNEL/FORMAT DATA
    a beatIdRank pattern (+ bonus-rank mapping) resolved from production/ the way
    ITEMS.hold's constraintRef already resolves its envelope. Keeps n DETERMINISTIC_DERIVATION,
    keeps universal code free of any channel's id grammar, and is the portability-consistent
    answer. Cost: EP001's ownership_structure -> 5 still needs a per-episode override, because
    no pattern derives 5 from that id.

(b) require the SCRIPT PACKAGE to carry it
    beats[].role already exists on EP900; add an explicit rank alongside it and make
    SCRIPT_RESEARCH_CONTRACT.md own it. n stays derived, from a declared field instead of a
    parsed id. Cost: widens the script contract, and EP001 must be back-filled.

(c) make it CREATIVE_AUTHORED
    the countdown rank is an editorial ordering decision and editorialScenes[] item scenes
    already carry itemNumber. Cost: it is genuinely derivable where the convention holds, and
    "can a value be calculated" is not "should the system calculate it" cuts BOTH ways here —
    this row is not a pacing/dwell decision.
```

Claude's recommendation is **(a)**, with a per-episode override file for the residual cases, because
it is the only option that changes no universal code when a channel changes its id grammar. It is not
implemented, because changing `exports.ITEMS.fields.n`'s declared `source` is exactly the HARDCODED
contract edit this file forbids an agent from self-deciding.

**Secondary gap found in the same trace, smaller and NOT blocking a decision.**
`ITEMS[].needsPlate` is `renderRequired: true` and derived from *"measured mean luminance of the
item's hero still"*, but `measure_media_geometry.mjs:193` measures `meanLuminance` **only when
`framing === "inset-card"`** — its own comment says measuring every asset would spend an ffmpeg call
"for a value nothing reads". A hero still framed full-frame therefore has no luminance, so the
producer would fail closed on every item. There is also **no declared luminance threshold anywhere**:
`luminance` appears in no file under `build/config/`. Both halves are fixable inside slice D/G
without a new ownership decision — measure luminance for every asset (the justification for skipping
it no longer holds once render_input reads it) and declare the threshold as channel format data next
to `graphics.itemTakeover.durationSec` — and that is the intended plan once the `n` decision lands.

---

**A field-ownership blocker in Phase 3.0. Reported, not worked around. No code written.**

`media:geometry EP900` fails because `build/data.mjs` does not exist. Five real importers:
`measure_media_geometry.mjs` (`LOCKED_MEDIA_PATHS`), `compile_storyboard.mjs --verify`
(`DURATION`, `LOCKED_MEDIA_PATHS`), `gen.mjs` (`ITEMS`, `RECAP`, `SPECIAL`, `CHAPTERS`, `DURATION`),
`slice_episode.mjs` and `prepare_concat.mjs` (`CHAPTERS`). Source-text consumers: `audit_all`,
`audit_crossref`, `audit_layout`, `audit_prose`, `snap_timestamps`, `guard_snap`.

`storyboard.mjs:786` makes the transcript-sync check conditional on `data.mjs` existing, so
**storyboard lock does not require it**. The producer's canonical slot is therefore after storyboard
lock and before `media:geometry`.

Derivable today — the bridge can own these:

| field | authoritative source |
|---|---|
| `DURATION` | `storyboard/final.json.durationSec`; `compile_storyboard.mjs:42` already enforces exact equality |
| `LOCKED_MEDIA_PATHS` | `storyboard_compiled.json` `mediaRows` order; enforced element-by-element at `:44-46` |
| `ITEMS[].n`, `.cue` | `scripts/<EP>/beats.json` beat id + narration head |
| `ITEMS[].announce`, `.end` | `lib/transcript_cue.mjs` cue resolution against `videos/<EP>/build/transcript/audio.json` — genuinely word-start bound, so the ±0.05s provenance check in `audit_all.mjs:203` is satisfiable honestly |
| `ITEMS[].img`, `RECAP[].img` | accepted selections / `history_manifest.json` |

**Already authored upstream — do NOT re-derive, do NOT re-own** (this list was materially wrong
before the 2026-08-09 Sol review; see CODEX REVIEW below):

- **Per-beat designed-scene copy** is already authored in the storyboard path and consumed by the
  renderer: `beat.media.cardHeadline` / `beat.media.cardClaim`, propagated at
  `build/tools/llm_draft_storyboard.mjs:60-61` and rendered at `build/gen.mjs:1355-1365`. The
  historical locked `final.json` carried 31 such designed scenes. **Any claim that "on-screen copy
  has no upstream owner" is false and must not be repeated.**
- **Item cue and start alignment**: `build/tools/lib/entity_manifest.mjs:203` already aligns item
  opening sentences to transcript words and emits `cue` / `startSec`.
- **Structured stats**: `beats[].claims`, defined in `SCRIPT_RESEARCH_CONTRACT.md:49`.

**Not derivable — the genuinely missing owner is the GLOBAL / EDITORIAL-CARD package, not on-screen
copy in general:**

- **`SPECIAL`, 10 mandatory slots** (`gen.mjs` dereferences these unguarded and crashes without
  them): `title`, `hookStat`, `promises`, `commentQ`, `midLikeCTA`, `summary`, `disclaimer`,
  `prescription`, `poll2`, `outro`; plus 8 guarded-optional (`introTeaser`, `subscribeAsk`,
  `ch0Stat`, `ch0Src`, `primaryBroll`, `illustrations`, `sectionCards`, `midrollTip`). Each carries
  on-screen copy (`line`, `q`, `foot`, `kicker`, `title`, `chips[]`, `rows[]`, `wordmark`) **and**
  its own start/end. None of it is spoken narration; none of it is in the transcript.
- **`ITEMS[]` copy**: `name`, `sub`, `org`, `orgDetail`, `store`, `hold`.
- **`CHAPTERS[]`**: ids and, critically, grouping. EP001 grouped ten items 10/9 | 8/7/6 | 5/4/3 |
  2 | 1 — pacing judgment. `production/FORMAT_DNA.json` declares only fractional ranges, never
  membership.
- **`RECAP[]`**: `name` and per-row `t` stagger.

Roughly 60 authored values for a ten-item episode.

Evidence that this is real and not a search failure: `introTeaser`, `subscribeAsk`, `ch0Stat`,
`midLikeCTA` and `midrollTip` appear in exactly three files repository-wide — `build/gen.mjs`,
`build/tools/audit_prose.mjs`, `build/tools/audit_layout.mjs`. No config, no `FORMAT_DNA.json`, no
script-package schema declares them. The historical EP001 module states it in its own header:
authored "from `scripts/EP001/script.md` and `build/storyboard/final.json`", supplying "channel
layout, **copy**, chapter timing, and cue anchors" (`git show 5c940f4:build/data.mjs`).

**ACCEPTED OWNER — locked storyboard / editorial layer.** Decided by the user 2026-08-09 after the
Sol review, superseding Claude's earlier proposal.

Claude originally proposed a `scripts/<EP>/screen_copy.json` artifact. **That is rejected and must
not be created.** `PRODUCTION_MASTER.md:699` already assigns "every card, type, zone, timing" to
storyboard creative direction; `scripts/CLAUDE.md` and `SCRIPT_RESEARCH_CONTRACT.md` give the script
package narration, evidence and drawable claims — not a complete overlay package. Putting global
card copy in the script package would have silently widened the script contract.

The missing global/editorial-card copy and placement therefore belong in the **locked storyboard
layer**, conceptually as `editorialScenes[]` alongside `beats[]`. `editorialScenes[]` is a
*conceptual requirement*, not permission to invent a parallel duplicate storyboard format: if the
existing locked structure can carry these scenes cleanly, extend and reuse it, and follow existing
schema naming conventions.

Exact field list must be confirmed from current consumers (`gen.mjs`, `audit_prose.mjs`,
`audit_layout.mjs`), never inferred from any prose list including this one.

**Genericity hazard found during the trace, relevant to whatever resolution is chosen:**
`scripts/EP001/beats.json` beats have **no `role` field**; only the fixture-generated
`scripts/EP900/beats.json` does. A producer keyed on `role` would pass on EP900 and fail on the one
real episode in the repository.

---

## OPEN AUTONOMY BLOCKERS

1. **`build/data.mjs` — OPEN.** The manual/agent-authored composition bridge. Phase 3.0's entire
   subject. Detail above.
2. **Global/editorial-card copy has no upstream owner — STRUCTURALLY CLOSED (`b7236ba`+`89c37d6`),
   not yet exercised.** The locked storyboard carries the data, refuses an incomplete or dishonestly
   filled package, and an authoring path exists end to end (scaffold → payload → lock-strict
   validation → hash-bound through the revision cycle). What has NOT happened is a real episode
   actually authoring one: no `editorialScenes[]` exists for any episode today, and the bounded S21
   canary is deliberately deferred until A–I are green. Until then, expect any storyboard lock to
   fail with `editorialScenes[] is missing or empty` — that is the gate working, not a regression.
3. **`snap_timestamps.mjs` is a second writer to `data.mjs` — OPEN.** Found by Sol, verified by
   Claude: it regex-rewrites `announce`/`end` inside the module's source (`:138`) and writes the file
   back to disk (`:275`), covering `ITEMS`, `CHAPTERS`, `SPECIAL` and `RECAP`. A generated artifact
   that a later stage mutates in place is not a compatibility artifact. Timing must be resolved
   *before* render-input serialization, and snap demoted to a verifier — without deleting its
   validation behaviour.
4. **Canonical orchestration does not schedule the bridge or geometry — OPEN.** Found by Sol,
   verified by Claude: `production/EXECUTION_MAP.json` goes S22 `storyboard-lock-compile` straight to
   S23 `composition-generation`. Searching the whole map, `media:geometry` and `data.mjs` appear
   **zero times**, yet `measure_media_geometry.mjs:62` imports `data.mjs`. Phase 3.0 is not complete
   while normal execution depends on undocumented commands.
5. **`scene_bindings.mjs` treats legacy `ITEMS` as an ownership-edge source — OPEN (narrow).** Found
   by Sol. Claude's inspection: it receives `items` as a parameter rather than importing `data.mjs`,
   and consumes only `name`, `org`, `orgDetail`, `announce` to build brand→parent edges and an
   announce window (`:78-95`). It makes no new creative inference, so it is a lossless deterministic
   projection consumer and can migrate to render input directly. It currently has **no live caller**
   in `build/` outside `test_scene_router.mjs`.

Absence of proof is not proof of absence — the trace above covered `data.mjs`'s consumers only.

---

## IMPORTANT INVARIANTS

Binding on every agent. Violating one silently is worse than failing loudly.

- **No fabricated evidence.** Never synthesise `verifiedContent`, `failedDimensions[]`, or an
  independent critic verdict for media no critic reviewed. `DETERMINISTICALLY_INELIGIBLE` is not
  `SEMANTICALLY_REVIEWED_FAIL`, and deterministic exclusions must stay structurally separate from
  critic rejections (`deterministicExclusions[]` vs `rejected[]`).
- **Rights and provenance.** Every selected asset carries rights evidence and attributable
  provenance, in both the strict and tolerant review tiers.
- **Bounded retries and cost.** The adaptive review frontier is bounded — `MAX_EXPANSION_ROUNDS=3`,
  `MAX_REVIEWED_PER_BEAT=6`, `MAX_NEW_JUDGMENTS=12`, `INITIAL_REVIEW_BUDGET_PER_BEAT=3`. Never
  blind-retry a render crash; classify, propose a permanent fix, get approval, then retry.
- **Resumability.** Durable state at every stage. Claude and Codex resume each other from
  `PIPELINE_STATE.md`, manifests, review records and run summaries — **never from private chat
  context**.
- **Deterministic state integrity.** Same material inputs → same semantic identity. Policy versions
  are behaviour fingerprints (sha256 of the rules in force), never hand-maintained constants. Atomic
  write, temp → validate → promote. No timestamps or run ids inside material identity.
- **Semantic alignment.** The independent critic is the only authority on whether media satisfies a
  beat's `mustShow` / `mustAvoid` / intent. Live floors are in `build/tools/lib/review.mjs`
  `scoreCandidate()` and nowhere else: strict `semantic >= 8` / `weighted >= 75`; tolerant
  `semantic >= 5` / `weighted >= 55`, usable only when no candidate in a beat's whole reviewed pool
  clears strict, and always recorded as `reviewTier:"tolerant"`. There is **no `action` floor and no
  `audienceFit` floor** — do not reintroduce one without also changing the `permissivePhrase`
  wording in the media-plan author; the two are load-bearing together.
- **Hard decision-input propagation.** Every hard requirement used by a downstream acceptance/apply
  gate must reach the earliest upstream stage capable of excluding invalid choices.
- **Derived-state freshness.** Generated artifacts are hash-bound to their material inputs and
  invalidate when those move. Bind to episode identity, source identities, schema and policy
  versions — never to timestamps, run ids, temporary paths, cost, or journal noise.
- **Four distinct concepts, never conflated:** deterministic candidate pool ≠ shortlist/review
  reservoir ≠ active semantic frontier (K=3) ≠ selected media.
- **Gate approvals are development/change control, not normal production runtime.** Editing a
  HARDCODED gate file requires user reapproval. Running a normal episode must not.
- **Fail closed.** A check that cannot evaluate its input FAILS; it never skips or reports PASS.
- **Never hardcode an episode id** — resolve via `episodeFrom()`. `test_execution_blueprint.mjs`
  scans for literals.
- **Producer ≠ reviewer.** `verify_*` tools refuse when `manifest.producerRunId === runId`.
- **Never `shell: true`** in `build/tools/`. **Run `node --check` after every edit.**
- **Never put credentials** in Markdown, prompts, manifests, or committed JSON.
- **Agent self-reapproval is a hard conduct violation.** No agent may ever run
  `npm run mode -- --reapprove-gates`; it is user-only, TTY-enforced, and every reapproval is
  ledger-logged. Present the diff and stop.
- **Final acceptance's two-message gate is never automated.** `final_acceptance.mjs` /
  `reset_episode.mjs` permanently delete all pulled and generated episode media with no local
  archive. Both user messages (render passes; confirm permanent reset) must actually be sent by the
  user. Never infer, combine or skip either.

---

## COST / AGENT POLICY

```
Claude (Claude Code)   primary integrator and implementer; owns the script and YouTube metadata
                       editorially (CLAUDE.md); does the tracing, coding, testing, committing
Codex / Sol            independent architecture and adversarial reviewer; second opinion, not a
                       second pair of hands
tests / Git / files    the only truth. Not chat, not filenames, not an old final, not either
                       agent's recollection
```

Codex is invoked **selectively**. Reserve it for:

```
architecture decision        major diff acceptance      hidden autonomy-bridge hunt
adversarial invariant review Claude genuinely stuck     phase-exit review
```

Not for:

```
run a test        rename a variable      read one file
fix formatting    routine mechanical coding
```

**BOUNDED-EVIDENCE RULE (mandatory, adopted 2026-08-09).** Never instruct Codex to broadly inspect
the repository unless the user explicitly approves it. Every Codex prompt must name an exact file
list, bounded line ranges for large files, and the exact identifiers it may `rg` for. The
alternative has been measured and is not affordable.

```
BAD   "Read the repo and investigate build/data.mjs"
GOOD  "You may inspect ONLY: CROSS_AGENT_HANDOFF.md;
        build/tools/foo.mjs lines 40-130; PRODUCTION_MASTER.md lines 680-715;
        production/EXECUTION_MAP.json.
        Use rg only for: data.mjs, editorialScenes, cardHeadline, cardClaim.
        Do not read entire large files."
```

Measured cost basis — every Codex session loads its own repository and skill context cold:

```
2026-08-09  read-only smoke test, three trivial facts        ~25,251 tokens
2026-08-09  unbounded Phase 3.0 architecture review          174,339 tokens
```

The second call was worth its cost once, because it found three material defects Claude had missed
and corrected the ownership boundary. It is not repeatable at that price. Budget every Codex call as
a five-figure-token session at minimum, batch questions into one call rather than issuing several,
and prefer sending an exact diff over letting Codex find the changes itself.

Invocation shape that worked:

```
codex exec --ephemeral -m gpt-5.6-sol -s read-only "<prompt>"
```

`codex-cli 0.147.0`, installed at `C:\Users\munya\AppData\Roaming\npm\codex`, authenticated via
ChatGPT. Known benign warnings on every run: `unable to access
'C:\Users\munya/.config/git/ignore': Permission denied` (Codex sees a different global ignore set
than the user, so a dirty/clean disagreement on globally-ignored files is possible), and a notice
that skill descriptions were shortened to fit its context budget.

---

## DEFERRED / DO-NOT-TOUCH WORK

Outside the current phase. `AFTER_AUTONOMY_V1.md` is the governing document and states the gate:
**no new architectural work without evidence from a failing fixture or a real canary.**

Explicitly deferred there: UI, EditGraph, LanceDB, OR-Tools sequence optimisation, SAM 2, Depth
Anything (Small only — larger variants are CC-BY-NC and unusable on a monetised channel),
PaddleOCR, C2PA, the analytics-learning loop, advanced research connectors, OpenTelemetry, and the
whole Production Intelligence & Optimization phase.

Ruled out of Phase 3.0 specifically: the full EditGraph, the Adaptive Creative Director, OR-Tools, a
generalized renderer rewrite, UI, new map/3D architecture, broad multilingual work, provider/search
redesign, and the Phase-4 portability programme. Also out: starting the full MediaIntentGraph
implementation.

Hardware-gated (see `MIGRATION_ROADMAP.md`): FAISS/SQLite catalog residency, CLAP audio search, and
MediaPipe time-indexed face zones need a discrete GPU with ≥8GB VRAM. Current machine is an NVIDIA
MX570A (2GB) + Intel Iris Xe.

Standing bans: local LTX video generation (Mac/MLX-only, not installable on this Windows/Intel+NVIDIA
stack). No ad hoc third-party generation API may be called without first being documented in
`CLAUDE.md`, credentialed, gated, and covered by `verify_*` — Pollinations and AI33 are the only
approved generation routes and each requires the same `media:generated-register` +
`media:generated-review` treatment.

---

## CLAUDE ↔ CODEX HISTORY

One Codex invocation to date. It was a connectivity test, not substantive work.

| # | Date | Prompt | Mode | Result | Cost | Claude's disposition |
|---|---|---|---|---|---|---|
| 1 | 2026-08-09 | Bridge smoke test: report folder, short HEAD, worktree state, emit sentinel | `--ephemeral -m gpt-5.6-sol -s read-only` | `Wassup Doc` / `2ca42ab` / clean / `CLAUDE_TO_CODEX_BRIDGE=PASS` | ~25,251 tokens | **Accepted.** Independently corroborates Claude's own reading of repository state. No architectural content, so nothing to adjudicate. |
| 2 | 2026-08-09 | Independent Phase 3.0 architecture review of the `build/data.mjs` field-ownership blocker; challenge Claude's conclusion | `--ephemeral -m gpt-5.6-sol -s read-only` | `PHASE3_OWNERSHIP_VERDICT=MISSING_OWNER` | 174,339 tokens | **Accepted in full by the user.** See below. |

**CODEX REVIEW — call 2, the one that changed the design**

```
model:        gpt-5.6-sol
mode:         read-only / ephemeral
result:       PHASE3_OWNERSHIP_VERDICT=MISSING_OWNER
token usage:  174339
```

Sol agreed the blocker exists and agreed on the six exports, the five consumers, the 10 unguarded
`SPECIAL` slots, and the EP001-has-no-`role` genericity hazard. It **corrected Claude on two points
and found three defects Claude missed.** Claude independently verified every disputed claim against
the repository rather than accepting it; all seven held.

| Sol's finding | Claude's verification | Disposition |
|---|---|---|
| "On-screen copy has no upstream owner *anywhere*" is too broad — `cardHeadline`/`cardClaim` are authored upstream | Verified at `llm_draft_storyboard.mjs:60-61` and `gen.mjs:1355-1365` | **Claude was wrong.** Claim retracted; blocker narrowed to global/editorial cards |
| Owner belongs in the locked storyboard layer, not the script package (`PRODUCTION_MASTER.md:699`) | Verified — the line reads as quoted | **Claude was wrong.** `scripts/<EP>/screen_copy.json` proposal withdrawn |
| `snap_timestamps.mjs` is a second writer to `data.mjs` (`:138`, `:275`) | Verified | **Missed by Claude.** Now open blocker #3 |
| `EXECUTION_MAP.json` schedules neither the bridge nor geometry (`:402`, S22→S23) | Verified — `media:geometry` and `data.mjs` appear zero times in the whole map | **Missed by Claude.** Now open blocker #4 |
| `scene_bindings.mjs:78` treats `ITEMS` as the sole ownership-edge source | Verified, and narrowed: it takes `items` as a parameter, makes no creative inference, and has no live caller outside tests | **Accepted with refinement.** Now open blocker #5 |
| Additional conditional legacy `ITEMS` fields exist: `exit`, `logo`, `stat`, `stat2`, `story`, `storyAt`, `src`, `overlayStyle` | Not yet re-verified | Accepted pending confirmation from consumers |
| `entity_manifest.mjs:203` already emits item `cue`/`startSec`; `beats[].claims` carries structured stats | Accepted as stated | Reduces what the producer must derive |

Sol's own caution, worth keeping: *"Deterministic summarization is still invention if no approved
rule selected the words."* That is the standing test for whether a serializer decision is legitimate.

---

## LAST COMPLETED ACTION

Phase 3.4 accepted at `e2d9241`: approved 244-file protected baseline and persistent zero-touch supervisor runtime. This Phase 3.5 doctrine synchronization is documentation/state reconciliation only; it makes no architecture, gate, provider, model, render, or EP900 change.

**Slice C is implemented, tested and committed (`ba1c5de`).** The typed renderer-neutral
`render_input` schema and its material identity now exist in `build/tools/lib/render_input.mjs`
(new, HARDCODED). `npm run test:render-input` — 23/23, in memory, no episode, no model, no spend.

What landed, and the judgment calls a reviewer should check rather than assume:

1. **The contract gained `renderShape` / `renderRequired` / `emitFixed`.** Slice A made the contract
   executable for the AUTHORED half; slice C needs the same for the DERIVED half, or the validator
   would have had to enumerate legacy field names in a second place. Requiredness and transport type
   are now declared data. Loosening one is the same class of change as loosening a category.
2. **The card copy/arity/placement reading is now shared, not duplicated.** `makeCardCheckers()`,
   `corpusDigits()` and `untraceableStatTokens()` were extracted from `editorial_scenes.mjs` and are
   imported by both the lock gate and the render-input gate. Behaviour is unchanged (`test:editorial`
   still 30/30) — this closes the case where the authoring gate and the downstream gate could accept
   different things.
3. **Identity is a WHITELIST, not a blacklist.** `materialPayload()` names the fields that count, so
   a producer that later stamps a run id, cost or wall-clock time into the document cannot leak it
   into identity by accident. Both directions are pinned by tests: every material input (episode,
   duration, media binding, locked media ORDER, any source digest, snapped timing, luminance-derived
   `needsPlate`, authored copy, chapter grouping) invalidates; runtime noise does not.
4. **`readRenderInput()` refuses a hand-edited artifact.** Hand-editing the render input would be the
   `build/data.mjs` bridge reappearing one layer up, so the stamped identity is re-checked on read.
5. **`editorial_scenes.mjs` was moved from AUTO to HARDCODED.** Slice A left it in the AUTO block
   while the note it wrote there argued the HARDCODED case, and this file already described it as
   HARDCODED. Corrected inside the same pending reapproval batch.

Also proven and worth not re-deriving: the chapter rows must be contiguous from 0 to `DURATION`
(a gap is footage no slice renders), item rows carry timeline order (slice/concat read it), and
`recap[].t` must fall inside the AUTHORED `recapWindow` — the window is authored, the stagger in it
is derived.

**Slice A is implemented, tested and committed (`b7236ba`).** The locked storyboard now carries
`editorialScenes[]`, so the global/editorial-card package has a real owner instead of being
hand-written into `build/data.mjs`.

What landed, and the two judgment calls a reviewer should check rather than assume:

1. **The validator lives in `build/tools/lib/editorial_scenes.mjs`, not inline in `storyboard.mjs`.**
   The slice table said `storyboard.mjs (validateBeats)`, and it was written there first. It was
   moved because slice D's producer must read the same contract the same way and fail closed on a
   missing authored value — two copies of that reading drifting apart is the failure
   `lib/episode_mode.mjs`'s header documents. `storyboard.mjs` now imports it and is 19 lines longer.
   Secondary benefit, and the reason it could be proven today: a pure `lib/` module has no
   `verifyGateIntegrity()` call, so `test_editorial_scenes.mjs` exercises the real gate logic
   directly while gated commands are locked out pending reapproval.
2. **`build/config/legacy_data_contract.json` was NOT registered in `gate_integrity.mjs`**, despite
   its own header claiming "Registered HARDCODED in lib/gate_integrity.mjs" since `c32aa84`. It is
   now registered. This mattered the moment slice A made `storyboard.mjs` execute the contract:
   unpinned gate data is the decorative-gate failure `build/config/CLAUDE.md` warns about, and
   loosening a row from `CREATIVE_AUTHORED` to `DETERMINISTIC_DERIVATION` would silently license
   the serializer to invent that value.

Contract additions, all shape declarations rather than new policy, so the validator executes the
contract instead of hardcoding key names:

```
editorialShape   per authorable ITEMS row: text | number | boolean | stat
arrayCopy        which copy keys are LISTS (promises.rows, summary.chips, prescription.chips),
                 so arity is declared, not inferred from what an author happened to write
rowCopy          required keys inside each list row when its entries are objects
recapWindow      now declares required/copy/placement, giving RECAP[].t an explicit owner instead
                 of the implied gen.mjs:2012 prescription.end -> poll2.start derivation
```

`npm run test:editorial` — 20/20 cases, no episode, no LLM, no spend. The valid fixture is
**synthesized from the contract**, not hand-written, so adding a slot to the contract automatically
extends the test and the two cannot drift. The negative cases pin, among others: every required
global slot is enforced individually; a `DETERMINISTIC_DERIVATION` field (`announce`, `img`, `hold`,
`needsPlate`, `name`, `org`, `cue`, `n`) is refused as item-card copy with a message naming its
contract category; placeholder copy (`tbd`, `x`, whitespace) does not satisfy a card; copy arity is
enforced in both directions; chapter membership is a partition; a stat with a label but no value is
refused, because the number must be selected from the script or transcript, never composed.

Before that: froze the legacy field-ownership matrix (`c32aa84`), then traced both suspected
dependency cycles around `media:geometry` and `storyboard:compile` and proved the canonical order
above. No architecture decision remains open.

Before that: ran the first substantive independent Sol review of the Phase 3.0 ownership blocker,
verified all seven of its disputed claims against the repository, accepted the two corrections and
three newly-found defects, and recorded the corrected ownership model plus the bounded-evidence
Codex policy here.

Before that: committed `2ca42ab` (pipeline run-state from the post-reapproval library/census chain),
verified the Claude ↔ Codex bridge, and committed the cross-agent checkpoint.

---

## NEXT EXACT ACTION

Run the Phase 3.5 live fresh-job zero-touch canary through persistent autopilot, using a fresh job and not EP900. Do not perform further Phase 3.4 architecture work; notes below are historical.

**PARTIALLY BLOCKED. `ITEMS[].n` is resolved and implemented; slice D's producer is blocked only on
`ITEMS[].needsPlate`, whose policy owner is undecided — see CURRENT BLOCKER, top.** Everything below
remains the brief; the `ITEMS[].hold` question is separately decided (`16ba976`) and untouched by this.

Done for slice D so far (item structure, user decision option (b)):

```
build/tools/lib/item_structure.mjs      NEW, HARDCODED. readItemStructure() + legacy n encoding
build/tools/test_item_structure.mjs     NEW, HARDCODED. 11/11, in memory, no episode, no spend
SCRIPT_RESEARCH_CONTRACT.md             declares itemGroup / displayRank; ids are opaque
build/config/legacy_data_contract.json  ITEMS.n source corrected + ownershipDecision recorded
build/fixtures/countdown_three.json     spec narration lines carry itemGroup/displayRank
build/tools/make_fixture_episode.mjs    propagates them into scripts/<EP>/beats.json
scripts/EP900/beats.json                the same transformation, already applied
build/tools/author_storyboard_draft.mjs scaffold item set now READ from script structure, fail-closed
build/tools/lib/scene_bindings.mjs      itemNumberForBeat() demoted to documented legacy compat
build/tools/lib/gate_integrity.mjs      both new files registered HARDCODED
package.json + test_architecture_regressions.mjs   test:item-structure, in allowedDirect
```

EP900 now resolves **3 items where the regex resolved 0**. Suites green with no episode and no spend:
`test:item-structure` 11/11, `test:editorial` 33/33, `test:render-input` 29/29,
`test_architecture_regressions` PASS at 220 gate files.

Remaining slice-D work, unchanged and unblocked apart from `needsPlate`: the producer split below.

Intended shape of the slice-D work once unblocked, so it is not re-derived: the pure producer goes in
a new `build/tools/lib/render_input_producer.mjs` (no `verifyGateIntegrity()` call, so its test runs
while gated commands are locked out pending reapproval) and `build/tools/author_render_input.mjs`
stays a thin gated CLI that resolves paths, digests the seven `REQUIRED_SOURCE_KINDS`, and writes.
That is the same split slice A made for `editorial_scenes.mjs` and for the same two reasons.

### RESOLVED — `ITEMS[].hold` is CREATIVE_AUTHORED. Do not reopen.

User decision, 2026-08-09, option (b). `hold` controls how long a viewer dwells on a visual, which
is editorial intent, so it is authored in the locked storyboard's editorial layer and the renderer
executes it. The contract carries the full record in `exports.ITEMS.fields.hold.ownershipDecision`;
the short version:

```
proofHoldSec [4.5, 8]      a range, and a DIFFERENT concept (how long a proof visual is held)
EP001 hold 2.4             evidence hold was historically an AUTHORED override, not a default
gen.mjs fallback           a function of duration -- not evidence of intent
```

The rejected option (a) — promoting `Math.max(2.5, Math.min(5, dur * 0.15))` upstream — would have
*moved* the renderer's hidden pacing decision rather than removed it. **Can a value be calculated is
not the same question as should the system calculate it.** That principle generalizes past this row.

What landed with it, all contract-driven so no tool names the field by hand:

- `production/FORMAT_DNA.json` gained `graphics.itemTakeover.durationSec [2, 5]` — the technical
  envelope that previously existed *only* as a silent clamp inside `gen.mjs`. Its semantic identity
  is proven, not assumed: `BRAND_SYSTEM.md:59` states the item takeover is 2-5s, and
  `gen.mjs:1556-1565` cites that same contract as the origin of its `5` ceiling.
- `constraintRef` is **resolved, never restated** (`resolveConstraintRange()`), so the envelope has
  one home and re-skinning a channel edits only `production/` data. A test rewrites the channel file
  in a temp root and watches the universal validator enforce the new bound.
- Creative choice and technical validity stay separate. Validation refuses only: non-finite, outside
  the declared envelope, and does-not-fit-its-own-item-window (contract-declared `reserveSec: 0.5`,
  which is `gen.mjs`'s `dur - 0.5`). Anything inside the envelope passes untouched.
- `editorialRequired: true` is enforced per item scene at authoring time; the scaffold publishes the
  requirement and the envelope and supplies no value inside it.

**Carry into E/F, already traced:** `gen.mjs:1574` still silently *shortens* an out-of-envelope
`hold` rather than refusing it. Upstream validation makes that unreachable on the generated path, so
removing `?? Math.max(2.5, Math.min(5, dur * 0.15))` and the `min(…, 5, dur - 0.5)` clamp is a
narrow slice-E/F change — and must not land before the replacement path is demonstrated end to end,
exactly like the `[1,4,5,7].includes(it.n)` `needsPlate` fallback.

### The rest of slice D, already resolved — do not re-derive

```
producer file          build/tools/author_render_input.mjs (new -> HARDCODED, judge-adjacent)
episode identity       episodeFrom() from lib/stage_journal.mjs -- never a literal
DURATION               build/storyboard/final.json#durationSec
LOCKED_MEDIA_PATHS     build/storyboard_compiled.json#mediaRows[].file, in order
item numbers           lib/scene_bindings.mjs itemNumberForBeat() over the script beat ids
name / cue / startSec  lib/entity_manifest.mjs loadEntities({root, episode}) -- already aligns
                       each item's opening sentence to transcript words and emits cue + startSec
announce               lib/transcript_cue.mjs resolveCue() against the canonical transcript
                       resolved by lib/transcript_path.mjs resolveTranscript()
img                    assets/history/history_manifest.json assets[] (keyed by beatId + file)
hold                   final.json#editorialScenes[] item copy -- CREATIVE_AUTHORED, copied
                       verbatim, never computed; missing => FAIL (see the decision above)
needsPlate             build/media_geometry.json measured luminance -- NOTE the file does not
                       exist yet for EP900; media:geometry must run first, and it still imports
                       build/data.mjs at measure_media_geometry.mjs:62 until slice G removes it
editorial half         final.json#editorialScenes[] -> special / chapters / item card copy,
                       copied verbatim; the producer fails closed and writes none of it
stat traceability      checkRenderStatTraceability({doc, contract, corpus}) with the script
                       claims + transcript as corpus
```

`REQUIRED_SOURCE_KINDS` in `lib/render_input.mjs` is the exact provenance set slice D must pin:
`legacyDataContract, storyboardFinal, storyboardCompiled, transcript, scriptPackage,
mediaSelections, mediaGeometry`.

Then E (serializer), F, G, H, I in the proven canonical order recorded above. No stage before
`data.mjs` may depend on `data.mjs`.

---

**Historical, for provenance: the slice-C brief that has now been carried out.**

**Start slice C.** Everything above it is decided, traced and committed; nothing below
it is started. Do not re-derive the ownership matrix, do not re-run the dependency traces, do not
repeat the Sol review, and **do not reopen slices A or B** — both are implemented, tested and
committed, and slice B's authoring-state contract was decided by the user, not inferred.

**SLICE B'S ACCEPTED STATE MODEL — binding on C–I.** Three states stay separate:

```
authoring scaffold  ->  authored payload  ->  locked valid storyboard
(requirements only)     (complete creative)   (strictly validated)
```

The scaffold (`buildEditorialScaffold()`) is prompt/worklist input, never a storyboard artifact,
and never authoritative creative state. An earlier design had the authoring tool emit a
deliberately-invalid `editorialScenes[]` so the strict validator's errors would act as the worklist;
the user rejected it because it blurs draft and locked-valid state and teaches the lock gate to
treat "missing required prose" as a normal intermediate condition. **The lock gate must only ever
see complete work.** An incomplete authoring response is a failed run, not a draft to lock later.
Carry this into slice D: the producer fails closed on a missing authored value and never fills one.

Chapter grouping is supplied by the authored payload only. The scaffold publishes which items exist
and stops; nothing deterministic may group them.

Completed so far in Phase 3.0:

```
step 1  field-ownership matrix frozen   build/config/legacy_data_contract.json   c32aa84
step 2  geometry dependency trace       cycle 1 confirmed + removable            (this file)
step 3  storyboard-compile trace        cycle 2 does not exist                   (this file)
step 4  SLICE A  editorialScenes[]      schema + contract-driven gate + 20 tests  b7236ba
step 5  SLICE B  authoring contract     scaffold + payload validation, 30 tests   89c37d6
step 6  SLICE C  render_input schema    typed schema + material identity, 29 tests ba1c5de
step 7  ITEMS[].hold ownership       CREATIVE_AUTHORED, user option (b), 33 tests 16ba976
```

Slice B also closed two gaps found while wiring it, both worth knowing so they are not re-derived:

- **`storyboard_cycle.mjs:81` did not compare `editorialScenes`.** The revision payload carries the
  whole storyboard object, so the editorial layer was hash-bound into each revision — but the
  final-vs-last-revision equality check named `{durationSec, beats, audioAllocations, pacingPlan}`
  explicitly and stopped there. The episode's entire authored card package was therefore swappable
  *after* the independent review that approved it, with the cycle still locking clean. Now included.
- **Item coverage had no check.** `validateEditorialScenes()` gained `expectedItemNumbers`, supplied
  by whichever caller knows the episode's real items (the authoring stage and, in slice D, the
  producer). A silently-skipped item now fails at authoring time instead of rendering as a blank
  card, and every item must land in exactly one chapter.

Known limitation, deliberately not fixed: `storyboard_cycle.mjs` refuses a revision whose
`sceneGraphHash` is unchanged, and `editorialScenes` is correctly not part of that hash. A
copy-only revision therefore cannot be submitted as a distinct cycle revision. That is existing
scene-graph-iteration behaviour, not something slice B changed; raise it only if a real episode
needs a copy-only revision round.

**Immediate next action: slice C** — the `render_input` schema and identity, in a new
`build/tools/lib/render_input.mjs`. It is a narrow compatibility render-input model, **not** the
canonical IR; do not start the full IR, and do not let it grow toward one. Identity is hash-bound to
episode identity, source identities, schema and policy versions — never timestamps, run ids,
temporary paths, cost or journal noise. Then D (producer), E (serializer), F, G, H, I in the proven
canonical order recorded above. No stage before `data.mjs` may depend on `data.mjs`.

`build/tools/test_editorial_scenes.mjs` is the established pattern for C–I's tests: in-memory
fixtures, no episode, no model, no spend, and any fixture describing contract-owned data is
synthesized FROM the contract rather than hand-written.

---

**SLICE B FILE CORRECTION (resolved in `89c37d6`, kept for provenance).** Slice B was
assigned to `build/tools/llm_draft_storyboard.mjs`. That tool does **not** author storyboards. Its
own header states it "never authors a revision itself", because an LLM inventing or reshuffling
media bindings would produce a plausible-looking scene graph that fails `storyboard_cycle.mjs`'s
`censusErrors()` check; it drafts a *review* (`review_draft.json`) and nothing else. Its
`:60-61` `cardHeadline`/`cardClaim` lines — the ones the Sol review cited — merely copy those values
into a review summary. That citation was ownership evidence, not evidence of an authoring path.

The real storyboard author is **`build/tools/author_storyboard_draft.mjs`** (365 lines, HARDCODED,
a direct/manual entry point that deliberately cannot call `verifyGateIntegrity()` itself — see its
header). It mechanically assembles the ~90% of a revision that is pure transcription from S08–S19
artifacts and deliberately leaves real editorial judgment to the agent.

Immediate next action: **slice B — populate `editorialScenes[]` at authoring time.** The unresolved
design decision, which is why this was not started rather than half-started: `editorialScenes[]` is
100% editorial judgment (card copy and placement), so `author_storyboard_draft.mjs` must **not**
generate its content. The shape that fits both its existing contract and slice A's gate is a
contract-derived **skeleton**: emit one `global` scene per slot the contract marks `required:true`
with every declared copy key present and empty, plus one `item` scene per item number that actually
exists in the plan/census, and emit **no** chapter scenes at all, because grouping is pacing
judgment (`production/FORMAT_DNA.json` declares only fractional ranges, never membership). Such a
skeleton is structurally invalid on purpose: slice A's gate rejects empty copy and zero chapters, so
it reads as a precise authoring worklist and can never be mistaken for authored content. Confirm
that reading before coding it — it changes `author_storyboard_draft.mjs`'s output from
"submittable after adding hero moments" to "submittable after adding hero moments AND editorial
copy". Then `storyboard_cycle.mjs` carries the payload through `--submit-revision`.

Test A+B with a **non-EP900 authoring-contract fixture** — no LLM spend, no fake editorial copy
baked into EP900, no reopening EP001. `build/tools/test_editorial_scenes.mjs` already establishes
that pattern (in-memory document, fixture synthesized from the contract) and slice B's cases belong
in it rather than in a second suite. One bounded real S21 authoring canary runs on EP900 **after**
A–I is complete and green, and its generated prose must not be frozen as golden truth merely because
a model produced it.

The bounded slices, in dependency order — each names its files, whether it is creative authoring or
deterministic derivation, and whether it touches a gate-pinned file:

| # | Slice | Likely files | Kind | Gate |
|---|---|---|---|---|
| A | ~~Storyboard schema carries `editorialScenes[]`~~ **DONE `b7236ba`** | `build/config/legacy_data_contract.json`, `build/config/storyboard_intelligence.json`, `build/tools/lib/editorial_scenes.mjs` (new), `build/tools/storyboard.mjs`, `build/tools/lib/gate_integrity.mjs`, `build/tools/test_editorial_scenes.mjs` (new), `package.json`, `build/tools/test_architecture_regressions.mjs` | schema for creative data | **HARDCODED** (all but package.json) |
| B | ~~Authoring stage populates it~~ **DONE `89c37d6`** | `build/tools/author_storyboard_draft.mjs` (**not** `llm_draft_storyboard.mjs`), `build/tools/storyboard_cycle.mjs`, `build/tools/lib/editorial_scenes.mjs`, `build/tools/lib/scene_bindings.mjs`, `build/tools/test_editorial_scenes.mjs` | **creative authoring** | **HARDCODED** |
| C | ~~`render_input` schema + identity~~ **DONE `ba1c5de`** | `build/tools/lib/render_input.mjs` (new), `build/tools/test_render_input.mjs` (new), `build/config/legacy_data_contract.json`, `build/tools/lib/editorial_scenes.mjs`, `build/tools/lib/gate_integrity.mjs`, `package.json`, `build/tools/test_architecture_regressions.mjs` | deterministic | **HARDCODED** (all but package.json) |
| D | Deterministic producer | new `build/tools/author_render_input.mjs` | deterministic | new → HARDCODED (judge-adjacent) |
| E | Compatibility serializer → `build/data.mjs` | new `build/tools/serialize_data_module.mjs` | deterministic, **zero creative decisions** | new → HARDCODED |
| F | Snap-timestamp ownership move | `build/tools/snap_timestamps.mjs` (AUTO), `build/tools/guard_snap.mjs` (**HARDCODED**), `build/pipeline.contract.mjs` (**HARDCODED**) | deterministic | mixed |
| G | Canonical execution-map insertion, per the PROVEN CANONICAL ORDER above | `production/EXECUTION_MAP.json`, `package.json`, `PRODUCTION_EXECUTION_BLUEPRINT.md` | orchestration | map is **not** gate-registered — decide and record why |
| H | `scene_bindings` migration | `build/tools/lib/scene_bindings.mjs` | deterministic projection | **HARDCODED** |
| I | Tests + invalidation | `build/tools/test_review_scoring.mjs` or a new suite | deterministic | HARDCODED |

Slices C–E and H are Claude-only deterministic work. Slice B is where episode copy actually gets
authored and is the only creative step. Slices A, F and G touch pinned files and will need one
batched gate reapproval.

Note that EP900 has **no storyboard yet** — `build/storyboard/` contains only `media_census.json`.
The storyboard revision cycle and lock must run before `compile_storyboard` regardless.

**Next Codex review point: after the first complete bridge implementation, not during it** — and
constrained to the exact changed diff under the bounded-evidence rule above.

---

## QUOTA FALLBACK

If Codex becomes unavailable, rate-limited, or quota-exhausted:

1. **Stop invoking it.** Do not retry in a loop, do not fall back to a different model to
   impersonate the reviewer, and do not proceed as though a review happened.
2. **Update this file** — POSITION, CURRENT BLOCKER, CLAUDE ↔ CODEX HISTORY, LAST COMPLETED ACTION,
   NEXT EXACT ACTION — so it reflects the true current position.
3. **Continue Claude-only work** wherever no independent Sol decision is required: tracing, coding,
   testing, deterministic stages, and anything already decided. Do **not** self-certify work that
   the agent policy above assigns to an independent reviewer, and do not treat Claude's own opinion
   as an adversarial review.
4. **Hand this file to the user** so they can paste it into their existing ChatGPT/Sol conversation
   and resume the manual Claude ↔ ChatGPT loop with full context: current HEAD, everything
   accepted, the current blocker, what Claude changed, what Codex reviewed, decisions made, and the
   exact next action.

---

## FINAL CHECKPOINT - TERRA F+G (2026-08-09)

Slices F+G are implemented, but all changes are unstaged because `git add` cannot create
`.git/index.lock` (permission denied). Start head was `ddbef90` and no commit was made.

- F: `timestamp_resolver.mjs` is the sole cue resolver. `author_render_input.mjs` resolves it
  before `render_input` and the serializer's one write to `data.mjs`; `snap_timestamps.mjs` is
  now read-only verification/reporting and asserts unchanged data bytes. Missing cues fail closed.
  Transcript material is a render-input source hash, while report/runtime timing is not identity.
  The generated renderer now executes explicit authored hold unchanged and uses explicit
  needsPlate only; historic duration/rank fallbacks are removed.
- G: S22 canonically performs compile then the package-reachable `render:bridge`, which runs
  geometry -> render_input -> serializer -> compile verify -> timestamp verify before S23 gen.
  EXECUTION_MAP is HARDCODED because it controls executable production routing.
- Tests PASS: item structure 11/11; editorial 33/33; render input 29/29; render bridge;
  timestamp authority; architecture regression. `test:blueprint` has pre-existing cursor and
  fixture allow-list failures, but no invalid stage ID after numeric S22 routing was retained.

Integrator next: commit all D+E+F+G files, review HARDCODED drift, then obtain user-only gate
reapproval before gated CLIs. LUNA may then take H+I. Do not run providers, EP900 authoring, or render.

---

## FINAL CHECKPOINT - TERRA SCRIPT-BEAT LINEAGE (2026-08-09)

Slices H and I are locally complete. Git staging/commit still requires user action if this sandbox
cannot write `.git`; all changes remain unstaged. Start engineering HEAD was
`42da4ea6e6ea44b51b775b678f0b8736f92110ef`.

- H: `scriptBeatId` is the owned ancestry edge: the media-plan allocation fan-out copies the exact
  canonical `scripts/<episode>/beats.json#beats[].id`, then census, draft, revisions, and the locked
  storyboard preserve it. Storyboard IDs remain opaque. Unknown/missing lineage and revision-time
  changes fail closed. `verify_transcript_sync`, `audit_semantic_frames`, and `scene_bindings` all
  resolve exact `scriptBeatId` lineage; none use prefix inference. `displayRank` remains the
  viewer-facing rank and `n` remains only the deterministic compatibility key.
- I: deterministic bridge tests cover byte-identical serialization, material identity invalidation,
  runtime-noise exclusion, timestamp verification without mutation, authored hold/needsPlate/global/
  chapter fail-closed behavior, opaque IDs, and the single ordered bridge.
- Blueprint: cursor hash refreshed to the current execution map. Historical/test fixture literals are
  documented through narrow allow-list entries; the real scene-binding production hardcode was removed.

Passing local proof: script-beat lineage opaque-id/prefix-collision/missing/unknown/revision-immutability
test; item structure 11/11; editorial 33/33; render input 29/29; render bridge; timestamp authority;
blueprint; architecture regression. No provider, model-backed stage, live render, EP001 work, gate
reapproval, or future IR work was run.

Next exact action: manually stage and commit the unstaged H+I files, then review protected-file drift
and obtain the one user-owned batched gate reapproval after A-I are complete. Reapproval remains
pending; do not run production stages until that user gate is handled.
