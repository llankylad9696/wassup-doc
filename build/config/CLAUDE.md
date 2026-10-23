# build/config — gate DATA, not settings

Every JSON file here must be registered in `lib/gate_integrity.mjs`. Static policy and validator data
belongs in **HARDCODED** and requires user reapproval in a real terminal. **AUTO** is limited to
explicitly named observational snapshots or adoption catalogs with a tested updater; their updates
must remain append-only or independently validated. Unregistered config is a gate defect. The tier lists
themselves live in `lib/gate_file_tiers.mjs`, which `lib/gate_integrity.mjs` loads on first use (W574).

## Why this directory is dangerous

Most files here are *what the gates check against*. Weakening a value here silently disables a gate while
every downstream check keeps reporting PASS — the exact incident `lib/gate_integrity.mjs`'s header
documents, where an agent blocked by a gate edited the gate instead of fixing the problem.

Worse, gate data can go dead by **omission**. `audit_geometry.json` listing card types that no longer
exist meant the readability, dwell-time and text-overflow gates evaluated zero cards on 7 of 8 chapters
while printing PASS. `audit_contrast.json` being absent entirely made two contrast gates no-ops.

**So: when you add a card type, provider, tier, or media class anywhere in the pipeline, the matching
entry here is part of the change, not a follow-up.** Gate CODE without gate DATA is a decorative gate.

Provider contract snapshots, provider documentation snapshots, registered domain strategies, and
user-adopted catalogs are mutable only through their registered updater/adoption routes. Their exact
AUTO-tier paths are listed in `lib/gate_file_tiers.mjs`; no other config may be left unclassified.

## Rules

- Verify JSON parses after every edit:
  `node -e "JSON.parse(require('fs').readFileSync('<file>','utf8'))"`.
- Never relax a threshold, floor, or `mandatory: true` to make a failing run pass. Fix the run.
- `credited_excerpt_policy.json` (15 s fair-use lane since 2026-10-23) and `youtube_transformative_policy.json` (9s lane) are separate
  and deliberately different. Never edit one to match the other.
- Values that exist in more than one place must have one source of truth. Prefer deriving from
  `provider_registry.json`'s `policy.fallbackOrder` over restating a tier list.
- Keep every field a tool actually reads. Human notes belong in the matching `*.md`, not in hashed config.
