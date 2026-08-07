# Doctrine Conflicts — verified against live code

Phase 1 of the V3 remediation. Every conflict below was checked against the source this session. Each has **one authoritative owner** named. Documentation-only corrections are committed separately from code changes.

**Standing rule this register establishes:** where code and prose disagree, **code wins** and the prose is corrected — unless the code is itself the defect, in which case the conflict is promoted to a Phase 2+ code fix and recorded as such here.

---

## A. Action-score floor — **prose is stale, code is correct**

**Authoritative owner: `build/tools/lib/review.mjs`.**

Live behaviour, verified:

```js
// review.mjs:67
const passesFloor = valid && semantic >= 8 && weighted >= 75;
// review.mjs:75
const passesTolerance = valid && semantic >= 5 && weighted >= 55;
```

`action` is a 20 % weighted dimension, skipped entirely when `mediaType !== "video"` (`:62`). There is **no `action` floor** and **no `audienceFit` floor**.

| Location | Stale claim | Action |
|---|---|---|
| `CLAUDE.md:66` | "action >=8 for a video pick" | Correct |
| `PRODUCTION_MASTER.md:390` | "floors semantic≥8, action≥8 (video), audienceFit≥7" | Correct — **two** false floors on one line |
| `LESSONS.md:22` | Mentions `action >= 8` **but explicitly records the correction** | **Leave unchanged** — it is the historical record of the fix |
| `CAPABILITIES.md:80` | "total ≥75/100 with hard floors" — omits the tolerant tier | Correct |

`PRODUCTION_MASTER.md:390`'s `audienceFit≥7` was not in any source document and is found here for the first time. `audienceFit` is a 10 % weighted dimension only.

**Do not reintroduce a hard action floor.** `LESSONS.md:22` records why: most video beats on this channel are treated category b-roll or push/blur/parallax stills-as-video, so a universal action floor is structurally unpassable. The floor and the `permissivePhrase` wording in the media-plan author are load-bearing together.

---

## B. Human-stop contract — **prose is wrong, and my own prior audit was also wrong**

**Authoritative owner: the stop-classification table below**, to be generated from the capability registry in Phase 7.20 rather than restated in prose.

### Correction to `ARCHITECTURE_AUDIT_CONTEXT.md`

That document (§3, §12) claimed "8 `verify_*` tools yielding exit 42." **This is false.** Verified: the `verify_*` tools contain no `process.exit` at all — they `throw`, which exits 1. Exactly **one** site in the entire repository sets exit 42:

```js
// run_episode.mjs:283  — the ONLY emitter
process.exitCode = REVIEW_YIELD_EXIT_CODE;
```

and it is the semantic-frame review yield, whose own `next` field is `agent-review-current-semantic-sheet-then-rerun-wrapper` — an **agent** review, not a human stop. `stage_runner.mjs:93` consumes code 42 to *park* rather than *fail* the journal entry.

`ARCHITECTURE_AUDIT_CONTEXT.md` is corrected in this phase.

### The real taxonomy

| Stop | Mechanism | Classification |
|---|---|---|
| Production-mode declaration | `pipeline.contract.mjs:33-58` | **Intentional human decision** |
| Gate reapproval | `production_mode.mjs:40-54`; TTY + substantive `--reason` ≥20 chars | **Intentional human decision** |
| Final acceptance | `final_acceptance.mjs:17` — requires `PRODUCTION_AGENT=user`, both stdin and stdout TTY, stable `PIPELINE_USER_SESSION`, two phases with a one-shot challenge | **Intentional human decision** |
| Image-prompt handoff | Mode-routed (`claude-only`) | **Intentional human decision** |
| Semantic-frame review yield | `run_episode.mjs:283`, exit 42 | **Autonomous parked review** — agent, not human |
| `verify_*` refusal | `throw` → exit 1 | **Recoverable machine condition** — agent fixes and reruns |
| `BLOCKED.md` | Written by `guard_snap`, `render_chapter`, `reset_episode`, `state`, `pipeline.contract` | **True external block** — needs recorded user approval |
| Provider outage / capability staleness | `provider_registry.json` `enabled:false`; `checkFreshness` fail >30 d | **True external block** |
| Chroma-key out of range | `chroma_key.mjs:40,47` | **Recoverable machine condition** |
| Unresolved cue / compound number | `transcript_cue.mjs:98` throws | **Recoverable machine condition** |

Four intentional human decisions. Not two, not three.

| Location | Stale claim | Action |
|---|---|---|
| `AGENTS.md:26` | "Three user-facing stops only" | Correct |
| `PRODUCTION_EXECUTION_BLUEPRINT.md:43` | "Only three user stops exist" | Correct |
| `PRODUCTION_MASTER.md:79` | "exactly THREE user-facing stops" | Correct |
| `CAPABILITIES.md:62` | "Two human stops per episode" | Correct |
| `SESSION_START_PROMPT.md` step 3 | "the three-stop contract is the only place this session pauses" | Correct |
| `ARCHITECTURE_AUDIT_CONTEXT.md` §3, §12 | "8 verify_* tools yielding exit 42" | Correct — **my error** |

