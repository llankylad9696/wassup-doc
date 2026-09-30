# Work order W184-SOURCING-AUDIT — generic B-roll (Pexels, Pixabay, YouTube CC, etc.) used as designed; pool-first ready for Video 2; faster sourcing

Worker: gpt-6-luna. Work ONLY in `.worktrees/W184`. Read and follow `plan/orders/_common_auth_20260930.md`. ORDER = W184. No provider calls.

## Tasks
1. From the live Video 1 candidate batch and review ledgers (read-only), report candidates / reviewed / accepted counts per provider (Pexels, Pixabay, YouTube CC, Wikimedia, Internet Archive, NARA, LOC, others), per media type (video / still) and per beat role (evidence / narrative-broll / designed).
2. Code check: which integrated providers are queried for narrative-broll beats, with what query shapes (generic mood/setting/process vs entity terms) and results per query. Fix gaps so every narrative beat queries the generic stock-video providers with generic visual queries and prefers video. YouTube only through the rights-safe route that exists (Creative Commons / licensed): report what exists; do not add unlicensed downloading.
3. Pool-first (Video 2+): confirm the W103/W104-W108 path uses the same provider set and query shapes plus the W166-W180 role floors / ladder / fill priority, and is selectable live. List exactly what still blocks it (W103 selector reported selectable:false, gate not-passed) and fix engine-side blockers.
4. S12-S14 wall clock: profile from live logs and implement safe speedups (parallel provider queries, sensible caps, early stop once enough accepted-quality candidates exist per beat).

## Authorization and rules (shared by W181-W184)
Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". User 2026-09-30 (verbatim excerpt): "I need you to optimise everything, how the keys work and rotatate properly so a review takes minutes not hours, Making sure wall clock time is as low as possible per episode, making sure this system is good for episode to episode channel to channel project to project It needs to be a reliable system that adapts".

Protected edits authorized; never re-pin gates by hand; never weaken truthfulness/rights/secret checks; never print or persist key values. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. NEVER write the live channel `C:\Users\munya\Desktop\TQP hyper\channels\titanic-works` (read it, or copy non-media state into your worktree .tmp/shadow/).

Parallel lanes: W181 owns S15-S18 apply/census files; W182 owns LLM client, rate tracker, key pool, review concurrency; W183 owns S19-S30; W184 owns S12 sourcing providers. Stay in your area; if you must touch another area keep the change minimal and say so.

## Acceptance (all)
Focused tests, node --check, `npm.cmd run test:affected -- --base HEAD`, `npm.cmd run test:blueprint` (no hardcoded EP ids in new files; synthetic-fixture tests go on the existing allow-list with a reason), defect ledger row(s). A protected gate pin left untouched is NOT a reason to answer "no". Report concisely. End with exactly one line `<ORDER>-READY-TO-SHIP: yes` or `<ORDER>-READY-TO-SHIP: no`.
