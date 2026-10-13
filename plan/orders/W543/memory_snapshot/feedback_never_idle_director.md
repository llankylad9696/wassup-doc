---
name: feedback-never-idle-director
description: During unattended runs the director must never end a turn without a background task (lane/preship/ship/monitor) that will re-invoke it
metadata:
  node_type: memory
  type: feedback
  originSessionId: 662d14c6-480b-4d73-95c2-1a6fd9da82d0
  modified: 2026-09-28T00:06:39.586Z
---

Never end a turn during an unattended/overnight run unless at least one background task (lane.sh, preship, ship_release, Monitor on the job log) is running that will notify and re-invoke the director. Also keep lanes busy on the next parallel queue item while waiting on a release.

**Why:** 2026-09-28 01:19–02:02 W138 and W139 finished while no director turn was active; I had declined to re-arm the Video 1 monitor, so nothing woke me and the whole engine sat idle ~45 min. User came back to "no lanes active, no work being done" and was rightly upset.

**How to apply:** before ending any turn, check: is something running in background that will notify me? If not, start the next queued lane or a Monitor. Waiting on one blocker is never a reason to leave other parallel queue items (pool-first lanes, backlog hygiene) undispatched. See [[feedback-parallel-and-clean]].
