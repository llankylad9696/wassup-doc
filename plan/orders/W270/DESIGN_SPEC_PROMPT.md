# Request: decision spec for one lane order (Astra decides; Luna implements)

Policy (user, 2026-10-02): Astra makes every decision; a Luna lane then implements exactly what you specify. Luna makes
NO decisions: if your spec leaves a choice open, Luna will refuse or guess, both unacceptable. So the spec must be
complete and unambiguous.

Write the implementation spec for the order below. Use the attached plan, inventory (real file paths, functions,
configs) and any prior draft diff (an unreviewed earlier attempt; keep only what is correct, say which parts).

Return markdown with exactly these sections:
1. Decisions: every design choice made, one line each, with reason.
2. Files: each file to create/modify (real repo paths; tests are build/tools/test_*.mjs direct node files), and for each
   the exact functions/exports/config keys to add or change, with signatures and JSON schema fields.
3. Steps: ordered, mechanical implementation steps.
4. Tests: each test file, its cases and the exact assertions; which suites the director runs at integration
   (child-process suites fail with spawn EPERM inside lanes).
5. Acceptance: the commands that must pass and the report line `WNNN-READY-TO-SHIP: yes|no`.
6. Out of scope.
Production constraint: routes only Opus 5.5 (claude-local) and Luna (Codex A/B); no Astra/Sol production route; effort
medium/high only; lanes have no provider keys (build CLI probes the director runs). Keep it as short as completeness allows.
