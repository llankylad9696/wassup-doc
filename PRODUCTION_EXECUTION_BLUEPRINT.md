# Grocery Verdict Production Execution Blueprint

This is the agent-neutral runbook for Claude and Codex. It converts the doctrine in
`AGENTS.md` and `PRODUCTION_MASTER.md` into an exact execution path. The machine-readable
companion is `production/EXECUTION_MAP.json`.

## 1. Source-of-truth order

On every start, resume, crash recovery, or agent switch:

1. Open `CONTINUE_HERE.md`; it is the concise front door.
2. Read `AGENTS.md`.
3. Read `CLAUDE.md`.
4. Read the current schema-v3 override at the top of `PRODUCTION_MASTER.md`.
5. Read this blueprint and `production/EXECUTION_MAP.json`.
6. Read `PIPELINE_STATE.md` for committed episode truth.
7. Read `build/STAGE_STATUS.md` for the latest atomic stage boundary.
8. When an item-level progress artifact is named below, read it before deciding whether to
   start or resume the stage.
9. Run `npm.cmd run resume` to print the immediate checkpoint.
10. Run `node build/tools/refresh_episode_cursor.mjs EP###`, then read
   `build/episode_cursor.json`. This is the calculated live cursor and acquisition budget.
11. Read every path in `build/episode_cursor.json#contextFiles.requiredNow`.

Precedence is: executable gate and schema > current schema-v3 master override > this
blueprint > older prose. A conflict is a defect to log and fix, not a choice left to an agent.

## 2. Universal execution rules

- Set `PRODUCTION_AGENT=claude` or `PRODUCTION_AGENT=codex` for every production shell.
- Use episode IDs as `EP###`; the current episode is always read from production mode.
- Do not start a stage while the same stage has a fresh heartbeat.
- A stale heartbeat is not permission to restart from zero. Check the recorded PID, command,
  evidence, and item checkpoint; resume the smallest idempotent unit.
- Every production command must run through its existing `stage_runner.mjs` npm script.
- Never mark a manual step done without a real evidence file and a commit made after the step
  started.
- Reviews occur in a different stage run from production. Producer and reviewer run IDs must
  differ.
- Never edit a HARDCODED gate file without the user's explicit reapproval. Before any gate edit,
  locate the exact path in `build/tools/lib/gate_integrity.mjs`. AUTO files may be repaired,
  tested, committed, and self-repinned.
- Four intentional user stops exist: production-mode declaration, image generation handoff in
  `claude-only`, gate reapproval when a HARDCODED gate file changes, and final MP4
  delivery/acceptance (two separate messages). A `BLOCKED.md` pause is conditional. All other
  reviews and corrections are autonomous. Classification with code citations:
  `build/audit/DOCTRINE_CONFLICTS.md` §B. (Corrected 2026-08-07 — this line said three.)
- Assembly is always user-owned. The agent prepares and audits everything, then gives the user
  `npm.cmd run run:episode -- EP###`. Afterward the agent reads only
  `build/RUN_SUMMARY.md`.
- Before and after every stage, refresh `build/episode_cursor.json`. The cursor is derived from
  immutable artifacts; agents do not hand-author optimistic progress.

## 2a. Plan the complete episode before fetching

Sourcing is sized from the full transcript timeline, not from a sample batch:

1. The media plan must cover exactly `0.000` through the narration duration with zero gaps and
   zero overlaps.
2. Every unique allocation declares its full interval and media type before any provider call.
3. `build/episode_cursor.json#acquisitionBudget` calculates:
   - total visual-primary seconds required;
   - usable video seconds required;
   - video download target with 15% edit-handle reserve;
   - exact image/document seconds;
   - allocation count;
   - comparison target (pick plus three rejections, when available);
   - gap and overlap totals.
4. Candidate sourcing runs against all allocations in that budget. A partial batch is progress,
   never a usable result.
5. Review may select media only when the usable duration covers the allocation’s complete
   interval. A clip shorter than its interval cannot be silently looped.
6. Census must prove 100% primary coverage before storyboarding. If it reports a deficit, return
   to the exact deficient allocation IDs; do not discover or patch coverage while composing.
7. The exact amount is episode-dependent. A 15-minute episode does not automatically require
   15 minutes of stock video when the locked format deliberately uses evidence documents and
   treated stills, but it always requires 15 minutes of total planned visual coverage. The video
   portion must be fully acquired plus handles before the storyboard can lock.

## 2b. Autonomous segment-level coverage recovery

The system must correct an undersupplied segment immediately after review exposes the deficit:

