---
name: read-history-before-dispatch
description: "Before writing/dispatching any lane order, read recent handoff UPDATEs and existing order reports to avoid repeating work another account did"
metadata:
  node_type: memory
  type: feedback
  originSessionId: de058565-a2fd-4b88-93fb-a4ca17d8778c
  modified: 2026-10-10T19:06:58.975Z
---

Before writing or dispatching any lane order, read the handoff UPDATEs since the last few ships (not just the latest one) and the reports in plan/orders/W4xx for related work; build on existing shadows/findings instead of redoing them.

**Why:** 2026-10-10 I dispatched W472 (P01-P13 forward audit on a private copy) after reading only UPDATE 232c; W465 had already done that audit with a shadow copy. The user caught it — accounts switch between turns, so prior work is only visible in the handoff + order reports.

**How to apply:** each order gets a "START FROM" line naming prior orders/reports/shadows it builds on, or states none exist after checking. Related: [[quota-clean-handoff]], [[improve-as-we-go]].
