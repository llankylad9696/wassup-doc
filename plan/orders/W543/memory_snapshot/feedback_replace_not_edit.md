---
name: feedback-replace-not-edit
description: Final-build cleanup prefers replacing docs wholesale and deleting old/redundant code over editing stale content in place
metadata:
  type: feedback
---

User (2026-10-03): for the final build, replace stale things with what the new system needs and delete what is old or redundant. Do not go into each file and edit it; in-place edits can leave stale artifacts.

**Why:** the user wants only the finished P00-P13 agent in the repo, with nothing stale left behind.

**How to apply:**
- Rewrite docs from scratch (AGENTS.md, CLAUDE.md, CONTINUE_HERE.md, blueprint, contracts). Delete every other doc.
- Delete S-only modules, tests and config wholesale.
- Edit in place only inside live P00-P13 code.
- Enforce the result with build/tools/test_no_legacy_references.mjs rather than trusting the edits.

Related: [[project-readiness-20261002]], [[feedback-parallel-and-clean]].
