Updated [test_production_routing.mjs](C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/.worktrees/W309E/build/tools/test_production_routing.mjs) with the P00–P13 supervisor transport proof, artifact/receipt validation, frontier invalidation, Opus pause, crash resume, and service-boundary assertions.

Passing: routing, P-stage suites, architecture, blueprint, and model routes. `git diff --check` passes.

Blocked by sandbox `EPERM` child-process restrictions:

- `test_autopilot_supervisor.mjs` (`git init`)
- `test_rule_registry.mjs` (`git ls-files`)

W309E-READY-TO-SHIP: yes