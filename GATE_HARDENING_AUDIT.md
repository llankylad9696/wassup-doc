# Grocery Verdict HARDCODED Gate Follow-up

Date: 2026-07-19  
Status: human review required before editing the named HARDCODED files  
Production impact: neither item blocks EP001 sourcing, review, storyboard, or composition

## Why this file exists

The live pipeline audit found two remaining orchestration/cleanup defects in files listed in
`GATE_FILES_HARDCODED`. Agents must not edit those files or run gate reapproval themselves.
This document defines the smallest intended patch so the user and either agent review the same
change. It is not approval and does not weaken any pass criterion.

## H1 — semantic-QA assembly yield is implicit instead of explicit

Files requiring a reviewed patch:

- `build/tools/run_episode.mjs`
- corresponding HARDCODED architecture regression assertions

Current behavior:

1. The guarded wrapper slices, audits, and renders.
2. It launches `audit_visual.mjs`.
3. `audit_visual.mjs` calls semantic verification.
4. On a first run there is no extracted/reviewed semantic sheet, so VISUALQA fails.
5. The summary reports a failed VISUALQA producer; the agent must infer that it should extract
   frames, review them, verify them, and ask the user to rerun the wrapper.

Required behavior:

1. After RENDER, check whether current hash-bound semantic evidence verifies.
2. If it does not exist, run semantic frame extraction through a journaled child stage.
3. Write `RUN_SUMMARY.md` with a distinct machine-readable classification:
   `producer=SEMANTIC_REVIEW`, `next=agent-review-current-semantic-sheet-then-rerun-wrapper`.
4. Exit before pixel VISUALQA and concat. This is a deliberate review yield, not a generic
   producer failure.
5. On the rerun, reuse unchanged slice/render fingerprints, verify the newly reviewed semantic
   evidence, then continue visual QA, concat, metadata, and final verification.
6. Never auto-author semantic verdicts inside the wrapper, never accept stale sheet hashes, and
   never add a skip flag.

Regression evidence required:

- first guarded run with no semantic pass extracts the current sheet and yields the exact
  `SEMANTIC_REVIEW` classification;
- current PASS evidence continues without re-extraction;
- stale/mismatched evidence yields review again;
- any FAIL verdict blocks visual QA and concat;
- rerun reuses unchanged chapter render fingerprints;
- direct render/concat remains refused.

## H2 — accepted reset leaves the live cursor behind

Files requiring a reviewed patch:

- `build/tools/reset_episode.mjs`
- corresponding HARDCODED reset/architecture regression assertions

Current behavior:

`build/episode_cursor.json` is fail-closed: its refresh tool rejects mode, plan, progress, or
episode mismatches and atomically overwrites it. Therefore it cannot make a later episode pass.
However, the accepted-reset deletion list does not explicitly remove it, so the workspace is
not genuinely clean after the two-phase final acceptance.

Required behavior:

- add `build/episode_cursor.json` to the accepted-reset build targets;
- retain no cursor from the completed episode;
- preserve the final MP4 and reusable project infrastructure exactly as the current reset
  contract specifies;
- do not broaden deletion outside the existing episode-scoped reset contract.

Regression evidence required:

- reset removes the cursor;
- reset preserves `videos/EP###/EP###_FINAL.mp4`;
- reset removes the completed episode's plan/progress/review/storyboard/run artifacts;
- a new mode declaration plus cursor refresh cannot see any prior episode item state.

## Approval and reapproval sequence

1. The user explicitly approves H1 and/or H2 from this audit.
2. An agent implements and commits only the approved change.
3. The user reviews that commit and then runs:

```powershell
npm.cmd run mode -- --reapprove-gates --reason "Approved explicit semantic-review assembly yield and accepted-reset cursor cleanup"
```

The command must not be run by Claude or Codex.