1. Calculate the deficit for the exact allocation:
   `required interval seconds - approved usable seconds`.
2. Try unused truthful candidates already present in the immutable batch.
3. If the same media type has incomplete provider/pass coverage, finish it before changing type.
4. If one asset cannot cover the interval without looping or an overlong still hold, split the
   allocation at semantic transcript cues and give each sub-segment its own complete coverage.
5. If the original media class is genuinely exhausted, choose the first truthful alternative:
   - proof, package claim, regulation, citation, or exact product fact → source document,
     verified evidence still, label close-up, or credited excerpt;
   - consumer/product context → reviewed contextual video, then a treated contextual still;
   - mechanism, process, comparison, list, ranking, or verdict → designed motion-graphics scene;
   - historical fact → archival document/photo/map, then disclosed reconstruction;
   - atmosphere/transition → reviewed contextual video/still; never counterfeit evidence;
   - generated media → last, only after terminal attested exhaustion.
6. Preserve the same narrative context, timeline, must-show, must-avoid, and evidence intent.
7. Write a new plan revision with `replacesAllocationId`, the old/new media type, exact deficit,
   search exhaustion hashes, replacement rationale, and new segment boundaries.
8. Rerun `media:plan`, candidates, strips, independent review, apply, and census only for the
   changed sourcing keys. Unaffected reviewed assets remain valid.
9. Still replacements must receive a locked treatment. Split again if their hold exceeds the
   active style profile’s maximum; a static still may never be stretched to fill a shortage.
10. Storyboarding remains locked until census reports zero uncovered seconds and every
    replacement is independently reviewed.

This recovery is autonomous. It is not a user stop unless no truthful visual class can support
the claim or the required provider/credential is unavailable.

## 3. Skill loading map

Load the skill before acting at the matching boundary:

| Work boundary | Required skill(s) |
| --- | --- |
| Any video task, resume, diagnosis, preview, or render | `/hyperframes` |
| Source discovery, reuse, BGM, SFX, images, logos, captions, or media operations | `/media-use` |
| Premium long-form architecture and QC | `/premium-video-production` |
| Storyboard and design language | `/hyperframes-creative` |
| Composition authoring | `/hyperframes-core` |
| Scene, card, transition, and motion choreography | `/hyperframes-animation` |
| Seek-safe keyframes, paths, masks, SVG, FLIP, or 3D depth | `/hyperframes-keyframes` |
| Headline or card text motion | `/animate-text` using a named effect ID |
| CLI lint, inspect, snapshot, validate, preview, or render | `/hyperframes-cli` |
| Reusable blocks | `/hyperframes-registry` before hand-authoring an equivalent |
| Documentary invented-visual craft | `/faceless-explainer` and `/motion-graphics` before storyboarding |

`/media-use` is the installed current media skill. Where older master prose says
`/hyperframes-media`, use `/media-use`; do not invent a missing skill or silently skip the
media pass.

## 4. Deterministic episode state machine

Each row is a contract. “Pass” means the command exited successfully and its expected evidence
exists and is current/hash-bound. A failed row does not unlock the next row.

