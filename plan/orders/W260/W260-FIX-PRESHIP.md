Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W306/W306-DESIGN.astra.md
Title: W260 branch: fix preship failures per the Astra decision spec

Work in this worktree (branch with commit 2475aac, the W260 integration of 16 held patches). Implement exactly the
"Luna lane decision spec" in plan/orders/W306/W306-DESIGN.astra.md (copy in this worktree at the same path, or read it from
the main checkout path C:/Users/munya/Desktop/TQP hyper/Wassup Doc/plan/orders/W306/W306-DESIGN.astra.md).
Hard rules: never weaken a gate, never make reuse identity accept missing files, never revert W253A.
Where the spec says "inspect"/"locate", do it and record the evidence; if the evidence contradicts the spec, stop and
report the contradiction instead of choosing a different design.
Child-process suites fail with spawn EPERM in this sandbox; run direct node test files and list the rest for the director.
Commit your changes on this branch with a clear message. End the report with `W260FIX-READY-TO-SHIP: yes|no`.
