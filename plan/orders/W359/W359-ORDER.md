Kind: design
Worker: gpt-6-astra
Title: Amend the blocked W358A/C/D/E schematics so Luna can finish them in one pass

Write files only under plan/orders/W270/SCHEMATICS/ (overwrite W358A.astra.md, W358C.astra.md, W358D.astra.md, W358E.astra.md) and your report.
W358B and W358F are merged on main (read them as current code). The four other lanes were blocked by the director's
scope enforcement (Luna may change ONLY the Files: list; every Acceptance: `node ...` line must pass). Their evidence:
- plan/orders/W358A/W358A.report.md, W358A.verify2.txt, draft diff in .worktrees/W358A (git diff main):
  A needs build/tools/lib/p_stage_runtime.mjs (profile pointer + P-stage context construction) and the P10 consumers/
  gates that read the shared audio envelope, neither on its Files: list; test_w358_p00_p03_real.mjs was never written.
- plan/orders/W358C/W358C.report.md + verify2: test_w358_p07_p10_real.mjs requires P06 motion_options.json and P03
  opportunities.json that do not exist in .tmp/audit/titanic-works (EP001 has not run P03-P06 under the P pipeline yet).
- plan/orders/W358D/W358D.report.md: P11 input shape conflicts with build/schemas PChapterInputV1 (not on Files:),
  and it depends on loadBoundP00Context from lane A (absent on main).
- plan/orders/W358E/verify2: test_p12_p13_pipeline.mjs expects /paused after durable progress/ but P13 now throws
  "P13 cannot freeze missing or changed chapter bytes: videos/EP902/chapters/chapter-one/render.mp4" (fixture lacks the render bytes).

Rules for the amended schematics:
1. Files: must list EVERY file the change needs (one per line, block ends at a blank line). Check the draft worktrees and
   call sites so nothing is missing; keep lanes disjoint from each other and from merged B/F unless a shared file is unavoidable
   (then give it to ONE lane and say which lane owns it).
2. Real-data acceptance tests may only use real state that EXISTS now in .tmp/audit/titanic-works. For artifacts produced
   by stages that have not run yet (P03 onward), the test builds them by calling the real upstream producer on the real
   retained inputs, or uses a fixture derived from the real shapes; say exactly which. Never require a missing file.
3. State dependencies: if D needs A's loadBoundP00Context, either move that export into D's prerequisite note with the
   exact signature both implement, or order D after A (say "Depends: W358A"). The director runs dependent lanes after.
4. Each Acceptance: block lists only `node --test <file>` lines, each of which Luna creates or that already exists.
5. Keep the production rules: zero paid spend, gates never weakened, Opus 5.5 + Luna only in production routes,
   every HyperFrames render passes --gpu, narration numbers as words, no local media library.
Report: per lane, what changed vs the W358 version and why. End with `W359-SCHEMATICS-COMPLETE: yes`.
