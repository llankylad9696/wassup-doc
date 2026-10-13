---
name: feedback-rules-must-be-enforced
description: Every hard rule must have code enforcement plus a test (rule registry); a documented-only rule is a defect. Shadow-run real state ahead of the live job; minimise wall clock and bloat
metadata:
  node_type: memory
  type: feedback
  originSessionId: 662d14c6-480b-4d73-95c2-1a6fd9da82d0
  modified: 2026-09-27T17:12:05.884Z
---

A rule that lives only in docs or memory is a defect. Every hard rule needs an enforcing check (validator, gate or guard) and a test. Record each one in `build/config/rule_registry.json`; `test_rule_registry` (W125) enforces it.

User (verbatim, 2026-09-27): "you just said the rule was there but not enforced in code? Are there other rules places that this kind of thing can happen had i not mentioned it? This is a big issue especially for the final version of this agent." Also: "why are stages still failing? I thought you went ahead and made sure things can't fail along the way?" and "making sure no wall clock time is being wasted unnecessary, making sure the system has no bloat, no unnecessary stages".

**Why:** The no-local-media rule was in memory and the docs while `media_library.mjs` still copied bytes. Synthetic dry runs passed, yet the live run kept hitting real-data defects. Wall clock went on one 25-minute release per fix.

**How to apply:**
- When adding any hard rule, add its enforcement and a registry entry in the same change.
- After each release, run `plan/tools/shadow_run.mjs` (W126) on a copy of the live channel state, from the job's current stage, with providers mocked. Fix what it finds before the job gets there.
- Batch fixes into fewer releases.
- Act on the efficiency review (plan/design/EFFICIENCY_REVIEW.md, W127).

Related: [[feedback-fix-the-class]], [[feedback-parallel-and-clean]], [[feedback-no-local-media-library]], [[feedback-lean-opus-hard-rule]].
