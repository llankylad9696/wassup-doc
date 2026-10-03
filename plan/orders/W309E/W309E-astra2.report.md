Implemented the P-map detection and fixture updates.

- Legacy maps no longer reach P validation or get misclassified.
- Malformed P-shaped maps fail closed.
- P startup fixture uses a valid P00–P13 map and verifies shell-free npm transport.
- Syntax and companion tests pass:
  - `test_production_routing`
  - `test_recovery_resume`
  - `test_architecture_regressions`
  - workflow resume integration

`test_autopilot_supervisor.mjs` is blocked by sandbox denial of its fixture `git init` (`status: null`). No commit made.

W309E-READY-TO-SHIP: no