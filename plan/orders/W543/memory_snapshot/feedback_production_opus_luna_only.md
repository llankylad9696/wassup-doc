---
name: feedback-production-opus-luna-only
description: "2026-10-02 hard rule: production engine runs on Opus 5.5 + Luna (Codex A/B) only; Astra is build-time only and may be unavailable"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 662d14c6-480b-4d73-95c2-1a6fd9da82d0
  modified: 2026-10-02T18:33:59.628Z
---

User (2026-10-02): the system must be built and hardened to run full videos on Opus 5.5 and Luna only. Astra is used for the build but won't always be available. Production workers are Codex A or B (Luna) and Opus 5.5.

**Why:** Astra (Agent.Space) availability is not guaranteed. Production must never depend on it.

**How to apply:**
- No production route names gpt-6-astra or Sol. Enforce with a routing test.
- Opus makes the editorial decisions on compact, pre-filtered options, within a per-episode budget.
- Luna does bounded, schema-validated scoring and extraction (Codex A, then B, then Agent.Space overflow).
- Gemini vision observes only.
- If Opus is unavailable, the run pauses at a checkpoint; no substitute model.
- Spec: plan/orders/W270/CONSTRAINT_PRODUCTION_MODELS.md.
- Related: [[feedback-astra-for-decisions]] (build-time only), [[feedback-luna-no-decisions]].

2026-10-04 amendment (user): "p07-p09 should either be opus or astra/sol anyway". P07-P09 production model calls may run on Opus 5.5, Agent.Space Astra or Sol as equal configurable options (user: "its not a fallback it is an option"). Committed order astra, sol, opus while Opus quota is low. Other stages keep Opus + Luna. The route test must be updated to allow exactly this.
Transport (user, same day): Astra/Sol for P07-P09 run through any Codex lane/account when the operator is in Claude, and directly in Codex when the operator is in Codex. Agent.Space ran out of balance on 2026-10-04 (402); never top up.
