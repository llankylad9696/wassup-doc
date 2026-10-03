Kind: review
Worker: gpt-6-astra
Title: Final conformance audit: is the approved W270 architecture installed, wired, hard-coded and free of escape hatches?

User (2026-10-03): "make sure ... all is installed as I want it to be with the new Astra architecture. Fully hard coded, no
escape hatches, working."

You designed this architecture (plan/orders/W270/STAGE_PLAN.astra.md, ADDENDUM.astra.md, CONSTRAINT_PRODUCTION_MODELS.md,
SCHEMATICS/INDEX.md, SCHEMATICS/W272-W304.astra.md). Luna implemented W272-W304 and they are merged on this worktree's HEAD.
Read the real code and answer, with file:line evidence for every finding:

1. Wiring: does the PRODUCTION path (production/EXECUTION_MAP.json, PRODUCTION_EXECUTION_BLUEPRINT.md, the autopilot
   supervisor, stage runner, package scripts) actually execute P00-P13 in the approved order, using the new modules
   (RunConfigV1, ScriptPackageV2, NarrationAlignmentV1 gate, P03 requirements/opportunities, P04 frontiers, P05 checks,
   P06 gate, P07a/P07b, P08, P09, P10 RenderGraphV2, P11-P13)? Or do the new modules exist beside an old S01-S30 path
   that still runs? List every stage still served by legacy code.
2. Escape hatches: find every env var, CLI flag, config switch, try/catch fallback, "skip", "force", "allow",
   "legacy", default value or silent downgrade that lets the pipeline bypass a gate, a schema validation, the alignment
   gate, the inventory gate, signature coverage, rights checks, the production model constraint (Opus 5.5 + Luna only;
   no Astra/Sol), reasoning-effort limits, the treatment qualification requirement, or checkpoint/idempotency. For each:
   remove / hard-code / keep (with the reason it is safe).
3. Model routing: confirm production routes only use claude-local/claude-opus-5-5 and gpt-6-luna (Codex A/B, Agent.Space
   overflow); Gemini only observes (mayAccept false); Opus unavailable pauses at a checkpoint.
4. Contracts: every stage boundary validates its schema; models only choose among supplied IDs; typed errors with defined
   recovery; no guessed values.
5. Treatments: all 62 registry treatments have a qualification path; which are qualified vs blocked today; whether the
   Titanic Works signature essentials (3D cutaway, maps, charts, count-up, tracked tags, before/after) are reachable.
6. Gaps that would stop the Hoover restart from the retained post-voice-over boundary.

Deliver plan/orders/W308/W308-AUDIT.astra.md in this worktree: a findings table (severity, evidence, required change),
then a FIX LIST written as complete decided Luna orders (one per lane-sized fix, each with exact files, changes, tests,
acceptance), so Luna can implement every fix with no further decisions. Do not implement code. End the report with
`W308-READY-TO-SHIP: yes|no` (yes only if no blocking findings remain).
