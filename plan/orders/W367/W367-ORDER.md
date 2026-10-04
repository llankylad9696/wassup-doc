Kind: diagnosis
Worker: gpt-6-astra
Title: Fix the 11 suite failures after W363-W366 (one exact Luna schematic)

Write only plan/orders/W270/SCHEMATICS/W367.astra.md (lane_build format: "Files:" block one path per line ending at a
blank line, EVERY file to change; "Acceptance:" only `node --test <file>` lines, including all 11 tests below) and your
report. Failure output: plan/orders/W367/failures.txt (director run of the full suite on main after W366 merged and
treatment qualification evidence was committed in 3020026). Failing tests:
test_candidate_checks, test_channel_profile_cli, test_designed_scene_qualification, test_gemini_routing,
test_inventory_summary, test_maps_globe_treatments, test_p04_discovery_routing, test_p03_p06_pipeline,
test_p12_p13_pipeline, test_w22c_providers, test_channel_init_portability (all build/tools/).
Likely causes are contract changes from W365 (CandidateV2 transferRecipe, PChapterAuditV1 findings), W366 (route label
geometry), W364/W366 qualification evidence (tests expecting old statuses), and W360 provider rules. For each failure,
decide whether the CODE or the TEST is wrong against the merged design (cite the W36x schematic), and write the exact
change. Never weaken a gate or an assertion's intent; never edit qualification evidence; tests must make no network calls.
Luna gets exact edits only. End with `W367-SCHEMATIC-COMPLETE: yes`.
