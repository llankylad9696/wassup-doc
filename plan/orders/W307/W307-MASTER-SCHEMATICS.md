Kind: architecture
Worker: gpt-6-astra
Title: One-shot master schematics for the whole W270 build (Astra reads the code once; Luna implements everything)

Why: Agent.Space quota is limited until it resets. Astra's intelligence must be captured ONCE, in complete code-grounded
schematics, so Luna lanes (Codex B) can implement every remaining order without further Astra calls. Earlier single-shot
specs written without reading the code made Luna stop (named functions/insertion points that do not exist; undecided
mappings) - see the Luna reports and amendments under plan/orders/W272..W299 (*.report.md, *.amend*.md, *.review*.astra.md).

Read first: plan/orders/W270/STAGE_PLAN.astra.md, ADDENDUM.astra.md, CONSTRAINT_PRODUCTION_MODELS.md, SCHEDULE.md,
plan/orders/W271/BASELINE_FINDINGS.md, every order file plan/orders/W272..W304/*.md and plan/orders/W299 (Gemini review
scheduler, user-published limits). Then READ THE ACTUAL CODE you design against (this worktree is current main, including
the 16 integrated held patches). In-progress Luna drafts exist in ../W272, ../W273, ../W276, ../W284, ../W286 (read-only for
you): decide for each whether to keep, fix or redo.

User decisions (final): word-level alignment is the pacing truth (no phonemes); production runs only on Opus 5.5
(editorial decisions on compact pre-filtered options, per-episode budget) and Luna on Codex A/B (bounded scoring/
extraction); Gemini observes only; qualify ALL 62 treatments; channel builder + visual signature with mandatory
essentials; two-pass P07 (base + overlay); reasoning effort medium/high only; never remove providers; free tiers only.

Deliver, in this worktree, committed nowhere (the director copies them):
1. plan/orders/W270/SCHEMATICS/INDEX.md - shared contracts every lane must use: module paths, exported function
   signatures, schema files and their fields, artifact names, error codes, config keys, test file names. One source of
   truth so parallel lanes stay consistent.
2. plan/orders/W270/SCHEMATICS/WNNN.astra.md for EVERY remaining order (W272-W304, W294, W299; skip none). Each:
   Decisions; Files (real paths, verified to exist or explicitly new); exact functions/exports/config keys with
   signatures; Steps (mechanical); Tests (file, cases, exact assertions); Acceptance commands; a Review checklist of
   concrete verifiable checks (so no further Astra review is needed); Dependencies (which schematics' outputs it consumes);
   Draft disposition (for W272/W273/W276/W284/W286). No open choices anywhere: if something must be decided, decide it.
3. plan/orders/W270/SCHEMATICS/WAVES.md - the implementation order for Luna lanes (max 6 concurrent on Codex B), merge
   order, and the integration-time suites per wave.
Write compactly; completeness matters more than prose. Do not implement engine code. End the report with
`W307-READY-TO-SHIP: yes|no`.
