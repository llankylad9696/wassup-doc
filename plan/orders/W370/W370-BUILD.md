Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W370.astra.md

Implement order W370 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W370.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W370/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W370-READY-TO-SHIP: yes|no`.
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
Title: Qualify the installed Codex CLI for Luna output reservation (P01 "output-budget-rejected:unqualified")

Write only plan/orders/W270/SCHEMATICS/W370.astra.md (lane_build format: "Files:" block with EVERY file; "Acceptance:" only
`node --test` lines) and your report, which holds any director/operator commands in order.
Fact (scratch rehearsal on EP001 real data after W369 merged, 2026-10-05 08:56): P00 passes; P01 fails
"output-budget-rejected:unqualified". build/tools/lib/codex_admission_catalogue.mjs has QUALIFIED_CODEX_CLI_PROFILES = []
("No installed launcher/profile has version-bound evidence for measurement and reservation"), so
p_codex_admission_services refuses NATIVE_RESERVATION_UNQUALIFIED. See codex_native_request.mjs (inspectCodexProfile,
assembleCodexArgv: reservation via a CLI flag or `-c <name>=<tokens>`), the launcher resolver (resolveCodexLauncher in
autopilot_supervisor.mjs; build/runtime/tools/codex-cli) and plan/orders/W369/W369.design.md.
Decide exactly, with evidence from the installed CLI (version, `codex exec --help`, config keys it honours, a live
zero-cost probe on the Codex subscription that shows the output cap is enforced) or the official Codex CLI docs:
1. The profile entry (launcher version and hash, reservationControl and mapping, measurement method, limits, validUntil,
   qualificationHash) and how it is produced and refreshed by a tool (a qualify script, not a hand edit).
2. If the CLI cannot enforce a native output cap, the fail-closed alternative that still satisfies the output-budget
   contract (e.g. a bounded response contract plus a post-validation that rejects truncation), without weakening any gate.
Zero paid spend; offline tests; the live probe only as a director command. End with `W370-SCHEMATIC-COMPLETE: yes`.
