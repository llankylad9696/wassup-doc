---
name: feedback-reuse-identity
description: HARD RULE (2026-10-01) - nothing stale may ever be reused; every reuse path binds the producing engine tree/route/config/inputs and is revalidated via one shared helper; valid work is still reused (no redo)
metadata:
  node_type: memory
  type: feedback
  originSessionId: 662d14c6-480b-4d73-95c2-1a6fd9da82d0
  modified: 2026-10-01T08:39:48.557Z
---

User 2026-10-01: "how is the supervisor was reusing stale completed work orders i thought i made a hard rule that makes sure no stale work orders or lanes or anything can ever be encountered". Cause: reuse was bound to job/inputs but not engine tree or route revision, and the stale sweeper only judged age and ownership.

**Why:** identity-stale reuse makes stages "succeed" without running (live S08/S09 no-progress loop), wasting hours.

**How to apply:** stale means wrong identity, not just old. Every reuse/skip path (work orders, journal decisions, verdicts, stamps, leases, batches, receipts, proofs, caches) goes through one shared identity helper with narrowly scoped fields, so valid work is still reused (resume-without-redo rule) and identity changes rerun. Enforced by a rule registry entry and a static test (W195 fix, W197 audit). Related: [[feedback-parallel-and-clean]], [[feedback-fresh-worktrees]], [[feedback-rules-must-be-enforced]].
