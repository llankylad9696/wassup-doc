---
name: luna-exact-scope
description: "Luna follows exact instructions only; every lane schematic needs Files: allowlist + Acceptance: commands, enforced by lane_build.sh"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 662d14c6-480b-4d73-95c2-1a6fd9da82d0
  modified: 2026-10-04T00:16:03.217Z
---

User (2026-10-04): "When Luna works it should work to match our strict project parameters and expectations not guessing and inventing its own things ... it should be following a pretty much exact instruction."

**Why:** On 2026-10-03/04, Luna lanes made unrequested changes that cost about 3 hours of EP001 ship cycles. W309E unwrapped `pipeline:migrate`, W354 removed the npm `mode` route, W309A bound stage context to tool names, and W356 rewrote fixture identities and broke pinned hashes. lane_build also ran only the `build/tools` acceptance tests, so the broken `node --test` engine acceptance in W356 was never run.

**How to apply:**
- Every schematic must have `Files:` lines (exact paths or globs) and an `Acceptance:` block of `node ...` lines.
- lane_build.sh refuses a schematic without them. It fails any changed file outside the allowlist ([SCOPE]) and runs every acceptance line verbatim.
- Name each change exactly. Never leave test expectations, routes or scripts to Luna's judgement.

Related: [[luna-no-decisions]], [[fast-lane-orders]], [[audit-before-proceeding]]
