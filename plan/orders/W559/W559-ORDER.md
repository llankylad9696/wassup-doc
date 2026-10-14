# W559 P04 hands P05 only one candidate for 418 of 463 requirements although its demand snapshot counted 4+

Kind: complex

START FROM: current HEAD (68858fb or later: rights fix 80f014b + W557 demand-driven P05 are in).
HISTORY: (read, do not redo) W552/W552B demand-driven P04 (build/tools/lib/p04_demand.mjs demandSnapshot / demandHandoff,
build/tools/p04_discovery.mjs runDemandFrontier lines ~40-102 with the candidateMap merge keyed by edgeKey), W551 batched
checkpoint writes, provider_frontier.mjs recordCandidate / candidateLedgerEntry (one ledger row per candidate edge; a
candidate checkpoint already written for another requirement/page is re-entered at lines ~890-893), shortlistMotionOptions
(keeps up to 8 per requirement), W557 (P05 counts accepted media per requirement), 80f014b reprojectCandidateRights.

Evidence (live EP001, read-only; channel ../channels/titanic-works, run dir
build/runtime/pipeline/EP001/runs/run-v1-4d28f30c783a1918fdd5fea7444cde2c2ec24eac75e91b9772eb8c8def6891b6/discovery):
- demand.json summary met=452 unmet=11; e.g. opp-c0a1396d115d536e1a72bafa have=4 need=4 met=true.
- candidate_ledger.json: 755 rows; 418 of 463 requirements bind exactly ONE distinct candidate (241 youtube, 177 pexels);
  425 requirements have demand `have` greater than their persisted ledger candidates. Only 292 distinct candidates of
  candidates.json's records reach motion_options.json (712 candidate/requirement pairs).
- So P04 stops searching because its snapshot says "enough", but the persisted ledger (and so motion options, P05, P06)
  carries far fewer. Two "enough" views disagree: forbidden (W541 no silent alternate path).

Do:
1. Find exactly where candidate edges counted by demandSnapshot are lost before the persisted candidateLedger /
   discoverMotionOptions (suspects: candidateMap merge key collisions across runFrontier batches, candidate checkpoints
   shared across requirements whose candidateEntry is rebound to the last requirement only, the completedPages filter at
   p04_discovery ~95-97 dropping pages whose queryLedger row was overwritten by a later batch for the same page key, or
   shared-query pages bound to one requirement). Prove it with a read-only reproduction on the live artifacts/checkpoints
   (no network, no writes to the channel).
2. Fix at the root so ONE derivation decides both: the set of (requirement, candidate) edges demandSnapshot counts is
   exactly the set persisted in candidate_ledger and offered to discoverMotionOptions/shortlist. Add an invariant in P04
   (fail closed, typed error) that every requirement's persisted distinct reviewable candidates >= demand `have`.
3. No refetch: the fix must work from the saved page/candidate checkpoints (P04 reruns from cache).
Ownership: build/tools/p04_discovery.mjs, build/tools/lib/p04_demand.mjs (not reviewableCandidate), build/tools/lib/provider_frontier.mjs
(only the candidate-edge/ledger code you prove faulty), new test build/tools/test_p04_handoff_edges.mjs (register in
gate_integrity.mjs like other tests if required), existing tests you must update. Do NOT edit p05_checks.mjs, p05_demand.mjs,
candidate_normalizer.mjs, rights_licenses.mjs. No network. Do NOT run a ship. Do NOT write to the live channel.
Acceptance (run all, report each): node --check on changed files; new test (shared query across 3 requirements, two
runFrontier batches, demand have == persisted distinct candidates per requirement); test_p04_demand.mjs;
test_rights_reprojection.mjs; test_p04_p06_contract.mjs; test_w358_p04_p06_real.mjs; test_p05_demand.mjs;
test_architecture_regressions.mjs; test_rule_registry.mjs; read-only shadow on the live EP001 checkpoints: per-requirement
distinct candidates after the fix (distribution, how many requirements still have 1), and P05 pairs it would produce.
Report: root cause with file:line, files changed, shadow numbers.
