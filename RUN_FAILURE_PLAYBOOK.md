# Run failure playbook — current Phase 3.4

This playbook is for Claude, Codex, or another approved agent diagnosing a failed/interrupted production run. It is not a second execution map. `production/EXECUTION_MAP.json`, current schemas/gates, the stage journal, cursor and evidence identities remain authoritative.

For the active Build-1 completion build, Agent.Space Astra (`gpt-6-astra`) is the sole architecture
and important-decision authority. Its route is `https://api.agent.space/v1` with the server-side
`AGENT_SPACE_API_KEY`; each non-deterministic work order must retain the live response/request
identity, route telemetry, exact repository/input hashes, delegation ID and expiry. Luna/Luna-xhigh
workers execute only those bounded state-bound orders. Claude Opus/Sonnet or another discovered
model may give secondary advice only for an Astra-named purpose. Native/local Sol, legacy Sol
orders, and unqualified provider responses cannot authorize a repair, gate bypass or fallback.

Keep the persistent supervisor as the single canonical writer for integration and release. Safe
independent work may continue in isolated worktrees while a dependency is deferred; never globally
sleep, duplicate a fresh owner, or replay an unchanged failure. A repair is complete only when the
current hash-bound evidence and real gate accept it.

## 1. First principles

- Read `build/RUN_SUMMARY.md` for S25/S26 failures; do not start with the raw log unless the summary lacks the evidence needed to diagnose the producer.
- Never retry unchanged failed output.
- Never weaken a gate/validator to make existing output pass.
- Never hand-edit job/cursor/journal/lease/preflight/candidate/review/delivery state to manufacture progress.
- Never duplicate a fresh active stage owner.
- Provider transport/cooldown is not semantic failure.
- A green filename/artifact without current hash/run binding is not completion.

## 2. Normal recovery sequence

1. Run the canonical resume/cursor resolver.
2. Read `build/STAGE_STATUS.md`, `build/episode_cursor.json` and every `contextFiles.requiredNow` path.
3. If a fresh owner/process exists, do not launch another copy.
4. If the owner is stale/dead, let canonical reconciliation recover it; do not clear the journal by hand.
5. If a checkpoint/input identity still matches, resume the smallest incomplete unit.
6. If an input identity changed, invalidate only dependent work.
7. Classify the failure by its actual stage/cause before choosing any retry/recovery route.
8. Persist exact evidence and next action. Repeated identical failure without new evidence must circuit/stop.

## 3. A process appears hung

A long stage is not automatically hung merely because wall-clock time is high.

Check:

- stage-journal heartbeat/current owner;
- recorded PID and real OS liveness;
- item/checkpoint progress;
- provider/defer state;
- actual CPU/network/file progress appropriate to the stage.

If the process is alive and the durable item cursor is advancing, keep it. If the process is dead, use canonical stale-owner reconciliation. If it is alive but provably stalled with no productive progress, terminate only that owning process and resume the exact unit through the normal stage route.

Do not launch a second stage beside it and do not edit the journal to "unlock" it.

## 4. Provider cooldown / outage / quota

Do not globally sleep the pipeline.

- Persist the typed provider/dependency defer and `nextEligibleAt`/equivalent evidence.
- Continue independent ready deterministic/local/provider work.
- Respect provider-specific protocol backoff where required.
- Auth/permission/confirmed-credit failures are not rate-limit retries.
- A shared/network/host failure should not rotate through every credential/provider and create a fallback storm.
- A provider miss is valid only after the current required provider/pass contract actually completed; an outage is not semantic exhaustion.

If no legally qualified alternative route exists and the provider is required, persist a genuine external blocker rather than fabricating a search result.

## 5. Candidate acquisition S12 fails/interrupted

A usable `candidates.json` is published only from a complete valid batch. Partial progress/checkpoints are resumable evidence, not review/census input.

On restart:

- reuse byte-identical completed item records whose current sourcing identity still matches;
- do not delete a valid interrupted checkpoint merely because the batch failed;
- do not restart unchanged completed provider/query work from zero;
- changed plan/sourcing keys invalidate only their dependent items;
- inspect typed failure evidence before opening more provider work.

## 6. S13/S14 failure

S13 and S14 are incremental.

- S13 should recompute only changed candidate/assignment evidence.
- S14 should materialize only changed/missing current review artifacts.
- If a selected/current candidate cannot be materialized because of a technical cap/format/source defect, change only the exact affected candidate or artifact path; do not broaden the whole episode.
- A protected-engine merge does not itself authorize broad S12-S14 replay.

## 7. S15 media-review failure

S15 recovery must remain typed and bounded.

### Assignment conflict

Run deterministic global reconciliation/conflict-core diagnostics first.

1. already-reviewed valid alternative -> solver-only reassignment;
2. materialized unreviewed alternative -> review minimum relieving set;
3. current candidate needs artifact -> exact S14 materialize/review;
4. only if no current candidate can relieve the proven core -> exact sparse acquisition.

If conflict-directed pair review simply moves the bottleneck without reducing the minimum conflict core, stop pair-by-pair recovery and diagnose actual reuse/spacing/duplicate/capacity constraints.

