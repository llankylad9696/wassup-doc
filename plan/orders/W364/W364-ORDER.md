Kind: diagnosis
Worker: gpt-6-astra
Title: P00 blocker: no treatment is qualified for titanic-works; write the exact steps and any code fix to qualify them

Write only plan/orders/W270/SCHEMATICS/W364.astra.md (a lane_build schematic for any code/config fix: "Files:" block,
"Acceptance:" `node --test` lines) and your report, which must hold the exact operator commands in order.
Facts (director, 2026-10-04, on the scratch rehearsal .tmp/rehearsal/titanic-works, a clone of ../channels/titanic-works):
- After the W358/W360 release, P00 fails: "essential treatment designed-scene lacks a current qualification"
  (build/tools/lib/p_stage_runtime.mjs essentialRules check). The profile's qualificationRequired essential rules need:
  designed-scene|object-3d, before-after-wipe, animated-bar-chart|chart|stat-callout, count-up|stat-callout,
  globe-corridor|map-locator|map-route (x2), tracked-annotation.
- buildCapabilitySnapshot reports ALL 62 treatments "blocked": loadTreatmentQualifications returns [] because
  build/qualification/treatments/index.json registryHash 2949a98f.. / qualificationInputsHash b792cac6.. no longer
  match current (registry sha 2266ad47.., qih 05afff16..; W358A changed registry hashing, finding 4).
- Even the old receipts were BLOCKED, e.g. designed-scene: "PIXEL_CHECKS_FAILED_OR_MISSING+S27_SEMANTIC_REVIEW_FAILED_OR_MISSING".
- Tools: build/tools/render_treatment_fixture.mjs (GPU HyperFrames fixture render + pixel checks; writes
  .tmp/treatment_fixture_render/summary.json), build/tools/publish_treatment_qualification.mjs
  (--treatment-summary <path> --catalog-summary <path>; where does the catalog summary come from?), semantic review.
Deliver: the exact command sequence that produces CURRENT qualification receipts and index in the channel checkout
(which checkout to run in, inputs, how semantic review runs with free routes only), any code defect that prevents it
(as the schematic), and which essential treatments are expected to PASS. Rules: every HyperFrames render passes --gpu,
no blind render retries, zero paid spend, gates never weakened (do not drop qualificationRequired), no local media library.
End with `W364-DIAGNOSIS-COMPLETE: yes`.
