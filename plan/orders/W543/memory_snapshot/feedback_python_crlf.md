---
name: feedback-python-crlf
description: "On this Windows machine, Python text-mode writes turn LF repo files into CRLF; use the Edit tool or open(..., newline=\"\")"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 4a08013a-29e0-4c22-ac91-5c8c7498b94f
  modified: 2026-10-09T17:44:25.425Z
---

Python `open(p,"w")` on Windows rewrites every line ending as CRLF. On 2026-10-09 this silently turned
ship_release.sh, stage_timing.mjs, stage_runner.mjs, duration_budgets.json, PRODUCTION_EXECUTION_BLUEPRINT.md and
verify_project_hardening.mjs into CRLF. Tests that search for "\n}\n" failed, and the failure cost a bootstrap cycle.

**Why:** the repo is LF. Byte-exact tests and gate hashes read files from disk.

**How to apply:**
- Prefer the Edit tool.
- In Python, use `open(p, "w", encoding="utf-8", newline="")`.
- Bash heredocs and sed also unescape `\n` and `\(`, so use Edit for regex or backslash text.
- After any scripted edit, check the file with `git diff --stat`: a full-file rewrite means the line endings changed.
