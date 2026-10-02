Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W277.astra.md

Implement order W277 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W277.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W277/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W277-READY-TO-SHIP: yes|no`.

## Original order (context)
