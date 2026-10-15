# W597 Claude bridge: a request whose requester process is gone is never "pending" (stale requests froze the director watch)

Kind: complex

START FROM: current HEAD (2b974af or later).
HISTORY: (read, do not redo) 2026-10-15: EP001 P05 was paused by killing its process tree; 8 Haiku bridge requests it had written
(channel build/runtime/claude_bridge/requests) stayed "pending" forever, because a request has no owner and `pending` lists every
request without a response (build/tools/lib/claude_session_bridge.mjs ~110-116, plan/tools/claude_bridge.mjs pending /
pending-groups). plan/tools/director_watch.mjs exits on bridgePending>0, so the director loop exited instantly on every re-arm until
the director moved the 8 files to claude_bridge/stale_2026-10-15 by hand. Request ids are content hashes, so a restarted stage
re-issues the SAME id for an identical request (keep that: an answered identical request must still be reused).

Do:
1. Each request records its requester: Windows pid + process start time (or another liveness identity that survives pid reuse) and
   the stage/run that wrote it. A re-issued identical request refreshes the requester (same id, new live owner).
2. pending / pending-groups / director_watch count only requests whose requester is alive; dead-owner requests are listed separately
   as "orphaned" (count + ids) and moved to claude_bridge/orphaned/ by an explicit `claude_bridge.mjs prune-orphans` (no silent
   deletion; never outside the bridge directory; links never followed). director_watch prints the orphan count but does not exit.
3. Requests written before this change (no requester field) are treated as orphaned once older than the configured stage stall
   window, never as live forever.
Ownership: build/tools/lib/claude_session_bridge.mjs, plan/tools/claude_bridge.mjs, plan/tools/director_watch.mjs (pending count
only - W592 also edited this file for PAUSED; keep both), their existing tests (extend). Do NOT touch p05_checks.mjs or
lib/p05_claude_judge.mjs. No network, no ship, no live channel.
Acceptance (run all, report each): node --check every changed file; the claude_session_bridge test(s); plan/tools/test_director_watch.mjs;
test_p05_claude_judge.mjs; test_rule_registry.mjs; test_architecture_regressions.mjs; `npm run test:affected -- --base HEAD`.
