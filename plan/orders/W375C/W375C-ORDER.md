# W375C: factual readiness inventory
Kind: facts
Worker: gpt-6-luna
max_output_tokens: 5000
final_response_reserve_tokens: 1750

Files:
plan/orders/W375C/W375C.inventory.json
plan/orders/W375C/W375C.inventory.md

You are the ALREADY-DISPATCHED receiving worker. Perform this audit directly in your assigned worktree; NEVER invoke lane_build, lane.sh, lane_retry, another agent or another dispatch. No fixes, design proposals, policy decisions or implementation edits. Write only Files. User requires a comprehensive factual P00-P13 readiness audit before further canaries.

Assigned boundaries: intake-migration, identity-packet-lease, supervisor-watch-dispatch, recovery-checkpoint-retry, release-adoption, scratch-overlay-canary, terminal-close-purge, prior-failure-regressions.
Audit all eight named boundaries across P00-P13: intake/migration and retained input identity; effective packet, live HEAD, ownership and leases; supervisor watch/dispatch and stage graph; defer/cooldown versus semantic failure, retry limits and checkpoint invalidation/reuse; release input hashing/sync/adoption; scratch overlay provenance and canary stop behavior; terminal state/cleanup and stale-state sweep; existing coverage for prior failures. Read plan/tools/lane.sh, lane_build.sh, ship_release.sh, ship_rehearsal.sh, watch_job.sh and their helper imports as facts only. Map every W358-W374 failure relevant to production/tooling to current code and existing named regression evidence, including W365 S-runtime invariants. Compare main/channel/scratch configuration and source identities without changing them; report stale/divergent/unavailable evidence explicitly. Enumerate prerequisite checks omitted by current readiness/preflight paths; do not design replacements.

## Evidence and permissions
Director seed to verify, not assume: watch_job.sh may select the first listed job, parse only S-stage next/cursor values, and recognize failed but not successful P13 termination. Cite actual lines and callers; inspect job-selection ambiguity and all terminal branches. Repository-owned prior Claude orders/logs and existing channel metadata are expressly readable; credential files and .env remain excluded.
Read startup contract and summarize effective packet identity/current order only, not archived packet history. Base requested by director: main 8d6ac33db5b4ea47a9fc62675cbccae10047a838; record actual audited commit/worktree and any difference. Read production/EXECUTION_MAP.json, production contracts, current source/schema/config and relevant imports. Read plan/HANDOFF_CODEX_20261004.md updates 12-19, plan/orders/W365/W365.inventory.md and relevant W358A-F/W360-W374 orders, schematics, reports and logs. Verify historical claims against current code; history is neither current runtime state nor proof of a successful episode. Map applicable W365 row IDs and surviving proven S-system invariants, including explicitly replaced mechanisms; do not reintroduce S stages.

Read-only additional roots, using absolute paths:
- C:/Users/munya/Desktop/TQP hyper/Wassup Doc
- C:/Users/munya/Desktop/TQP hyper/channels/titanic-works
- C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.tmp/rehearsal/titanic-works
- C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.tmp/audit/titanic-works
Read retained JSON/text inputs, evidence, configuration and source as needed. Inspect large artifacts by bounded structural extraction, not full dumps. Missing roots/artifacts are unknowns, never inferred success. Do not read .env, credentials or secret stores; redact secrets incidentally encountered. No writes in those additional roots (the two allowed reports belong only to your assigned worktree). No provider/network/model calls, production/autopilot/resume/release/adoption/render/purge commands, process changes, git checkout/reset/commit/push or tests. Existing test source and saved results are read-only evidence. No fresh tests in this facts order.

## Exact inventory contract
JSON root: {schemaVersion:1,orderId,auditedIdentity:{root,head,branch,packetHead,packetNextHead,dirtyPaths,observedAt},assignedBoundaries:[...],boundaries:[...],findings:[...],unknowns:[...],coverage:{complete,missingBoundaryIds},report:{model,effort,usage,protocol,requestId,responseId}}. Use "unavailable" for inaccessible model/effort/usage/IDs; never invent telemetry.

Every boundary row requires {id,status,producers,consumers,contracts,requests,prerequisites,failuresAndRecovery,tests,history,findingIds,unknownIds}. Status is inspected-no-discrepancy, discrepancy, or uncertain. Include EVERY assigned boundary even with no findings; add sub-boundary rows for distinct artifact/request interfaces. Empty arrays require a reason in that row. Each producer/consumer entry names symbol and source citation. Contracts enumerate artifact role/path pattern, fields actually exchanged (required/optional, exact enums relevant to admission/identity), schema path and gate/validator symbol, manifest/receipt/hash bindings and any shape mismatch. Requests enumerate task, configured model/provider/transport, modality (text/image/audio/video/session), admission class/evidence, budget/timeout and caller-supplied service prerequisites; mark no-model boundaries explicitly. Prerequisites identify source, frozen/live binding, evidence availability and whether currently checked. FailuresAndRecovery identifies actual typed error, retry/defer/stop behavior, persisted state and reuse/invalidation conditions.

Tests entries require exact existing test path, named case or assertion location, covered boundary, fixture/mock/retained-real classification, recorded command/result/evidence path if present, and executionStatus:"not-run-in-this-audit". Absence of a saved result is unknown, not PASS. History entries cite order/commit/W365 row and current invariant evidence.

Citations are {root,path,lineStart,lineEnd,symbol,sha256}; line numbers must be verified, sha256 may be unavailable with reason. Use line citations for text/code and JSON pointer plus file hash for large JSON structural facts. Every asserted discrepancy requires at least producer and consumer/contract evidence where applicable, concrete trigger, observed behavior, expected contract source, affected boundary IDs, and certainty:"confirmed" or "suspected". Do not include fixes or recommendations. Unknowns require exact missing evidence and affected IDs. Distinguish code inconsistency, missing prerequisite, unavailable runtime evidence and absent regression coverage; no asserted real-run success from static inspection.

Markdown mirrors JSON with complete boundary coverage table, concise findings, unknowns and evidence index. Avoid duplicate historical narrative.

Acceptance:
- Parse inventory JSON using JSON.parse in a read-only Node command; report command/result.
- Check all assigned boundary IDs exist exactly once as primary rows, with additional sub-boundaries uniquely identified; report missing/uncertain coverage truthfully.
- Check every finding resolves its citations and every referenced finding/unknown ID exists.
- No source/config/runtime writes; only the two Files outputs.
Final compact JSON: completion, actual model/effort/usage or unavailable, changedPaths, acceptance outcomes, evidence hashes, blockers, nextAction:"director integrates factual audit; no repair or canary dispatched". Reserve at least 1750 tokens for final.