### Action-window/video gap

Keep it temporal/action-scoped. Review the exact current clip/window evidence. Do not collapse it into generic semantic widening.

### Semantic/evidence gap

Classify from actual current evidence:

- reviewed valid alternative;
- materialized unreviewed alternative;
- current-pool candidate needing artifact;
- genuine source/evidence deficit;
- explicitly terminal generation-eligible illustrative residual.

Factual/product/named/source proof does not become an invented card/image merely because review is hard.

### Coverage/provider gap

Complete only the missing current provider/pass scope. Do not confuse provider unavailability with semantic exhaustion.

### Terminal invariant

`PROVISIONAL_SELECTED` is not `FINAL_SELECTED`. S16 remains blocked until the current independent attestation supports a globally valid final assignment. Consumed bounded recovery may not fall through to ordinary adaptive widening. No explicit next frontier means reconcile-or-stop.

## 8. S16-S18 failure

- S16 applies only final attested selections; fix the exact invalid/missing pick without re-reviewing unaffected allocations.
- S17 runs only for explicit terminal-attested generation-eligible residuals. Never manufacture evidence.
- Generated outputs must pass registration, provenance/technical checks and a separate independent review.
- S18 census failures return to the exact uncovered/stale allocation; do not patch coverage while storyboarding.

## 9. S19/S20 audio failure

Music/SFX are plan-driven.

- Owned/silence/zero-generation paths are legitimate and should not open paid generation unnecessarily.
- Replace/review only the failed candidate/cue.
- A generated cue cannot enter final audio without current independent review/provenance/timing evidence.
- Do not blanket the video with generic cues to satisfy a count.

## 10. S21 storyboard failure

S21 is convergence:

- one reviewed revision minimum;
- lock on first clean independent review;
- a failed review requires a changed revision resolving the named findings;
- maximum three reviewed revisions.

Do not make cosmetic metadata/prose changes merely to create another revision hash. Preserve valid census media/timing bindings unless a finding actually requires changing their upstream source.

## 11. S22/S23/S24 build/audit failure

- S22 bridge is deterministic. Missing editorial/source/timing information is fixed at its owning input; never hand-edit `build/data.mjs`.
- S23 renderer executes resolved decisions; do not solve render difficulty by silently changing media/evidence/creative strategy.
- S24 audit failures are fixed at the producing composition/storyboard/media source, then affected generation/slice is rerun and current audit revalidated.

## 12. S25 assembly/render failure

S25 is supervisor-owned and must use the canonical guarded `run:episode` route/capability.

Use current `RUN_SUMMARY.md` plus run identity/provenance to identify the failed producer. Existing slices/chapter renders may be reused only when their current fingerprints/provenance match.

Do not invoke bare concat/render to bypass a failed wrapper and do not treat an old final MP4 as a current result.

## 13. S26/S27 semantic or visual QA failure

S26 routes only the current S25 result.

If S27 is required:

1. use the current extracted review sheet/frame hashes;
2. a separate multimodal reviewer evaluates every required current frame against bound storyboard intent;
3. deterministic verification requires complete current coverage and zero FAILs;
4. diagnose each failure at the actual source: wrong media, wrong timing, composition/layout, treatment, missing disclosure, etc.;
5. repair only affected dependents;
6. return through S25 so current render/QA/final identities are regenerated correctly.

Never stamp repeated/irrelevant frames as pass merely to reach concat/delivery.

## 14. S28-S30 delivery failure

Delivery is hash-bound.

- S28 requires the actual current final MP4 plus current media/ffprobe/audio/semantic/visual/meta/run/map evidence.
- S29 finalizes only current S28 verification.
- S30 closes non-destructively and must not reset/delete evidence.

Optional destructive acceptance/reset is separate user-only maintenance after delivery. Do not conflate it with S30.

## 15. Gate-integrity failure after engine work

Do not edit `build/gate_manifest.json` manually.

If protected committed bytes genuinely changed during a user-authorized build, use only the canonical approval/delegation route. Agent-run delegated re-pin must remain attributed to `agent`, `authority=delegated-by-user`, real delegation ID. Revoke build delegation before ordinary/final production.

If the gate fails without an intentional protected change, investigate unexpected drift rather than approving it.

## 16. Cross-episode/project stale-state failure

Never copy/rename an old episode artifact to satisfy a new one.

Current plan/candidate/review/storyboard/render/delivery evidence must bind the current episode and current execution/input identities. Shared provider caches and reviewed library evidence may persist only where their own identity contracts permit reuse.

## 17. When to stop autonomously

Stop only for a genuine typed boundary such as:

- required external credential/account/provider unavailable with no qualified legal route;
- OS/host permission or resource blocker outside project authority;
- protected policy/engine decision not covered by valid build delegation;
- product/business/creative decision the approved policies cannot safely determine;
- exhausted bounded recovery with no explicit lawful next frontier.

When stopped, report the exact invariant/evidence and the smallest next action. Never report merely "still waiting" or "try again later" when independent useful work remains.
