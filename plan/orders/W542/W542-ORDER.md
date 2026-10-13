# W542 Inventory: every place the engine can silently take an alternate path

Kind: facts

START FROM: current HEAD. User rule W541 (2026-10-13, DECISIONS): the system must never "choose" a path different from the
latest code's declared behaviour; everything hardwired; a deviation must be a declared, logged, tested outcome or a hard
failure. Ship 97 example: build/tools/lib/p_engine_rebind.mjs planPEngineRebind returns refreeze(...) from many branches
(including catch blocks) and nothing logged which one fired, so every ship quietly re-froze the episode.

Do (facts only, no code changes): scan build/tools/**/*.mjs, plan/tools/*.sh, plan/tools/*.mjs (skip node_modules, tests, archive/)
for branches that change WHAT the system does rather than failing: `catch {` / `catch (e) {` that return a default, a
fallback route, "fallback", "refreeze", "degrade", "skip", "best effort", "|| true", "non-blocking", optional provider paths,
`?? default` on a decision input, early `return {required:false}` style exits from decision functions.
For each: file:line, the decision it affects (reuse, routing, provider, gate, adoption, stage control), what triggers it,
whether it is logged (quote the log line or "silent"), whether a test covers it (name it or "none"), and whether it is
legitimately optional (cite the DECISIONS row or doc that makes it so, e.g. W450 "optional providers never block") or
looks like an undeclared alternate path. Output plan/orders/W542/W542.report.md: a table sorted with SILENT + UNTESTED +
decision-affecting rows first, plus counts per subsystem. No edits outside the report. No network. Do NOT run a ship.
Acceptance: the report exists; every row has file:line that resolves at HEAD (spot-check 20 with grep and say so).
