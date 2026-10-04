Kind: audit
Worker: gpt-6-astra
Title: One-shot EP001 run-readiness audit of the P00-P13 path against the REAL migrated EP001 state

READ-ONLY. Do not edit any file. Write only your report.

Goal: list EVERY defect that will stop or corrupt the Titanic Works EP001 run from P00 through P13, in one pass, so the
director fixes them all in one batch. Five integration defects were found one at a time on 2026-10-04 because the
P00-P13 overhaul was only tested on fresh fixtures, never on real legacy-migrated channel state.
Already found and fixed (verify the fixes, do not re-report unless still wrong):
1. P dispatch joined production/jobs/<jobId>; the EP001 job lives in production/jobs/titanic-works-v1 with
   jobId titanic-works-v1-hoover-dam (fixed: job_store.jobDirectoryForEpisode in p_pipeline_supervisor.pipelineStageCommand,
   stage_runner P branch, p_stage_runtime, stage_context.requirePStageContext jobDir).
2. recordManifestFailure replaced the manifest jobId with the directory name (fixed).
3. migration plan hash included the stage_runner journal files (fixed: identityRows).
4. migrate CLI plan-hash prefix; migrate refusing its own wrapper stage; S12 side-lane assertion on the P map (fixed).
5. requireStageContext stage-name binding only for P producers (fixed).

Inputs (read them directly):
- Engine: this worktree (HEAD). Key files: build/tools/stage_runner.mjs, build/tools/lib/stage_context.mjs,
  build/tools/lib/p_stage_runtime.mjs, build/tools/lib/p_stage_gates.mjs, build/tools/lib/p_pipeline_supervisor.mjs,
  build/tools/lib/p_recovery_resolver.mjs, build/tools/lib/p_retained_adapters.mjs, build/tools/lib/p_pipeline_migration.mjs,
  build/tools/lib/autopilot_supervisor.mjs (P branch of runStageBoundary, claim, persist, recordManifestFailure),
  build/tools/autopilot.mjs, build/tools/p00_*.mjs .. p13_*.mjs, production/EXECUTION_MAP.json, build/schemas/P*.json.
- REAL channel state, already migrated by the rehearsal (a scratch copy, safe to read):
  C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.tmp/rehearsal/titanic-works
  especially production/jobs/titanic-works-v1/job.json (+ migrations/, revisions/r1/), production/reservations/EP001,
  production/inbox/titanic-works-v1-hoover-dam.rev-1, build/intake/retained_boundary_EP001.json, build/stage_journal.json,
  build/episode_cursor.json, build/config/channel_profiles.json, build/qualification/treatments/.
- The real channel (same state, unmigrated job may differ): C:/Users/munya/Desktop/TQP hyper/channels/titanic-works

Method: for each stage P00..P13 in order, trace dispatch (supervisor -> pipelineStageCommand -> stage_runner P branch ->
p_stage_runtime -> producer -> receipt/result validation -> supervisor completion) and check every assumption against the
REAL files above: path joins on jobId vs directory, identity fields, required input files that the retained legacy state
does or does not provide (P01-P03 consume retained S-era script/narration/alignment artifacts: confirm each retained
artifact path and schema actually exists in the migrated state), provider/route config each stage needs, schema
mismatches, stale inbox revisions, lease/journal interactions, gates that read legacy fields, and anything that fails
closed on real data. You may run read-only node snippets (import a module, call a pure function on the real files).

Report format (plan/orders/W357/W357.report.md):
- One numbered row per defect: stage, file:line, the failing assumption, evidence from the real files, and the EXACT fix
  (code-level, minimal, no redesign). Mark each BLOCKER (stops the run) or CORRUPTS (wrong output) or RISK.
- Then: stages you verified clean, with the evidence you used.
- Then: any input the user must provide (none expected; say so if none).
End with `W357-AUDIT-COMPLETE: yes`.
