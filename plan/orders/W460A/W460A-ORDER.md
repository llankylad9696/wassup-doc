# W460A operator UI — snapshot contract, readers, fixtures (Luna implementation)

Kind: implementation
Design: plan/orders/W460/operator_ui.astra.md

Implement exactly section "W460A — snapshot contract, readers, and fixtures" of the design (sections 2-5 data contract).
Files: build/tools/lib/operator_ui_snapshot.mjs, build/schemas/OperatorSnapshotV1.schema.json,
build/tools/fixtures/operator_ui/source_records.fixture.json, build/tools/fixtures/operator_ui/README.md,
build/tools/test_operator_ui_snapshot.mjs (all new; report a collision instead of overwriting).
Acceptance:
- node --check build/tools/lib/operator_ui_snapshot.mjs
- node --test build/tools/test_operator_ui_snapshot.mjs
No commits. Touch no other file.
