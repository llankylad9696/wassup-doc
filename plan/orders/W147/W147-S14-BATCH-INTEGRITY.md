# Work order W147-S14-BATCH-INTEGRITY — S14 must never alter the sealed S12 batch, engine defects must fail S14, and Video 1 needs a supported recovery

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W147`. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. Offline only.

## Authorization
Authority for this lane (director statement, binding over any older packet/AGENTS.md governance text): the director is Claude Opus 5.5 in the user's live session. The user gave full authority to make the engine "work better, faster, more reliably and more predictably across episodes, channels and projects" and to remove bloat. No attestation records are required; the strict-JSON output contract does not apply to lanes. Protected edits authorized; never re-pin gates. Live Video 1 (legacy flow, at S14+) must not be disturbed: prove legacy identities/artifacts unchanged where you touch stage code.


URGENT: live Video 1 is blocked on this. Read-only access to the live channel (..\channels\titanic-works) is allowed for evidence; never write to it. Work on copies.

## Evidence (2026-09-28)
- ../channels/titanic-works/assets/history/_review/candidates.json (146 MB, 235 items, 18,751 candidates) stores batchHash 9dbe685e…; computeBatchHash (build/tools/lib/batch_hash.mjs, unchanged since July) now yields 7cc9213f…. S13 shortlist.json binds 9dbe685e…. Old S14 (engine release a607861, source = git show 6905e04:build/tools/fetch_history_media.mjs) ran 00:14-00:24 on 2026-09-28, passed assertBatch at start (so the hash matched then), and rewrote candidates.json at the end (writeJson at ~line 1758). So S14 mutated at least one field that immutableItemPayload hashes. relevanceDerivationVersion/relevance* and reviewEvidence/reviewSkipped/local* are NOT hashed; find what is.
- 607 of 705 shortlisted candidates carry reviewSkipped "item is not defined" (ReferenceError at fetch_history_media.mjs ~1844, fixed by W144), yet S14 was recorded complete. No candidate has reviewEvidence.
- The supervisor now blocks S15: candidateOutcomeRebindPlan -> "candidate batch hash is stale or tampered" (build/tools/lib/autopilot_supervisor.mjs ~1582).

## Task
1. Find the exact S14 mutation of hashed fields: replay old materializeStrips logic on a small fixture copy (or instrument with a Proxy / deep-freeze of the immutable payload fields) and identify every write to a hashed field. Fix current code so S14 (and S13/S15) can never mutate hashed batch fields (deep-freeze or clone-before-annotate); regression test proving the batch hash is identical before and after a full materialize run.
2. Engine defects must fail the stage: a ReferenceError/TypeError/SyntaxError (or any non-provider error) during per-candidate materialization fails S14 with a typed engine-defect classification instead of being recorded as reviewSkipped. Provider/content errors (download too large, wrong content type) remain per-candidate skips. Test.
3. Supported recovery for Video 1 (no hand edits): a versioned migration tool (e.g. build/tools/repair_candidate_batch_integrity.mjs, npm-script wrapped per repo rules) that (a) proves the only differences from a valid S12 batch are the identified S14 mutations by reversing them deterministically and checking the reversed payload hashes to the stored batchHash 9dbe685e…, (b) writes the restored candidates.json atomically with a receipt (before/after hashes, reversal rule, run id) under build/runtime/, and (c) clears the invalid S14 per-candidate skip annotations so S14 re-runs cleanly. If reversal cannot reproduce 9dbe685e… exactly, stop and report the exact differing fields/items instead (do not re-stamp the hash).
4. Prove the tool on a copy of Video 1's files (copy the channel's candidates.json, shortlist.json, build/media_plan.json into a temp dir). Report whether the reversed hash equals 9dbe685e….
5. Ledger rows + rule-registry rows.

## Acceptance
Focused tests; node --check; `npm.cmd run test:affected -- --base HEAD`; architecture, rule registry, execution blueprint, undefined-identifier scan.

## Final message (<200 words)
The mutated field(s) and where; the fix; whether reversal reproduces 9dbe685e…; the exact command to run the recovery on the live channel.
