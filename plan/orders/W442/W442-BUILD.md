Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W442.astra.md

Implement order W442 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W442.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W442/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W442-READY-TO-SHIP: yes|no`.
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
# W442 order - sub-beat shot splitting in P03 (director, 2026-10-08)

Why: credited fair-use excerpts are capped at 6000 ms per requirement (W437 rule 5 / decision D8). P03 emits one base
requirement per narrated beat and that requirement's presentation interval runs to the next beat; real EP001 beats
average about 24.8 s (50 beats, 1241.8 s), so no base beat can ever use a fair-use excerpt. W437 amendment A2 (decision
D13) defers the fix to this order. Rule 5 itself stays unchanged.

Director decision: P03 splits every base beat that is longer than the channel's measured shot length into word-snapped
sub-beat shots whose lengths follow the MEASURED channel pacing (the P00-frozen channel standards metrics
`visual.shotLengthSec.<section>`, competitor detector measurements W49, never invented numbers). Each shot is its own
base requirement, so rule 5 applies to the shot span. Downstream P04-P12 consume the extra requirements: P07 allocates
one row per shot (rows of one beat share the beatId), the render graph emits one visual node per shot, and every
beatId-keyed join that assumed one allocation row per beat becomes allocation-unit aware.

Scope and exact design: plan/orders/W270/SCHEMATICS/W442.astra.md (written by the Claude architect on HEAD 6f6714a).
Sequencing: dispatch only after W437, W439 and W441 are merged (W442 edits files they own and builds on their APIs).
Luna makes no design decisions; every name, rule, message and test comes from the schematic.
