Kind: design
Worker: gpt-6-astra
Title: Amend W368 so Luna can finish it (scope omissions found by the blocked lane)

Overwrite only plan/orders/W270/SCHEMATICS/W368.astra.md and write your report.
The Luna lane was blocked. Read plan/orders/W368/W368.luna-blocked.md (Luna's report), plan/orders/W368/failures.txt (final
verification), and the draft in .worktrees/W368 (`git -C .worktrees/W368 diff main`). Missing from Files: were
build/schemas/PIndependentReviewSetV1.schema.json (routeEvidence) and the fixture tests the implementation sections
require (test_p07_base_allocation, test_p12_p13_pipeline, test_w365_candidate_recovery, test_w365_delivery_runtime,
test_w358_p00_p03_real, and any other test the change breaks). Also resolve "native Codex output reservation" and
"P12 actual-media review transport is unavailable" (decide exactly; tests must stub transport, no network).
Keep the W368 design. List EVERY file on Files:, give the exact edits, and keep the Acceptance lines complete. End with
`W368-AMEND-COMPLETE: yes`.
