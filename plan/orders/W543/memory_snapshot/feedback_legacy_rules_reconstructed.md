---
name: legacy-rules-reconstructed
description: "Older standing user rules (pre-overhaul) rebuilt from their index one-liners after the 2026-09-23 profile reset — detail lost, rules still binding"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 662d14c6-480b-4d73-95c2-1a6fd9da82d0
  modified: 2026-09-23T19:09:07.253Z
---

Rebuilt from the MEMORY.md index after ~/.claude was wiped on 2026-09-23 (original files lost):
- Autonomous pipeline fixes: user grants full autonomy to fix/debug mid-run without asking; gate-integrity rule still stands.
- Adaptive, not hardcoded: fixes must adapt per script/segment, never hardcode to one episode, never break the fixed architecture.
- Re-approve gates command format: always give the full `$env:PRODUCTION_AGENT="user"` + npm command block, never the bare npm line.
- Commit before gate reapproval: reapproval pins against the last git commit, not the working tree — commit edited HARDCODED files before handing over the command.
- Don't advance incomplete steps: never mark a task done until new code is wired to a real, live execution path, not just scaffolded.
- Periodic progress checks: proactively check long background processes (~every 15 min), don't wait to be asked.
- Repo migration: Wassup Doc got its own .git on 2026-07-22, split from TQP hyper (old repo may still exist as backup).
- Generated images are produced in-house autonomously (superseded the old manual hand-off default); current route per [[provider-routing-storage-decisions]].
- Three-provider LLM architecture memory is SUPERSEDED by [[provider-routing-storage-decisions]] (DeepSeek/Qwen deprecated).
