Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W387.astra.md

# W387 — strict suite output fixture compatibility repair

Implement exactly the approved one-file mechanical schematic. This is a test-fixture output-format repair within the W383 design clause to update isolated synthetic fixtures while retaining assertions.

The production parser accepts only per-test output rows naming a `.mjs` path; the existing synthetic verifier prints `PASS fixture-${mode}`, creating zero hash-bound output rows. Change that generated fixture output to `PASS build/tools/test_fixture.mjs 1ms` for each successful mode. Keep all production validators and existing assertions unchanged.

Files and Acceptance blocks in the schematic are exhaustive. Run the named acceptance command. Do not make design decisions or change any other file. Do not commit; lane_build performs director-side validation and merge.

