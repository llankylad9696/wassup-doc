# W624 (W623 part 2): EP001 P06-P13 rehearsal on a FRESH contained copy (current P00-P03 chain), fix what breaks downstream

Kind: diagnosis

START FROM: HEAD (W623 part 1 d6fb569 + W604 9eaa06d are integrated). Read plan/orders/W623/W623-REPORT.md first and reuse
plan/tools/rehearse_ep001_downstream.mjs (its git-ref, long-path, snapshot-binding and transcript fixes are in).
HISTORY: (read, do not redo) Part 1 stopped at P06 STALE_CHECKPOINT because it seeded from an archived P00 freeze whose provider
contract/registry hashes no longer match the live channel - the guard is correct. Part 1 fixed two P06 defects (routed data source
only for routed kinds; qualification read only for resolved recovery). Live EP001 now has a CURRENT P00-P03 chain under the adopted
engine 27602c0 and current provider files (P03 completed on run-v1-ff3d1146...).
DESIGN CHANGE (director, decided; user 2026-10-16 verbatim: "isn't it supposed to be see all media available and approved first
then select where each thing goes in the storyboard along with all other things like maps 3d elements etc then when that is done see
what gaps remain, fill those gaps in the cascade of most relevant etc until all gaps are filled"). Today a single uncovered REQUIRED
opportunity stops the run at P06 (lib/inventory_summary.mjs validateInventoryGate "required ... remain uncovered" / terminalGap;
p_gap_recovery.mjs COVERAGE_BLOCK "semantic recovery exceeded or skipped its per requirement/context bound"; p07_base_allocation.mjs
"inventory has terminal gaps; allocation is blocked"; p08_gap_resolution.mjs refuses to omit non-optional requirements), so the
W512 P08 fallback ladder (literal -> location -> era archives -> stock -> map/data -> generated mood-only <=5%) never sees required
gaps. EP001 hit exactly this on 2026-10-16 morning. Build:
 0a. P06: after its bounded recovery, a still-uncovered required opportunity that has a ladder (a visual plan with queries for at
     least one rung) is LADDER_PENDING, not terminal. terminalGap keeps only opportunities no rung can serve (no visual plan/queries,
     or a rights/integrity defect). A recovery that exceeds its bound marks the opportunity LADDER_PENDING instead of throwing.
     The P06 gate passes with LADDER_PENDING rows listed in its outputs (schema + gate updated; recomputation identity unchanged).
 0b. P07: allocates every beat it can from the approved inventory (storyboard first: media, maps, charts, 3D); each LADDER_PENDING
     required opportunity becomes an explicit gap slot (word-timed, with its requirement) handed to P08 - never filled by P07 with
     unapproved media.
 0c. P08: walks the ladder for required gap slots exactly as for optional ones, every candidate through the P05 pair checks (no
     unjudged media can be placed - wrong media must never reach the video). Generated stays mood/representative only, <= 5%. A
     required slot whose ladder is exhausted is the ONLY coverage stop: COVERAGE_BLOCK at P08 naming the slot, its rungs and their
     rejection reasons.
 0d. Tests for each of 0a-0c (fixture: one required gap filled at the location rung; one exhausted -> P08 COVERAGE_BLOCK; one
     literal claim shot never filled by generated); rule_registry row "required-gaps-flow-to-ladder"; DECISIONS-ready one-line
     summary in your report.
Then rehearse with it (items 1-5; in step 2 leave ~10% of required opportunities WITHOUT a synthetic accept so P07/P08 exercise
real gap slots and the ladder against recorded provider responses).
Do:
1. Take a fresh contained copy of ../channels/titanic-works NOW (never write the live channel, pointer, leases, bridge or runtime).
2. Use the copy's current P00-P03 receipts as-is. Seed P04 and P05 SYNTHETICALLY in the copy (synthetic:true on every artifact):
   per requirement, a P04 candidate set and a P05 accept (real judged accepted options from the archived run where the candidate
   still exists, else a generated owned still), so P06 sees full coverage. Write the P04/P05 receipts through the same writer the
   stages use so P06's currency checks bind to them. If a currency guard refuses a synthetic P04/P05, record exactly which binding
   and add a rehearsal-only seam in plan/tools (never weaken an engine guard).
3. Run the REAL producers + gates P06, P07, P08, P09, P10, P11, P12, P13 in order. Model calls: write an OfflineRehearsalResponsesV1
   file from each task's schema (SYNTHETIC label). On each failure: root cause, engine fix + focused test, re-run from that stage.
4. P11: render the shortest chapter for real through the project render wrapper with --gpu; others via the CPU stub. Report per-stage
   wall clock and the projected full-episode render time.
5. Report as part 1 did: per stage PASS/STOP, every defect with root cause, fix and test, what the recorded run cannot prove.
Ownership: the design change files (lib/inventory_summary.mjs, lib/p_gap_recovery.mjs, p06_inventory_gate.mjs, lib/p_stage_gates/P06.mjs, p07_base_allocation.mjs, p07_allocate.mjs, p08_gap_resolution.mjs, lib/fallback_ladder.mjs, their schemas and tests) plus as part 1 (plan/tools rehearsal tooling + its test; engine fixes in P06-P13 code paths only for proven defects, each with a
focused test and a rule_registry row when it is a rule; gate_file_tiers + affected_tests.json for new files, keep CRLF in
affected_tests.json). No live channel writes, no ship, no .env edits.
Acceptance: node --check every changed file; every changed/new test alone; test_rule_registry; test_architecture_regressions; the
rehearsal reaching P13 PASS (or a documented blocker with evidence). Do NOT run the full test:affected.

RESUME (director 2026-10-16 15:10): the first run stopped at the Codex B usage limit with a partial diff in this worktree
(inventory_summary, p_gap_recovery, P06/P07 gates, p06/p07/p08 producers, fallback_ladder, schemas, tests, rehearsal tool). Read
`git diff` and `git status` first (use `git -c safe.directory=<this worktree>` if git reports dubious ownership), keep what is
correct, finish items 0a-0d, then the rehearsal items 1-5. Do not restart. Keep CRLF in rule_registry.json and the schemas.
