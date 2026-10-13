---
name: feedback-sourcing-first-architecture
description: User's target architecture 2026-10-02 - inventory first, then storyboard with real allocations, then gap fill; maximal concurrency; deterministic hard-wired contracts, no guessing or escape hatches
metadata:
  type: feedback
---

User 2026-10-02 (verbatim excerpt): "fetch candidates first check them aswell and see what can be used ... then it must fetch 3D and all other assets aswell ... THEN it does the storyboard or BEAT positioning based off of what it got ... each beat is getting a REAL allocation not a beat allocation before the REAL sourcing ... Make sure that each Step has EXACTLY what it needs from the previous step and those steps that CAN happen at the same time do ... The engine code should not be guessing ever ... hard wired no escape hatches no potential deviations which make us start again".

**Why:** planning slots before sourcing (S09) caused the zero-3D plan, 14k duplicate searches and repeated restarts; cascades waste wall clock.

**How to apply:**
- Narrative requirements (no slot counts or modality quotas) feed concurrent discovery of every asset kind.
- Validate into a bounded inventory, then build the storyboard with real allocations to validated assets or executable treatments, then run bounded gap resolution.
- Dependencies are artifact-level and concurrent.
- Typed schemas and state machines sit at every boundary. Models only choose among existing IDs and schema options; code validates.
- Astra approved this with corrections. Spec lane W267: `plan/orders/W267/PHASE_GRAPH_SPEC.md`, plus the "Target architecture" section of `plan/READINESS_20261002.md`.

Related: [[project-readiness-20261002]], [[feedback-review-gated-sourcing]], [[feedback-visual-fill-priority]].
