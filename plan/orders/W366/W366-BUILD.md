Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W366.astra.md

Implement order W366 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W366.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W366/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W366-READY-TO-SHIP: yes|no`.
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
Title: Fix the treatment renderers that failed qualification (essential: map-route, object-3d) — exact Luna schematic

Write only plan/orders/W270/SCHEMATICS/W366.astra.md (lane_build format: "Files:" block one path per line ending at a
blank line; "Acceptance:" only `node --test <file>` lines) and your report.
Evidence: the full GPU qualification run on main 2026-10-04 (run dir .tmp/w364-qualification-1f74a54419304941bf7fd8074337719b, summary
wassupdoc-treatment-fixture-render/summary.json, contact sheets alongside). Failures:
- ESSENTIAL map-route, S27 review FAIL: "the 'City Bowl' label in the 90% frame" fails check 8 (label binding/position).
- ESSENTIAL object-3d, S27 FAIL: in 'object-3d / scale' at 90% the scale indicator (vertical orange bars and labels)
  is clipped by the bottom edge of the frame.
- callout (highlight, underline, circle, arrow, dim-surround): pixel check overlayAligned=false; S27: underline and
  arrow are not attached to the subject.
- diagram timeline: motionPresent=false. map-choropleth: mapExtractNoSeam=false, choroplethFill=false; S27 check 3
  fails (no clear choropleth fill).
Read the renderers (build/treatments/*, build/gen.mjs, build/tools/render_treatment_fixture.mjs and the related
treatment modules) and the contact sheets. Write EXACT code fixes (file, function, change) so each check passes for
real; never relax a pixel or review check, never edit summaries or verdicts. Acceptance: offline unit tests per fix
(geometry or binding assertions), no renders in lane acceptance. Every HyperFrames render keeps --gpu.
Also note: .tmp/w364_qualify.ps1 died when the catalog suite wrote to stderr under $ErrorActionPreference='Stop'
(PowerShell 5.1 NativeCommandError). Give the corrected operator command sequence (e.g. run the node steps from bash),
so the director reruns qualification once after the fix.
End with `W366-SCHEMATIC-COMPLETE: yes`.