| ID | Stage and owner | Required input | Exact action | Evidence/pass condition | Failure and resume rule | Next trigger |
| --- | --- | --- | --- | --- | --- | --- |
| S00 | Resume arbitration; current agent | doctrine and state files | Read §1, then `npm.cmd run resume` | no duplicate fresh stage; exact next stage identified | Fresh heartbeat: monitor. Stale heartbeat: inspect PID and item checkpoint, then resume only the interrupted command | S01 or first incomplete row |
| S01 | Mode; user chooses, agent records | episode ID | `npm.cmd run mode -- claude+codex --episode EP###` | `build/production_mode.json` matches episode and mode | Never self-reapprove HARDCODED drift; request the user command only when gate integrity proves it is required | S02 |
| S02 | Production preflight; agent | S01 | `npm.cmd run preflight` | all local dependencies, doctrine, credentials, fonts, skills, and architecture checks pass | Fix first-choice route; no fallback. Rerun only after the defect changes | S03 |
| S03 | Intake; agent | final MP3 and script | `npm.cmd run prepare:episode -- EP### --audio "<path>" --script "<path>"` | staged inputs, hashes, episode folders, and intake evidence exist | Correct the source path or intake defect; never substitute another input | S05 |
| S05 | Transcription; agent | staged narration | `npm.cmd run transcribe -- assets/TH_Converted.mp3 --language en --output_dir videos/EP###/build/transcript/` | AssemblyAI word/segment JSON exists and matches narration duration | AssemblyAI key/quota error is a user blocker; no local fallback | S06 |
| S06 | Script/evidence validation; Claude editorial owner, either agent may gate | script, narration, transcript, query example, evidence-source policy | `author-grocery-research-queries` -> `npm.cmd run research:grocery -- --input research/EP###/grocery_queries.json` -> `author-script-evidence` -> `npm.cmd run script:validate -- EP###` | the S06 research chain derives queries without web search, produces grocery evidence, authors only beats/sources/pronunciations from both evidence files with `webSearch:"live"`, and validates placeholder-free cueable claims | Fix the script/research package, then revalidate from the failed step; never fabricate evidence | S07 |
| S07 | Session arsenal briefing; agent | S02-S06 | `npm.cmd run briefing` | current provider, asset, skill, motion, and lesson inventory was read | Refresh stale inputs; never storyboard from remembered inventory | S08 |
| S08 | Provider preflight; agent | registry and credentials | `npm.cmd run media:preflight` | live response-shape-checked provider stamp, valid for 30 minutes | Let built-in retries finish. Refresh only when expired or provider state changes | S09 |
| S09 | Media plan; producer | transcript, script, FORMAT_DNA, style profile | Author schema-v3 `build/media_plan.json`; `npm.cmd run media:plan` | exact duration, gap-free allocations, complete search passes, mustShow/mustAvoid, evidence intent, still treatment | Fix the plan; never unlock generation with placeholder queries | S10 |
| S10 | Owned library inventory; producer | validated plan | `npm.cmd run media:library` | hash-bound inventory for all compatible durable roots | Repair roots/config; episode downloads are not owned library | S11 |
| S11 | Owned library review; independent reviewer | S10 inventory | Inspect all compatible files; write verdicts; `npm.cmd run media:library-review` | separate-run attestation binds plan, inventory, picks, and misses | Correct review records only for affected allocation IDs | S12 |
| S12 | Unified candidates; producer | current plan, library review, fresh S08 | `npm.cmd run history:candidates` | immutable `candidates.json` bound to current plan with every required provider/pass complete | Resume from `assets/history/_review/candidate_progress.json`; completed `__sourcingKey` items are reused. Never restart the batch from zero | S13 |
| S13 | Media shortlist; producer | immutable candidates | Write minimal `shortlist.json` (pick plus at most four genuine comparisons per selected item); `npm.cmd run media:shortlist` | shortlisted candidates are bound to the immutable batch | Replace an over-cap or unsupported candidate before artifact materialization | S14 |
| S14 | Review artifacts; producer | S13 shortlist | `npm.cmd run history:strips` | every shortlisted item has a current preview/contact strip/waveform and intact batch hash | Rerun only for changed or missing review artifacts | S15 |
| S15 | Independent media review; independent reviewer | visible S14 review artifacts | Inspect actual media; write `selections.json` and `review_attestation.json`; `npm.cmd run history:review` | separate-run attestation; multidimensional score floors; mustShow/mustAvoid and rights evidence; truthful misses | Re-review only changed allocation/selection scope; never approve from metadata alone | S16 |
| S16 | Apply selections; producer | attested S15 batch | `npm.cmd run history:apply` | selected files materialized, verified, registered, and provenance preserved | Fix the exact failed pick or source; do not re-review unaffected allocations | S17 |
| S17 | Generated residuals; agent-specific producer and independent reviewer | S16 applied selections and terminal hash-bound misses, if residuals remain | Automatic residual generation: `npm.cmd run image:generate:pollinations`; then `npm.cmd run media:generated-register` and a separate `npm.cmd run media:generated-review` | minimum dimensions, alpha/cutout rules, visible-content QA, prompt/hash/provenance, locked treatment; AI recreations disclosed | Regenerate only the failed residual. Never generate before terminal misses | S18 |
| S18 | Media census; agent | S16 applied selections and S17 generated-media review when needed | `npm.cmd run media:census` | `build/storyboard/media_census.json` is ready and binds every allocation exactly once, gap-free, with media/review hashes | Fix only uncovered or stale allocations | S19 |
| S19 | Music; outer-supervisor author, producer/reviewer split | S18 ready census, transcript, format DNA | Outer agent authors `build/music_plan.json` (episode-level creative decisions constrained by transcript/script structure, FORMAT_DNA, channel framing, and music-plan policy) -> `npm.cmd run music:validate -- build/music_plan.json` -> `npm.cmd run music -- --plan build/music_plan.json` -> separate `npm.cmd run music:review:llm -- --plan build/music_plan.json` -> separate `npm.cmd run music:review -- --plan build/music_plan.json` -> `npm.cmd run music:apply -- --plan build/music_plan.json` | only the validated plan feeds candidate generation; reviewed music is locally materialized, licensed/provenanced, duration-fit, and mix intent is locked | Retry or replace only the failed candidate. Recovery stops at this agent-owned outer-supervisor boundary; it is neither a user stop nor an engine failure. | S20 |
| S20 | SFX; outer-supervisor-generated-plan branch, producer/reviewer split | S18 ready census, transition and beat intents | `npm.cmd run sfx` for sourced candidates; if generation is still required, outer agent authors `build/sfx_generation_plan.json` -> `npm.cmd run sfx:generate -- --plan build/sfx_generation_plan.json` -> separate `npm.cmd run sfx:review:llm -- --manifest assets/audio/sfx/generated_sfx_manifest.json --out assets/audio/sfx/generated_sfx_llm_review.json` -> separate `npm.cmd run sfx:review -- --manifest assets/audio/sfx/generated_sfx_manifest.json --review assets/audio/sfx/generated_sfx_llm_review.json` | only sparse, intentional, attested cues enter the plan; rejected cues remain excluded | Replace/review the exact cue; never add unreviewed sound at render time | S21 |
| S21 | Storyboard revision/final creative cycle; outer-supervisor author and independent reviewer alternate | S18 ready census, S19 music, S20 SFX, briefing, FORMAT_DNA | Outer agent authors `build/storyboard/outer_supervisor_revision.json` -> `npm.cmd run storyboard:cycle -- --submit-revision build/storyboard/outer_supervisor_revision.json`; independently draft/review with `npm.cmd run storyboard:review:llm -- --out build/storyboard/outer_supervisor_review.json` -> separate `npm.cmd run storyboard:cycle -- --submit-review build/storyboard/outer_supervisor_review.json`; repeat for at least three distinct revisions, then `npm.cmd run storyboard:cycle -- --lock` | early reviews contain concrete failures; final review is a clean pass; every census allocation appears exactly once; cycle finalization writes only `build/storyboard_cycle_lock.json` | Revise named findings only. S21 owns cycle-finalization lock only; canonical storyboard lock, compile, geometry, render-input, serialization, and timestamp verification remain S22-only. | S22 |
| S22 | Aggregate storyboard lock/compile/render-input bridge; agent | clean final S21 review | `npm.cmd run storyboard:bridge -- EP###` | one outer journal owns storyboard lock -> compile -> media geometry -> transcript-resolved `render_input.json` -> `data.mjs` serialization -> compile verify -> read-only timestamp verification; `data.mjs` is written once only | Fix the owning storyboard/transcript/media input; never hand-edit `data.mjs` | S23 |
| S23 | Composition generation; agent | aggregate-verified S22 bridge | `npm.cmd run gen` | composition generation reads the verified serialized package and produces the render plan/chapters | Fix the owning composition generator or upstream bridge, then return to its owning stage | S24 |
| S24 | Slice and structural audit; agent | S23 generated chapters | `npm.cmd run slice -- EP###`; `npm.cmd run audit -- videos/EP###/chapters --full` | all structural, sequence, prose, text, layout, content-dupe, CSS-risk, and media gates pass | Fix producing artifact or generator, rerun affected generation/slice, then full audit | S25 |
| S25 | Autonomous guarded assembly; outer-supervisor | S24 audited package | `npm.cmd run run:episode -- EP###` through stage-runner capability | canonical wrapper alone writes hash-bound `build/RUN_SUMMARY.md` and `build/run_summary_identity.json` for its exact assembly run | Bare chapter render/concat and direct wrapper invocation remain refused | S26 |
| S26 | Run-summary routing; deterministic control-plane | S25 hash-bound `build/RUN_SUMMARY.md` and identity | `npm.cmd run run-summary:route -- EP###`; classify only the current S25 result: semantic evidence required → S27; other failed producer → repair that producer → S25; fresh-final PASS → S28 | route binds episode, assembly run, summary and identity hashes, classification, and exact next | Never retry unchanged; repaired producer returns to S25 | S27, repaired producer→S25, or S28 |
| S27 | Semantic frame QA; independent outer-supervisor reviewer | S26 rendered chapters, extracted frames, bound storyboard intents | Independently inspect every current frame, write substantive `semantic_qa_pass.json`, run `npm.cmd run audit:semantic -- EP### --verify`, then automatically return through S25 | 100% current-sheet coverage, zero FAILs, substantive notes and reviewer independence | Fix only affected composition/media/timing source and invalidate dependent work | S25 |
| S28 | Delivery verification; deterministic control-plane | fresh-final S26 route | `npm.cmd run delivery:verify -- EP###` | current final, media/ffprobe, semantic/visual QA, metadata, route, summary identity, and map hashes are bound in `build/delivery_verification.json` | No filename-only or stale-final completion claim | S29 |
| S29 | Delivery finalization; deterministic control-plane | S28 verification | `npm.cmd run delivery:finalize -- EP###` | `build/delivery_complete.json` binds final, QA, metadata, run summary, and execution map | Does not emulate user acceptance | S30 |
| S30 | Project close; deterministic control-plane, non-destructive | S29 completion | `npm.cmd run project:close -- EP###` | `build/project_close.json` records complete status and retained evidence scope | No reset or deletion; two-message reset remains separate user maintenance | Complete |

