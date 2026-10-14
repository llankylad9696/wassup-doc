# W566B Bake-off part 2: Luna reference labels on the same 60 pairs + Flash-Lite with 3 frames and fair-use thumbnails

Kind: complex

START FROM: the W566 worktree as it stands (plan/orders/W566/bakeoff.mjs, results.json, report.md - continue, do not restart).
HISTORY: (read, do not redo) W566 report: Flash-Lite judged 60/60 in 16 batched calls (13 calls/min, 2 workers, $0); Gemma
returned HTTP 500s; NO Luna reference labels existed, so quality vs Luna is unmeasured; fair-use YouTube pairs had no frames;
videos judged on one frame vs production's three. DECISIONS (user 2026-10-14): accept verdicts only from a judge proven not
worse than Luna (false-accepts not above Luna's); Gemma never accepts; Flash-Lite P05 use capped at 5% of daily pool;
P05 target <= 15 min.

Do (measurement only):
1. Luna reference: judge the same 60 pairs (+ up to 20 fair-use YouTube pairs, see 2) with the EXISTING production
   p05-relevance Luna path (productionLunaTransport, codex-a/b/c, same rubric/visual plan as production P05). Record verdict,
   score, latency per call, concurrency achieved. No route/config change.
2. Fair-use coverage: fetch only public YouTube thumbnails (i.ytimg.com) for up to 20 sampled youtube pairs; for videos with a
   local file use three frames (start/middle/end like production's three-frame judge).
3. Re-run Flash-Lite batched-per-requirement on the same inputs (3 frames for video). Optional: Gemma retry once; if 500s
   persist, record and skip.
4. Report: Flash vs Luna agreement, false-accepts (Flash accepts Luna rejects), false-rejects, per media type and rights class;
   Luna latency/throughput; then the decision table with projected EP001 P05 minutes for: Flash alone (accepts), and hybrid
   (Flash filters/ranks, Luna confirms accepts in multi-requirement batches).
Network: Gemini API, Codex (Luna) via the existing transport, i.ytimg.com thumbnails only. Zero paid spend. Outputs under
plan/orders/W566/ only. No route/config change, no ship, no live-channel write. Never print keys.
Acceptance: report with raw numbers; node --check on scripts.
