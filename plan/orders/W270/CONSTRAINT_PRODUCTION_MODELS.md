# Hard constraint (user, 2026-10-02): production runs on Opus 5.5 + Luna (Codex A/B) only

"the system needs to be built and hardened to work with opus 5.5 and luna only when we are now doing full videos but for
the build we are also using ASTRA however it won't always be available ... The main workers will be codex A or B and
opus 5.5 during real production."

Rules for the engine being built:
1. No production route may depend on gpt-6-astra (or Sol). Astra is a BUILD-TIME tool only (design, review, lanes).
   Every place the W270 plan says "Astra decides" in P03/P05/P07/P08/P09/P11 becomes an Opus 5.5 decision in production.
2. Opus 5.5 (claude-local, lean client) makes the creative/editorial decisions: requirement ambiguity, beat allocation,
   signature placement, overlay pass, gap choices, final verdicts. Opus quota is finite (Pro plan, weekly reset), so Opus
   sees compact, pre-filtered option sets per chapter, never raw candidate floods; per-episode Opus budget is declared and
   enforced.
3. Luna (gpt-6-luna on the Codex subscription, accounts A then B, Agent.Space only as overflow) does bounded, schema-
   validated work: metadata extraction, rubric scoring of candidates against a supplied requirement, query variant
   expansion inside builder limits, mechanical repair. It returns IDs/enums/scores only and never makes editorial decisions.
4. Free Gemini/Gemma vision remains an observer (mayAccept=false): it describes frames; it never accepts.
5. Deterministic code does everything that can be code.
6. Every route has a typed outage path: Codex A exhausted -> B -> Agent.Space Luna; Opus unavailable -> the run pauses
   at a checkpoint (never substitutes another model for an Opus decision).
7. Enforced in code: a routing test fails if any production task, allowlist or orchestration entry names gpt-6-astra/Sol.
   Current violations: build/config/llm_routing.json (creativeAuthorRouteAllowlist, script-critique),
   build/config/worker_orchestration.json (astra entries).
