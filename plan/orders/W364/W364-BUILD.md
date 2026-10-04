Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W364.astra.md

Implement order W364 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W364.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W364/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W364-READY-TO-SHIP: yes|no`.
Repo governance (failed W305/W285 before): every NEW build/config/*.json and every new test named by a package
script must be registered in exactly one tier in build/tools/lib/gate_integrity.mjs, and every new config file needs
a configCoverage entry plus a config-governance-<name> rule in build/config/rule_registry.json (copy the shape of
config-governance-supervisor-side-lane; its validator enforcement must point at the module that reads the file).
NEW tests you write use the fixture-episode helpers (build/tools/lib/fixture_episode.mjs), never a literal EP### id;
never rewrite identities in existing tests.
STRICT SCOPE: change ONLY the files listed on the schematic Files: lines; any other changed file fails verification.
Do not change test expectations, fixtures, pinned hashes, assertions, package scripts, routes or docs unless the
schematic names that exact change. Do not tidy or "improve" anything else. Follow the instructions literally.

## Original order (context)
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
