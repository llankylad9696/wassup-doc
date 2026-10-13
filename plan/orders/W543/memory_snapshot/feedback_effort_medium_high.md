---
name: feedback-effort-medium-high
description: "2026-10-02 user rule: Astra/lanes run medium or high reasoning effort only, never xhigh/max; enforced in lane.sh and ask_astra"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 662d14c6-480b-4d73-95c2-1a6fd9da82d0
  modified: 2026-10-02T17:57:06.556Z
---

User (2026-10-02): "lets stick to medium/high ... medium should be fine for most things". Goal is the fastest route to a fully working, hardened system.

**Why:** xhigh lanes spent ~75% of wall clock reasoning (1-3 h per order). Old control-packet notes recommending max/xhigh for Astra are superseded.

**How to apply:** `plan/tools/lane.sh` sets effort from `Kind:` (design/architecture/diagnosis/review/complex = high, else medium; Luna always high) and refuses LANE_EFFORT=xhigh (rc 67), commit 94ae83b. `plan/tools/ask_astra.mjs --effort medium|high` (default medium). Never pass xhigh/max. Related: [[feedback-luna-no-decisions]], [[feedback-astra-for-decisions]].
