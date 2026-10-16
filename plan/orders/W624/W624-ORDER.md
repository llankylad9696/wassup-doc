# W624 (W623 part 2): EP001 P06-P13 rehearsal on a FRESH contained copy (current P00-P03 chain), fix what breaks downstream

Kind: diagnosis

START FROM: HEAD (W623 part 1 d6fb569 + W604 9eaa06d are integrated). Read plan/orders/W623/W623-REPORT.md first and reuse
plan/tools/rehearse_ep001_downstream.mjs (its git-ref, long-path, snapshot-binding and transcript fixes are in).
HISTORY: (read, do not redo) Part 1 stopped at P06 STALE_CHECKPOINT because it seeded from an archived P00 freeze whose provider
contract/registry hashes no longer match the live channel - the guard is correct. Part 1 fixed two P06 defects (routed data source
only for routed kinds; qualification read only for resolved recovery). Live EP001 now has a CURRENT P00-P03 chain under the adopted
engine 27602c0 and current provider files (P03 completed on run-v1-ff3d1146...).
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
Ownership: as part 1 (plan/tools rehearsal tooling + its test; engine fixes in P06-P13 code paths only for proven defects, each with a
focused test and a rule_registry row when it is a rule; gate_file_tiers + affected_tests.json for new files, keep CRLF in
affected_tests.json). No live channel writes, no ship, no .env edits.
Acceptance: node --check every changed file; every changed/new test alone; test_rule_registry; test_architecture_regressions; the
rehearsal reaching P13 PASS (or a documented blocker with evidence). Do NOT run the full test:affected.