Snapshot smoke remains supporting inspection within **S24 slice and structural audit**, not a separate state-machine stage: capture chapter-boundary, midpoint, hero, and high-risk-text frames when diagnosing an S24 audit failure, then repair the producing artifact and rerun S24.

## 5. Item-level checkpoints

Long stages must expose a cursor that survives agent and process changes:

| Stage | Authoritative cursor |
| --- | --- |
| Unified candidates | `assets/history/_review/candidate_progress.json`: `producerRunId`, `planSha256`, `totalItems`, `completedItems`, `lastCompletedItem`, `failuresSoFar`, `updatedAt` |
| Whole episode | `build/episode_cursor.json`: stage/run/heartbeat, item cursor, exact remaining allocation IDs, plan hash, and acquisition budget |
| Review artifacts | candidate `reviewEvidence.batchHash` plus intact preview/strip/waveform files |
| Selection review | allocation IDs plus candidate, shortlist, selection, and attestation hashes |
| Apply | history manifest entry and selected file hash per allocation |
| Storyboard | revision number, producer/reviewer run IDs, findings, census hash, and lock hash |
| Assembly | `build/RUN_SUMMARY.md` stage result plus per-chapter verified render evidence |

Atomic output files are replaced only when complete. A partial progress file is authoritative
until the final immutable artifact replaces it.

