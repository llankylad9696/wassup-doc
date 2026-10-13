---
name: feedback-fast-lane-orders
description: Lane orders must be narrow and pre-diagnosed; lane effort high by default; focused tests only (preship runs the full suite) — cuts 1-3 h lanes to ~20-40 min
metadata:
  node_type: memory
  type: feedback
  originSessionId: 662d14c6-480b-4d73-95c2-1a6fd9da82d0
  modified: 2026-10-01T18:01:02.877Z
---

User 2026-10-01: lanes taking over 3 hours is concerning; asked what the fix is, then "okay do that and get video 1 done".

**Why:** measured 2026-10-01: W199 spent 16 of 67 minutes and W198 32 of 97 minutes on commands; the rest was xhigh reasoning plus exploration of broad orders and re-reading huge outputs (18 MB logs).

**How to apply:**
- Every order names the exact failing command, the error text and the files involved; one failure class per order.
- `plan/tools/lane.sh` defaults to effort `high`. Set `LANE_EFFORT=xhigh` only for genuinely hard orders.
- Acceptance is focused tests + `node --check`. Preship runs the full suite once, in parallel.
- Small fixes (under ~10 minutes) I do directly.
- Every order's acceptance also includes `node build/tools/test_architecture_regressions.mjs` (W207 added unwrapped package scripts) and `node build/tools/test_execution_blueprint.mjs` (fast; catches EP### literals that otherwise fail preship — W206 2026-10-01). New subsystems get an explicit "## Authority" section (W207 refused without one).
- Later (after Video 1): make test/tool output quiet, failures plus summary only.

Related: [[feedback-conserve-opus-quota]], [[feedback-wall-clock-watchdog]].
