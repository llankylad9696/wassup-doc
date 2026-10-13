---
name: feedback-ship-wallclock-review
description: "HARD RULE 2026-10-12 - every ship as fast as possible: reuse every passed part, re-run only new/changed/failed work, review wall clock after each ship (W530)"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 25d3dde4-7d4f-4af9-a915-fd0a8357425a
  modified: 2026-10-12T20:40:37.571Z
---

Every ship must be at its fastest wall clock: reuse every part that passed before and re-run only what is new, changed or
failed. After each ship, check its per-step time and fix what is slow. User verbatim (2026-10-12): "ensuring the ships are as
optimised and efficient on wall clock as possible for each ship if it means re using parts of ship that passed previously and
only changing what is new".

**Why:** on 2026-10-12, 9 ships ran (69-77). 2 succeeded (80 and 54 min); 7 failed after 14-26 min each. Each ship executed
265-390 tests even when one file changed. Adopt took 10-20 min. Ship 77 failed in release over one stale test pass.

**How to apply:** after every ship, read the per-step times (preship phases, release steps, sync, adopt) and the
executed-vs-reused counts with re-run reasons. Treat any re-run without a real input change as a bug. Run the longest tests
first. Never fail a whole step when one unit can be redone alone. Related: [[feedback-stage-wallclock-review]],
[[feedback-reuse-everywhere]], [[feedback-ship-release-workflow]].