## 6. Recovery decision tree

1. Fresh heartbeat and live process: do not duplicate; monitor bounded progress.
2. Fresh heartbeat but no process: wait one heartbeat interval, then treat as interrupted.
3. Stale heartbeat and live process:
   - progress file advancing: monitor;
   - no progress and near-zero CPU for many minutes: terminate safely and resume the same stage.
4. Stale heartbeat and no process: resume the exact recorded command.
5. Item checkpoint exists and input hash matches: reuse completed items.
6. Input hash changed: invalidate only items whose sourcing/review/render key changed.
7. Provider 429 or Unsplash rate-limit 403: allow the built-in five-attempt backoff to finish.
8. Credential/provider hard failure: record diagnostics and stop only if the route is required.
9. Gate failure: repair the producing artifact, never weaken the gate to make existing output pass.

## 7. Required handoff record

Before an agent yields, `PIPELINE_STATE.md` must name:

- episode and mode;
- last completed stage, evidence path, and commit;
- active stage, run ID, PID if known, heartbeat, and exact command;
- item cursor (`completed/total`, last completed ID, failures);
- hashes that determine whether cached work remains valid;
- exact next command and the condition under which it should run;
- known rejected assets/cues and why they must not re-enter;
- any genuine user-only blocker.

“Continue,” “finish sourcing,” or “Claude should take over” is not an acceptable next action.

## 8. New-episode isolation

Episode tracking is never inherited by filename coincidence:

1. Complete the two-phase final acceptance/reset for the prior episode.
2. Stage the new MP3/script with `prepare:episode`.
3. Declare production mode for the new `EP###`.
4. Run `node build/tools/refresh_episode_cursor.mjs EP###`.
5. The cursor refuses to run if `production_mode.json`, `media_plan.json`, or
   `candidate_progress.json` belongs to a different episode.
6. The cursor is atomically replaced, never appended. There is one live
   `build/episode_cursor.json`, and its `episode`, plan hash, execution-map hash, run ID, and
   evidence determine validity.
7. Provider caches and the reviewed shared media library may persist across episodes; episode
   plans, candidates, selections, attestations, storyboards, chapters, run summaries, and
   acceptance tokens may not.
8. A stale artifact is quarantined by mismatch and cannot satisfy a new episode gate. Never
   rename an old episode artifact to make it appear current.
