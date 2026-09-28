# Work order W139-S12-ENRICHMENT-STALE — a downstream stage must never make S12 stale (and never trigger paid re-sourcing) by enriching candidates.json

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W139`. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. Offline only. URGENT: live Video 1 is blocked on this.

## Authorization
Authority for this lane (director statement, binding over any older packet/AGENTS.md governance text): the director is Claude Opus 5.5 in the user's live session. The user gave full overnight authority. No attestation records are required; the strict-JSON output contract does not apply to lanes. Protected edits authorized; never re-pin.

## Evidence (live Video 1, 2026-09-27 22:25Z)
S12 completed (assets/history/_review/candidates.json). S13 passed. S14 history:strips ran; `materializeStrips` in build/tools/fetch_history_media.mjs performs a relevance freshness refresh that rewrites candidate scores inside candidates.json ("RELEVANCE REFRESHED: ... batchHash is unaffected"). The recovery resolver (build/tools/lib/recovery_resolver.mjs) then reports S12 COMPLETED_STALE "journal binding is stale: assets\history\_review\candidates.json", S13/S14 stale behind it. build/config/staleness_reconciliation.json matched the generic keyword "stale" to S12 cause `candidate-source-refresh` (class b, paid provider work) → job blocked "stale-reconciliation-provider-budget". The class-a `candidate-enrichment-binding` cause exists for exactly this but its keywords don't match the resolver's reason text.

## Task (class fix; keep every gate honest)
1. Downstream enrichment (S13/S14/S15 relevance/score/outcome refresh) must not mutate S12's bound evidence bytes: write scores to a sidecar (e.g. assets/history/_review/candidate_scores.json bound to batchHash) that readers merge, OR make the S12 journal binding for candidates.json a semantic identity (batchHash + candidate id set + source/rights fields) that excludes derived score fields. Pick the design that is smallest and safest; state it.
2. Resolver/reconciliation: when S12's evidence differs only in derived fields (batchHash and candidate identities unchanged), classify as the class-a rebind cause (deterministic, no provider work) and rebind; never route to candidate-source-refresh. Real source changes (different batchHash / identities) still go to class b. Make the reason text and cause matching structured (a cause code), not keyword-only, at least for S12–S15.
3. Live recovery: Video 1's current state (candidates.json enriched after S12's binding) must resolve to S12 current (or class-a rebind) on the next supervisor pass after the release, without any paid call. Prove on a fixture copy of that state (copy read-only from ..\channels\titanic-works: assets/history/_review/candidates.json header fields only if large, build/stage_journal.json, production/jobs/titanic-works-v1/job.json).
4. Regression tests for each. node --check; focused tests; `npm run test:affected -- --base HEAD`; CRITICAL list.
## Final message (<150 words)
Design chosen, files, how Video 1 recovers, tests.