---

## C. Tool adoption status — **prose is severely wrong**

**Authoritative owner: import evidence, pending the Phase 7.20 capability registry.**

`grep -rn -E "remotion|@remotion|\bd3\b|three\.js|from 'three'" build/ --include=*.mjs` returns **zero matches**. Nothing in `build/tools/**`, `build/tools/lib/**`, or `build/gen.mjs` imports any of it.

`TOOLING_DECISIONS.md` lists the following under a heading that is literally `## Adopted`:

| Listed as Adopted | Installed? | Imported? | True status |
|---|---|---|---|
| `d3-geo`, `d3-scale`, `d3-shape` (`:28`) | **No** | No | **Rejected or not started** |
| MapLibre GL JS + Protomaps (`:29`) | **No** | No | **Not started** |
| `@remotion/renderer`, `@remotion/bundler` (`:31`) | **No** | No | **Not started** |
| React Three Fiber (`:32`) | **No** | No | **Not started** |
| `@remotion/three` | Yes | **No** | **Staged** |
| `@remotion/transitions` | Yes | **No** | **Staged** |
| `d3`, `@types/d3` | Yes | **No** | **Staged** |
| CesiumJS, `@react-three/drei`, `gltfjsx`, `gltf-transform`, Manim | **No** | No | **Not started** |

`PRODUCTION_MASTER.md:1056,1064` additionally describes Three.js as a live contract and a fallback.

This is the most misleading section in the repository: an agent reading it will believe a Remotion/3D/map lane exists and build against it. Reclassify every row using V3's six-state vocabulary (production-wired / partially wired / fixture-only / staged / deferred / rejected).

Separately: `@types/d3` is in runtime `dependencies` and there is no TypeScript in this repo. Noted for Phase 7.19.

---

## D. Structure intelligence — **prose understates the problem**

**Authoritative owner: `STRUCTURE_INTELLIGENCE.md`, once corrected.**

`STRUCTURE_INTELLIGENCE.md` says steps 1–2 are built and 3–5 remain. Verified:

```
producers of structure_plan.json : plan_structure.mjs
consumers of structure_plan.json : reset_episode.mjs  (deletes it)
```

**Nothing reads it.** The storyboard path does not consume the derived structure plan at all. So step 2 is not "built" in any sense that affects output — it is a dead-end producer writing a file whose only other reference is its own deletion.

`script_shape.json` fares better: read by `claims_schema.mjs`, `gate_integrity.mjs`, `measure_script_shape.mjs`, `plan_structure.mjs`.

This is a **code defect promoted to Phase 4.5**, not merely a doc fix. `STRUCTURE_INTELLIGENCE.md` is corrected now to say the producer exists and is unconsumed.

Related live conflict: `STRUCTURE_INTELLIGENCE.md:4` declares it "Supersedes" `production/FORMAT_DNA.json`'s fixed fractions "once implemented" — but `BRIEF.md` and `CAPABILITIES_FOR_CLAUDE.md` still name `FORMAT_DNA.json` as the operating specification. Two live, conflicting structure models. `FORMAT_DNA.json` wins until Phase 4.5 lands, because it is the one actually consumed.

---

## D-bis. REVERSED: `SUITE_LESSONS.md` was deleted, and should not have been (2026-08-07)

This document classified `SUITE_LESSONS.md` archive-class on the strength of one signal — it cites
five nonexistent `.mjs` files — and it was deleted in `e6bded9`. That was wrong, and the deletion
has been reverted.

Stale *citations* are not the same as a stale *document*. The file's actual content is a compressed
digest of operating rules that are still live and still load-bearing: the `--gpu` render flag, the
Windows spawn/quoting traps, `FFMPEG_ENCODE_TIMEOUT_MS` and its 5x auto-scaling, the sparse-keyframe
re-encode, why Lambda is not viable for talking-head chapters, and the AssemblyAI transcription
default. Nine comments in `build/tools/` cite it as the recorded rationale for a live gate, and two
tools treat it as current: `briefing.mjs:157` prints it as required pre-storyboard reading, and
`preflight.mjs:152` requires it to exist.

That last one is how the error surfaced — preflight failed on the missing file. The deletion was
therefore not merely a documentation loss; it broke the gate that fronts every episode.

The lesson generalises, and is the reason this section exists rather than a silent `git checkout`:
**a document that live tooling reads is not archive-class, whatever its prose looks like.** The
disposition test must be "does anything still read this?", checked by grep, before "does the prose
look dated". The stale tool names inside it are a separate, smaller fix — corrected in section A's
sweep, not grounds for deleting the file around them.

---

## E. Closed findings still described as open

| Location | Issue | Action |
|---|---|---|
| `GATE_HARDENING_AUDIT.md:1-5,38-40` | Header says "CLOSED … Nothing here is open"; line 40 says "Close it, or delete it" | **Delete** — following its own advice |
| `HANDOFF.md` | "EP001 is waiting for the user-only gate reapproval" ×3 — false; `PIPELINE_STATE.md:5` says idle | **Delete** |
| `research/GATE_HARDENING_AUDIT.md` | Duplicate of the closed root audit | **Delete** |
| `research/PIPELINE_ARCHITECTURE_AUDIT.md` | Cites nonexistent `run_documentary.mjs` | **Delete** |

