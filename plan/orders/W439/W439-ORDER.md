# W439 adaptive treatments (HARD RULE, user 2026-10-08)

Every qualified treatment that fits a beat's data and context is a candidate (derived from capability, not
hand-made per-rule lists); candidates are ranked per beat by fit plus channel style weights; a cross-episode and
within-episode novelty penalty plus a small exploration share prevent repetition and give under-used treatments
chances where they fit; profiles express preferences/bans, never exclusive lists; a fallback is only a safety net
when every ranked candidate fails render/QA, recorded with the reason.

Design: plan/orders/W270/SCHEMATICS/W439.astra.md. Runs after W437 (shared P10/P11/rule_registry files).
