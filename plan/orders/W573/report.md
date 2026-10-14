# W573: P05 deadlock fixed (Haiku judge ran inside the materialization gate)

Live EP001 2026-10-14 20:35-21:10, the first run after ship 123: P05 finished no pair in 35 minutes and sent no Haiku request.
- **What the evidence showed.** The Node inspector and process.report showed no sockets, no workers, no children and no
  fetch Request objects. Only 120 s download timers kept being re-armed. In-process DNS and fetch both worked.
- **Cause.** `p_media_adapters.mjs` ran the P05 visual judge inside `p05MaterializationGate`. That gate wraps the download
  limiter (`host:*` and `route:media-triage-visual`, capacity 4). Under W567 the judge waits in the requirement coordinator
  until every pair of that requirement has arrived. So four waiting judges held all four download slots, while the pairs they
  waited for could not materialize. That is a deadlock.
- **Fix.** The judge runs outside the gate. Only materialization and the asset bind stay gated.
- **Regression test.** `test_p05_claude_judge.mjs` runs two uncached pairs of one requirement through the real limiter,
  candidate gate and coordinator with a single download slot. They must both complete with one batched judge call. Against
  the old wiring the same test fails with "deadlocked".
- **Also found.** The stuck P05 could not be stopped through the supervisor's drain, because the drain refuses a live stage
  owner. Its process was ended by hand after zero pairs had completed, so no work was lost.
