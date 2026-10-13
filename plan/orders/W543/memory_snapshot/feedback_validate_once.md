---
name: feedback-validate-once
description: "2026-10-09 user rule — validate once, reuse until inputs change or a failure; no clock re-verification; optional providers never block; lineage approval once per channel"
metadata:
  node_type: memory
  type: feedback
  originSessionId: baab86e3-bf1c-40cd-9bcb-526a00dfbf52
  modified: 2026-10-09T08:42:47.525Z
---

Anything already validated (provider qualification, preflight, preship, probes) is reused across stalls/resumes/long episodes while its identity is unchanged; only a use-time failure or identity change re-checks, and only the failing part. 7-day hard ceiling (director's "safest maximum"). A non-essential provider being down degrades routing, never blocks. Lineage migration-root approval is once per channel. Ship probe flags (e.g. SHIP_ALLOW_IDLE) are engine-owned decisions, not operator knobs. Order W450; DECISIONS.md rows Lineage/Revalidation/Provider availability/Ship probes.

**Why:** wall clock — a preship that passed in the morning still works in the afternoon; repeated re-checks waste time.
**How to apply:** when designing any gate/check, bind its result to identity via the reuse helper ([[feedback-reuse-identity]]) instead of a time window; on failure, diagnose narrowly.
