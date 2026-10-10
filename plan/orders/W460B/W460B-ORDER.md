# W460B operator UI — localhost server + operator docs (Luna implementation)

Kind: implementation
Design: plan/orders/W460/operator_ui.astra.md

Implement exactly section "W460B — localhost server and operator instructions" of the design. Runs in parallel with W460A:
use only the DTO contract in design section 4 through the injected readSnapshot (tests use an injected fixture DTO);
default readSnapshot imports build/tools/lib/operator_ui_snapshot.mjs lazily (dynamic import inside the handler) so tests
pass before W460A merges.
Files: build/tools/operator_ui/server.mjs, build/tools/test_operator_ui_server.mjs, docs/OPERATOR_UI.md (all new).
Acceptance:
- node --check build/tools/operator_ui/server.mjs
- node --test build/tools/test_operator_ui_server.mjs
No commits. Touch no other file.
