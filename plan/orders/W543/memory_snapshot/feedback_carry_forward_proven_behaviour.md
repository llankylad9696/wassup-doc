---
name: feedback-carry-forward-proven-behaviour
description: "Any rebuild must carry forward what the old system proved at runtime (data shapes, provider calls, setup steps), verified against real state before shipping"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 662d14c6-480b-4d73-95c2-1a6fd9da82d0
  modified: 2026-10-04T16:35:36.483Z
---

User 2026-10-04: "you should have known most of these things from the old S system that ran and implemented what worked from that system into this one to minimise those run time bugs".

**Why:** The P00-P13 rebuild was tested on fixtures only. It then failed on facts the S01-S30 system had already met at runtime:
- the real transcript shape (no audioFile, short word overlaps);
- legacy job directory names;
- the profile pointer;
- live provider calls that worked;
- treatment qualification state.

Each was found one at a time and cost about a day.

**How to apply:**
- Before replacing a working stage, write down what the old one did with real data: inputs, shapes, provider requests, setup steps and quirks. That inventory becomes acceptance tests on real data.
- Port proven adapters and behaviour, not only the contracts.
- No new stage ships until it has run on a copy of real channel state (the scratch rehearsal).
- Required external setup (qualifications, probes, profile selection) belongs in a readiness gate, not in a manual step.

Related: [[audit-before-proceeding]], [[rules-must-be-enforced]], [[fix-the-class]].
