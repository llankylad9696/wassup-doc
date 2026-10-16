# W623 EP001 downstream rehearsal: run P06-P13 for real on a contained copy of EP001 before the live run reaches them; fix what breaks

Kind: diagnosis

START FROM: HEAD (after the W618 batch ship, 2026-10-16). Read DECISIONS "Archive-first sourcing", plan/HANDOFF_CODEX_20261004.md
UPDATEs 353-356, plan/tools/offline_p00_p13_rehearsal.mjs (contained copy + recorded services + CPU render stub) and its test.
HISTORY: (read, do not redo) EP001 has never passed P06 on the P engine: every run since 2026-10-12 stopped at P03-P06 (latest
run-v1-ff3d1146 reached P06 COVERAGE_BLOCK; P03 now reopens with claim levels). P07-P13 are proven only by unit tests; no
OfflineRehearsalResponsesV1 file has ever existed, so the P00-P13 rehearsal has never run on real data. User 2026-10-16 (verbatim):
"as a top professional you should find and fix the problems downstream that episode 1 might falter on before it gets there".
The goal is EP001 delivered today.
Do:
1. Contained copy of ../channels/titanic-works (createContainedCopy; never write the live channel, never touch its
   build/runtime/pipeline pointer or leases; no network except the one real GPU render in step 4).
2. Seed P00-P05 from the latest live run artifacts (run-v1-ff3d1146...). Build a SYNTHETIC P05 accept set so P06 passes: for each
   requirement, accept its strongest judged option, else a generated owned still labelled SYNTHETIC (like rehearse_ep001_real.mjs).
   Every synthetic artifact carries synthetic:true and is never copied back.
3. Run the real producers and gates P06, P07, P08, P09, P10, P11, P12, P13 in order with recorded model responses (write the
   OfflineRehearsalResponsesV1 file from each task's schema; SYNTHETIC label). Stop at the first failure, find the root cause,
   fix it in the engine (with a focused test), re-run from that stage; repeat to P13.
4. P11: render ONE real chapter (the shortest) through the project render wrapper with --gpu (never bare CLI); the rest use the
   CPU stub. Report wall clock per stage and the projected full-episode render time.
5. Report: per stage PASS/STOP, each defect (root cause, fix commit-ready diff, test), anything that needs a real model/provider
   that the recorded run cannot prove, and the list of data volumes that will differ live (e.g. accept count, chapter count).
Ownership: plan/tools rehearsal tooling (new plan/tools/rehearse_ep001_downstream.mjs + its test), engine fixes in P06-P13 code
paths only where a rehearsal defect is proven (each with a focused test + rule_registry row if it is a rule), gate_file_tiers +
affected_tests.json for new files (keep line endings). No live channel writes, no ship, no .env edits.
Acceptance: node --check every changed file; every changed/new test alone; test_rule_registry; test_architecture_regressions;
the rehearsal command reaching P13 PASS (or a documented external blocker with evidence). Do NOT run the full test:affected
(the batched-ship preship runs it).

RESUME (director 2026-10-16 13:45): the first run stopped at the Codex C usage limit after starting
plan/tools/rehearse_ep001_downstream.mjs and edits to p06_inventory_gate.mjs / offline_p00_p13_rehearsal.mjs. This worktree holds
that partial diff - read `git diff` and `git status` first, keep what is correct, continue from where it stopped. Do not restart.