**13 nonexistent `.mjs` files** are cited across the docs: `fetch_stock`, `fetch_archive`, `fetch_sfx`, `fetch_logos`, `fetch_nasa`, `fetch_openmedia`, `fetch_wikidata`, `validate_storyboard`, `run_documentary`, `detect_zones`, `get_chapters`, `reencode_stock_keyframes`, `frames`, `map`, `audio`. Worst: `SYSTEM_ARCHITECTURE.md` (8), `PRODUCTION_MASTER.md` (6), `SUITE_LESSONS.md` (5).

The seven `fetch_*.mjs` names are all now aliases of `fetch_history_media.mjs` via package scripts — the docs predate that consolidation.

---

## F. Other verified contradictions

| Topic | Conflict | Resolution |
|---|---|---|
| **Cut cadence** | `BRIEF.md:45-46` body 3–6 s; `REFERENCE_VIDEO_FORENSICS.md:38` body 2–3.5 s; `COMPETITOR_AUDIT.md:77,110` 2–5 s and 5–10 s | Resolve against measured `research/reference_videos/analysis/reference_metrics.json` (5 episodes, 4.0–30.3 cuts/min, median shot 7.37→1.67 s). The 7.5× spread means **no narrow band is defensible**; becomes a floor plus per-episode derivation in Phase 3's `pacingEnvelope` |
| **Brand palette** | `BRIEF.md` red `#E5484D`, green `#30A46C`; `frame.md` `danger:#A13036`, `safe:#227A50` | `frame.md` is the token source consumed by `gen.mjs`; `BRIEF.md` corrected to reference it rather than restate hexes |
| **Render path** | `AWS_GUIDE.md:3-5` "EC2 Spot is now the primary render path"; `SESSION_START_PROMPT.md:5-7` says it was demoted | Live default is **local** `render:ch` with `--gpu`; `render:spot` and `lambda:render` are alternates. Correct `AWS_GUIDE.md` |
| **Episode-id casing** | `EPxxx` / `EPXXX` / `EpXXX` used interchangeably, twice **within** `AGENTS.md` (`:22` vs `:120`) and within `PRODUCTION_MASTER.md` (`:142` vs `:144`) | Canonical form fixed in Phase 4.4; docs follow |
| **Project identity** | `CROSS_PROJECT_UPDATE_HANDOFF.md` describes this repo as a documentary channel with EP021 in flight | **Delete** — the repo is Grocery Verdict, idle |
| **Sibling projects** | `PRODUCTION_MASTER.md:144-145` prints run commands for `Herzchild hyper` / `Webber hyper`; `SUITE_LESSONS.md` says both are retired from sync scope | Remove the stale commands |
| **Hard-cut share** | ≥78 % consistent across `BRIEF.md:51`, `CLAUDE.md:26`, `production/DESIGN.md:63`, `production/KPI_MONITORING.md:52` | **No conflict** — leave alone |

---

## G. Transcript path — **code defect, not a doc defect**

`AGENTS.md:120` documents `--output_dir videos/EpXXX/build/transcript/`, which is correct.

The defect is in code, at eight sites, and `gen.mjs:435` hard-throws on it. Promoted to **Phase 2.1**; recorded here only so this register is complete.

---

## Disposition summary

**Delete (7):** `SYSTEM_ARCHITECTURE.md`, `CROSS_PROJECT_UPDATE_HANDOFF.md`, `HANDOFF.md`, `GATE_HARDENING_AUDIT.md`, `SYSTEM_AUDIT_2026-08.md`, `research/PIPELINE_ARCHITECTURE_AUDIT.md`, `research/GATE_HARDENING_AUDIT.md`

**Merge (3):** `START_HERE.md`→`CONTINUE_HERE.md`; `CAPABILITIES_FOR_CLAUDE.md`→`CAPABILITIES.md`; `STORYBOARD_WORKFLOW.md`→`PRODUCTION_EXECUTION_BLUEPRINT.md`

**Correct in place (10):** `CLAUDE.md`, `PRODUCTION_MASTER.md`, `AGENTS.md`, `PRODUCTION_EXECUTION_BLUEPRINT.md`, `CAPABILITIES.md`, `SESSION_START_PROMPT.md`, `TOOLING_DECISIONS.md`, `STRUCTURE_INTELLIGENCE.md`, `AWS_GUIDE.md`, `BRIEF.md`, `ARCHITECTURE_AUDIT_CONTEXT.md`

**Promoted to code fixes:** transcript resolver (2.1), structure-plan consumption (4.5), episode-id canonicalisation (4.4), pacing envelope (3)

**Leave unchanged:** `LESSONS.md:22` (historical record of the correction), hard-cut share (consistent), the four sub-directory `CLAUDE.md` files (verified accurate against live code)
