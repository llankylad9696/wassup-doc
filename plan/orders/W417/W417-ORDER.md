Kind: design
Worker: gpt-6-astra
Title: One-shot EP001 readiness: every remaining fail point P00-P13, each with an exact fix, live validation and run order

Write only, inside your worktree: plan/orders/W417/W417.master-plan.md, one exact schematic per independent fix at
plan/orders/W270/SCHEMATICS/W417-<NN>.astra.md (lane_build format: "Files:" block with EVERY file, one per line, ending
at a blank line; "Acceptance:" block of `node --test` lines only), and your report.

User goal (2026-10-07, verbatim): "need you to get the system ready in one shot. See where all the underlying issues that
are stopping video 1 from running are. Give luna the EXACT fixes ... find all fail points and all issues. Hard code it so
it can't happen ever again in any run and then run episode 1." and "find the path of least resistance to get video 1
done and ready and the system fully functional. Genuinley working no blockers in one shot, when installing you can do
live calls to validate and verify and to make sure there are 100% no blockers at all".
This authorizes director-run, zero-cost live calls for qualification and verification. It does not authorize paid spend,
.env edits, secret printing, provider removal, or gate weakening.

Inputs (read; do not redo the work they record):
- plan/orders/EP001-READINESS-SWEEP/intelligence.md (register R1-R14 and roadmap), plan/HANDOFF_CLAUDE.md,
  plan/HANDOFF_CODEX_20261004.md UPDATES 140-149.
- Candidate source: C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/EP001-readiness (dd7b83b + uncommitted
  W393-W413 work; W402 offline 39/39). W383 source: .worktrees/W383 (7a50cfb). Main lacks both. Read only.
- Real channel: C:/Users/munya/Desktop/TQP hyper/channels/titanic-works (read only). Scratch rehearsal:
  .tmp/rehearsal/titanic-works (real EP001 data; last canary: P00 PASS, P01 refused by Luna admission).
- In flight in parallel (do not duplicate; reference as dependencies): W415 (offline lineage migration-root proof,
  then a user approval of the exact manifest), W416 (Codex bounded-response Luna admission for P01/P05/P07/P09/P12).

Produce:
1. A complete, dependency-ordered register of EVERY fail point a real EP001 run would hit from P00 to P13, per stage:
   the exact precondition, file/line evidence, whether it is code, config, missing evidence, or a user input. Include
   items the sweep missed (P01 admission was missed). Mark which already have a fix (W415/W416/frozen orders).
2. For each code/config fail point: the least-resistance correct fix as an exact schematic (W417-NN). Group fixes so
   Luna lanes can run in parallel without file overlap. Prefer porting proven S-system behaviour over new design.
3. For each missing-evidence fail point (provider qualification, P09 audio-only route, P12 actual-media route,
   packaging research, watchthrough): the exact zero-cost director command that produces genuine evidence, live.
   Packaging research must come from real measured competitor data (the director has vidIQ/YouTube data tools).
4. Every user input still needed (e.g. thumbnail images by the NanoBanana prompt rule, lineage approval), batched into
   ONE ask, as early as possible.
5. The integration sequence: candidate commit, merge to main, fast suite, release with real-data rehearsal to P13,
   real adoption, EP001 run. Each step with its exact command and its stop condition.
6. A regression guard per fail class so it cannot recur (rule registry/test), as part of the schematics.
Zero paid spend. Effort high. End with `W417-SCHEMATIC-COMPLETE: yes`.
