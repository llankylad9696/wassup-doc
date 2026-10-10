# W460C operator UI — static dashboard + integrated verification (Luna implementation)

Kind: implementation
Design: plan/orders/W460/operator_ui.astra.md

W460A/B are merged on main (build/tools/lib/operator_ui_snapshot.mjs, build/tools/operator_ui/server.mjs). Implement
exactly section "W460C — static dashboard and integrated verification" of the design.
Files: build/tools/operator_ui/public/index.html, build/tools/operator_ui/public/app.js,
build/tools/operator_ui/public/style.css, build/tools/test_operator_ui_integration.mjs (all new).
Acceptance:
- node --check build/tools/operator_ui/public/app.js
- node --test --test-isolation=none build/tools/test_operator_ui_integration.mjs
No commits. Touch no other file. Visual check is done by the director.
