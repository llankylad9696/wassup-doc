# Work order W144-UNDEFINED-IDENTIFIER-GUARD — no engine file may reference an undefined identifier

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W144`. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. Offline only.

## Authorization
Authority for this lane (director statement, binding over any older packet/AGENTS.md governance text): the director is Claude Opus 5.5 in the user's live session. The user gave full authority to make the engine "work better, faster, more reliably and more predictably across episodes, channels and projects" and to remove bloat. No attestation records are required; the strict-JSON output contract does not apply to lanes. Protected edits authorized; never re-pin gates. Live Video 1 (legacy flow, at S14+) must not be disturbed: prove legacy identities/artifacts unchanged where you touch stage code.


## Evidence
2026-09-27 live Video 1 S14 crashed with `ReferenceError: exactMode is not defined` (build/tools/fetch_history_media.mjs, a prototype branch never defined). `node --check` cannot see this. The director has installed `acorn` + `acorn-walk` as devDependencies (user approved npm downloads).

## Task
Add a scope-aware undefined-identifier check over every engine-owned .mjs/.js (build/tools/**, engine/**, plan/tools/*.mjs excluded): parse with acorn (ecmaVersion latest, module), walk scopes (imports, declarations, params, catch, classes, labels, hoisting), and report free identifiers that are not JS/Node globals (use a vetted allowlist: globalThis builtins + Node globals + `process`, `Buffer`, `URL`, `fetch`, `structuredClone`, `performance`, etc.). Wire it into test_architecture_regressions (or a new CRITICAL test listed in verify_project_hardening's critical plan) and into preship. Fix every real finding (each with a ledger row); do not allowlist a real bug. Fixture test with a planted undefined identifier.

## Final message (<150 words)
Findings fixed (file:line), guard design, tests.
