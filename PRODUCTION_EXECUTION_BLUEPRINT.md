# Production execution blueprint

`production/EXECUTION_MAP.json` is the machine authority for the fourteen production stages, prerequisites, package routes, evidence paths, gates, recovery units, and supervisor ownership. The map is schema v4 (`p00-p13-v1`). The persistent supervisor is the only production dispatcher: `npm.cmd run autopilot -- --watch`. Individual `pNN` routes are guarded stage entrypoints, not a hand-operated episode workflow.

## Production lifecycle

| Stage | Name | Depends on | Purpose and boundary |
| --- | --- | --- | --- |
| P00 | bind-qualify | — | Binds the claimed job, retained inputs, approved profile, capability snapshot, policy, and immutable run identity. |
| P01 | retained-script-evidence | P00 | Adapts the retained script and evidence without rewriting narration or prose. |
| P02 | narration-word-alignment | P01 | Validates retained transcript/audio and produces current word alignment; phoneme alignment is not used. |
| P03 | requirements | P02 | Derives complete primary visual requirements and treatment opportunities from script context and word timing; every qualified treatment that fits an opportunity's data and context is a candidate. |
| P04 | discovery | P03 | Searches eligible providers, persists resumable pages plus full normalized candidate records, and resolves routed data values (coordinates) from the data source registry. |
| P05 | candidate-checks | P04 | Checks rights, technical suitability, relevance, and bounded observations for each candidate and requirement. |
| P06 | inventory-gate | P05 | Builds base/signature/data/overlay coverage and performs bounded resource recovery for essential gaps. |
| P07 | allocation-overlays | P06 | Ranks fitting treatments per beat (fit, channel style, novelty, seeded exploration), then makes and independently reviews word-timed base allocations and tracked overlays from the ranked shortlist. |
| P08 | selected-gap-closure | P07 | Materializes selected assets, resolves optional gaps, and verifies current source rights and coverage. |
| P09 | audio-plan | P08 | Selects reviewed music/SFX options and builds word-timed cue plans or policy-approved silence. |
| P10 | lock-compile | P09 | Locks decisions, walks the recorded ranked fallback chain for treatments that fail validation, validates asset closure, compiles the render graph, records treatment usage, and serializes chapter inputs. |
| P11 | render-chapters | P10 | Emits graph-native chapter compositions, audits them, and renders with GPU. |
| P12 | qa-assembly-delivery | P11 | Independently reviews chapter/final media, performs guarded local assembly, and verifies delivery artifacts. |
| P13 | finalize-close | P12 | Finalizes from current verification, purges declared transient media, records tombstones, and closes the job. |

All stages run sequentially under a single episode-mutation lease. Every completed stage has an immutable receipt, artifact manifests, work-unit keys, and an independently rerun gate. A defer or failure has a typed result and no completion receipt. Resume validates current bytes and gates before reusing work. P13 recovery validates retained evidence and purge tombstones without recreating intentionally removed media.

## Retained-input boundary

P00 freezes the approved profile, policies, route eligibility, and retained episode inputs into the current run. P01 adapts existing script/evidence and P02 validates the retained transcript/audio into word alignment. Neither stage regenerates narration in place: on narration/script mismatches P02 may re-read only the affected paragraphs through AI33 in the channel's locked user-selected voice, re-verify with the independent transcript diff, and publish the result as a new job input revision that the P supervisor adopts through a validated retained-input binding (W451B/W451C; DECISIONS rows Render QA (W446), W451 follow-ups). Legacy S-stage records may be read only by their explicit adapters; they do not count as P receipts or bypass P00-P02 validation. A legacy active job requires the explicit migration route and is never silently adopted by the watcher.

Engine adoption mid-episode keeps the run (W454B1, DECISIONS "Reuse everywhere"): when only the engine commit differs from the P00 freeze, the supervisor rebinds the run and reopens only stages whose recorded engine inputs changed (earlier stages stay valid); any other freeze difference or an unrecorded/uncertain input re-freezes as before. Reopened state is archived under the run, never deleted.

Stage dependencies are content-bound on active resume (W454B2): a receipt records the predecessor's receiptHash plus a contentIdentity over its output roles and hashes. If a valid predecessor is re-run and produces identical outputs, the next stage stays reusable; changed outputs, or an invalid predecessor, make it stale. Receipts without contentIdentity fall back to exact receiptHash comparison, and closed-run P13 recovery still requires the exact P12 receiptHash. B2 does not restore archived stages across an engine adoption.

Fetched and generated episode bytes are transient run assets. The durable media library contains metadata, hashes, rights evidence, and re-fetch recipes only. P13 retains the delivered final MP4 and small JSON evidence, purges declared candidates/previews/strips/selected media/audio stems/chapter renders/transient upload masters, and records actual purge evidence. It does not publish or upload to a platform.

## Operator route

Use the channel supervisor for normal production and `npm.cmd run autopilot:status` for readiness. `npm.cmd run resume` reports the next P boundary; it does not dispatch providers or stages. `engine:run` validates current P evidence and refuses production mode. Production readiness remains `NOT_YET_PROVEN` until a real retained-input canary and a complete real episode satisfy the registry criteria.
