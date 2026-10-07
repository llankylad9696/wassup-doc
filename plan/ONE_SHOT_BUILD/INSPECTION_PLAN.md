# Inspection slices (run in parallel; read-only; each writes plan/ONE_SHOT_BUILD/inspect/<ID>.md)

Code under inspection = the CANDIDATE tree `.worktrees/EP001-readiness` (branch codex/ep001-readiness-candidate,
dd7b83b + uncommitted W393-W413 work). Also `.worktrees/W383` (7a50cfb, lineage), main `codex/astra` (lacks both).
Real channel `../channels/titanic-works` and scratch `.tmp/rehearsal/titanic-works` (real EP001 data) are READ ONLY.
Git in worktrees: `git -c safe.directory=* -C <path>`. No network, providers, releases, commits, `git checkout`,
.env reads. Offline `node --test` in the candidate allowed to confirm a suspicion.
Prior evidence to reuse, not redo: plan/orders/EP001-READINESS-SWEEP/intelligence.md (R1-R14),
plan/orders/W365/W365.inventory.md (S lessons), plan/HANDOFF_CLAUDE.md, handoff UPDATEs 140-151, W370 (Codex CLI has
no output cap: production Luna admission refused at P01/P05/P07/P09/P12), W383 lineage decision, W403 (P12 hold).

Per stage in the slice, report: purpose; exact inputs (files, schema, producer); outputs (files, schema, consumer);
dependencies and runtime/provider assumptions; persisted state; success and refusal conditions; handoff contract
and whether producer and consumer actually agree (check field names/shapes in code); tests (name; synthetic /
fixture / integration / live); missing tests; applicable S lessons (W365 ids) and whether P carries them (file:line);
gaps, each classified per MANDATE.md with file:line evidence; recommendation retain/correct/simplify/replace/rebuild;
proposed exact contract; live evidence required (exact zero-cost operation, expected result). Evidence, not guesses.

- I1: P00-P03 (job/production mode, retained boundary, intake, profile/capability; P01 script evidence + Luna
  admission; P02 narration alignment; P03 requirements). Include why EP001's job is repair-required at P00.
- I2: P04-P06 (discovery, providers and qualification, W383 lineage + migration root, P05 checks incl. Luna,
  P06 inventory gate and recovery).
- I3: P07-P10 (allocation + independent review, P08 gap resolution, P09 audio plan/audition route, P10 lock).
- I4: P11-P13 (GPU chapter render, P12 delivery: actual-media review, watchthrough, packaging research, thumbnails,
  concat, upload master; P13 finalize/purge). Include W403 field mappings.
- I5: cross-cutting: candidate integration state (dirty candidate vs W383 vs main), release/sync/adoption, control
  packet lifecycle, ship_release/ship_rehearsal, supervisor/autopilot, retries, migration guard, protected
  evidence, gate integrity, lane tooling, test suite health.
- I6: S-system lesson register: every W365 fact plus any lesson W365 missed (archive/docs, order reports,
  docs/CHANNEL_LAUNCH_PLAYBOOK.md), each mapped to P: CARRIED (file:line + test) / PARTIAL / MISSING / SUPERSEDED.

Then the director consolidates I1-I6 into REPORT.md, freezes Luna packages, and dispatches up to six Luna lanes.
