# build/config — gate DATA, not settings

Every file here is **HARDCODED-tier gate data**. Editing one requires user reapproval in a real terminal.
Present the diff and the motivating defect; never self-approve.

## Why this directory is dangerous

These files are *what the gates check against*. Weakening a value here silently disables a gate while
every downstream check keeps reporting PASS — the exact incident `lib/gate_integrity.mjs`'s header
documents, where an agent blocked by a gate edited the gate instead of fixing the problem.

Worse, gate data can go dead by **omission**. `audit_geometry.json` listing card types that no longer
exist meant the readability, dwell-time and text-overflow gates evaluated zero cards on 7 of 8 chapters
while printing PASS. `audit_contrast.json` being absent entirely made two contrast gates no-ops.

**So: when you add a card type, provider, tier, or media class anywhere in the pipeline, the matching
entry here is part of the change, not a follow-up.** Gate CODE without gate DATA is a decorative gate.

## Rules

- Verify JSON parses after every edit:
  `node -e "JSON.parse(require('fs').readFileSync('<file>','utf8'))"`.
- Never relax a threshold, floor, or `mandatory: true` to make a failing run pass. Fix the run.
- `credited_excerpt_policy.json` (6s lane) and `youtube_transformative_policy.json` (9s lane) are separate
  and deliberately different. Never edit one to match the other.
- Values that exist in more than one place must have one source of truth. Prefer deriving from
  `provider_registry.json`'s `policy.fallbackOrder` over restating a tier list.
- Keep every field a tool actually reads. Human notes belong in the matching `*.md`, not in hashed config.
