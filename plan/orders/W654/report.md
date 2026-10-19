# W654 implementation report

## Step results

1. Added the exported frozen `CLAUDE_LOCAL_ENVELOPE` constant in `claude_local_client.mjs` and used it in `callClaudeLocal`'s return envelope.
2. Imported that constant in `p_editorial_options.mjs`; added the narrow bridge-to-editorial label mapper and applied it only to the Opus route. Other labels pass through to `finish()`.
3. Added regression tests for a bridge-labeled Opus response and a foreign Codex-labeled response. The bridge response is accepted as `claude-local` / `claude-desktop-session`. The foreign response produces a thrown `PROVIDER_SHAPE_ERROR`; the journal records that code on the Opus attempt. There is no fallback because non-capacity shape errors fail closed.

## Acceptance commands

- `node --check build/tools/lib/claude_local_client.mjs` — exit 0; last line: no output.
- `node --check build/tools/lib/p_editorial_options.mjs` — exit 0; last line: no output.
- `node --check build/tools/test_p_editorial_options.mjs` — exit 0; last line: no output.
- `node build/tools/test_p_editorial_options.mjs` — exit 0; last line: `ℹ duration_ms 4598.0703` (7 passed, 0 failed).
- `node build/tools/test_claude_local_client.mjs` — exit 0; last line: `SKIPPED: file absent`.
- `node build/tools/test_p03_visual_plan.mjs` — exit 0; last line: `SKIPPED: file absent`.
- `git status --short` — exit 0; last line: `?? plan/orders/W654/report.md`. The output contains only the three implementation files and this report.

