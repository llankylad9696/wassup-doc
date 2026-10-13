---
name: feedback-luna-no-decisions
description: Luna lanes gather facts and implement approved designs only; every architecture/design decision is made by Astra (flagship) with Opus orchestrating
metadata:
  type: feedback
---

User 2026-10-02: "i hope luna is making no decisions and that is being handled by you and flashsip astra i see w267 is stage plan spec but that should be a flagship decision surely".

**Why:** design quality and consistency; Luna is the worker tier.

**How to apply:**
- Work orders for Luna are either facts-only (inventories, audits with citations, measurements) or implementations of a design already decided by Astra and approved where the user requires it.
- A lane's design choices (planner exposure, query builders, schemas) are reviewed by Astra (`plan/tools/ask_astra.mjs`) before they are merged.
- Stage and architecture plans: Luna writes the inventory, Astra writes the design, Opus assembles it, the user approves.

Related: [[feedback-astra-for-decisions]], [[feedback-luna-workers-opus-director]].

**ENFORCED IN CODE (2026-10-02, commit 6580c84):** the user called the bypass "unacceptable" and wants hard-coding, not memory. `plan/tools/lane.sh` refuses an order without `Kind:`; Luna may run only `Kind: facts|mechanical`; every other kind (design, architecture, diagnosis, review, integration, implementation, complex) refuses unless the model is gpt-6-astra. Always write `Kind:` truthfully: anything non-trivial is `implementation` or a higher kind, on Astra.

Update 2026-10-02 (user: "ASTRA should simply decide what to do and then luna lanes on both agent space and codex b can all implement instead of ASTRA doing the work that is very expensive"): workflow is Astra decision spec via `ask_astra.mjs` (`WNNN-DESIGN.astra.md`), then Luna implementation lane with `Kind: implementation` + `Design: <spec>.astra.md` (lane.sh refuses Luna implementation without an existing spec, commit a37fa83), then Astra reviews the diff before merge. Spread Luna lanes across Codex B and Agent.Space (LANE_ROUTE=agent-space). Astra agentic lanes only for integration/diagnosis that truly need tool use.

2026-10-08 user clarification: "luna does the bulk reads or analysis or EXACT DIRECTED FIXES so as to conserve our quota. However decisions can come back to opus or astra or sol ... I want opus 5.5 to do the storyboarding and the decisions for motion graphics treatments etc". Applies in PRODUCTION too: every review verdict/decision (P07/P08/P09/P12 independent reviews, accept/reject, choose) is Opus/Astra/Sol, never Luna; Luna feeds them extracted/bulk analysis. Recorded in plan/ONE_SHOT_BUILD/DECISIONS.md.
