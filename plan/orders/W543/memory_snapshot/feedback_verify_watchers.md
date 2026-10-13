---
name: feedback-verify-watchers
description: Every background watcher must be verified on its first sample and fail loudly; never assume a long stage is fine because a watcher is "running"
metadata:
  type: feedback
---

2026-10-02: S12 ran about 1.5 h while my watcher printed an empty status every 4 minutes (wrong job.json path and field). It hit a failure I had dismissed as "not blocking" (W220 consumer bug; any slice-consumer failure fails the whole harvest). User: "letting bugs run through long processes that waste our wall clock time ... is very much against the rules".

**Why:** a silent watcher is the same as no watcher; long stages hide defects for an hour.

**How to apply:**
- Use `plan/tools/watch_job.sh <channel> <until-regex>`. It exits on an unreadable status, a new stderr error, a failed state, or a 15-minute stall.
- Read the first sample before trusting any watcher.
- Before a known bug is called "not blocking", read the code path that decides failure (e.g. `media_pool_adapter.mjs` sliceConsumerFailures).
- Check long stages myself at least every 20-30 min.

Related: [[feedback-wall-clock-watchdog]], [[feedback-never-idle-director]].
