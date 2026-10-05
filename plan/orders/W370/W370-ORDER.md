Kind: design
Worker: gpt-6-astra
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
