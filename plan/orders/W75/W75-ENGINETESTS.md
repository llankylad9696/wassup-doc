# Work order W75-ENGINETESTS — repair the stale engine test suites and make releases distinguish pre-existing from new failures

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna xhigh. Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra.

## Authorization
Continuity satisfied — proceed; HEAD may advance while you work (bound to the work_orders entry, not a commit). Authorized (work_orders id "W75-ENGINETESTS" in .codex/control-packet.json; standing user amendment; user 2026-09-25 "just improve everything as we go along"). Local-only: no network, no paid calls, no git commits (the director commits), do not edit the control packet, never weaken a protected property. Tests fixture-only in os.tmpdir().

## Evidence
The first `npm run engine:release` (W66 release train) selected engine tests through import traversal and they failed on a clean checkout:
- engine-tests/run_w06_l4_bound.mjs and engine-tests/test_w06_l4_conformance.mjs — historical W06 proofs bound to head a01d1801 (the conformance test asserts the checkout HEAD equals it).
- engine-tests/test_l3_ownership_guard.mjs — reads an untracked .codex/overhaul-prep W06 report.
- engine/tests/test_w07_{a_resume_intake,b_narrative_evidence,c_media_planning,d_storyboard_audio_bridge,e_s23_s26,e_s27_s30}.mjs — assertion failures (e.g. resume intake 'blocked' vs expected 'succeeded'); they already fail at aa32de0 (before today's W55–W72 lanes), so they are stale, not new regressions.
All nine are temporarily excluded, with reasons, in build/config/affected_tests.json `excludedTests`.

## Task
1. For each of the nine: find why it fails (stale expectation after the channel-neutral retirement/EP002 removal, missing tracked fixture, historical-head binding, genuine engine defect). Make it self-contained and meaningful on any clean checkout: fixtures in the repo or os.tmpdir(), no untracked artifacts, no historical-head assertions (move a historical proof to a clearly named archive/ runner that is not collected by release selection). Fix genuine engine defects at the root with tests. Then remove its exclusion entry.
2. Release policy: `engine:release` must separate failures into NEW (the test passes at the previous annotated release or, if none, at the merge-base) — blocking — and PRE-EXISTING (also fails there) — reported with a queued repair order under plan/orders/auto/ and not blocking, unless the test belongs to the protected critical/all/stress suites (those always block). Record both in the release report. Tests for this logic (fixture repos in os.tmpdir()).
3. Add engine/tests + engine-tests to the protected --all universe once green, or document why they stay outside it.
4. Run test:engine, the release-train test and the affected set; list protected files changed.

## Final message (<250 words)
Per test: cause + fix (or archived), new-vs-pre-existing release logic, suites, protected files changed.
