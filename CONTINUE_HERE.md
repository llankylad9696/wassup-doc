# Continue Grocery Verdict Production

This is the one-page entry point for Claude and Codex when the user says “continue,” “resume,”
or “pick up where the other agent stopped.”

## Mandatory startup sequence

1. Set `PRODUCTION_AGENT` to the current agent name.
2. Read, in order:
   - `AGENTS.md`
   - `CLAUDE.md`
   - the current schema-v3 section at the top of `PRODUCTION_MASTER.md`
   - `PRODUCTION_EXECUTION_BLUEPRINT.md`
   - `production/EXECUTION_MAP.json`
   - `PIPELINE_STATE.md`
   - `build/STAGE_STATUS.md`
3. Run:

   ```powershell
   npm.cmd run resume
   node build/tools/refresh_episode_cursor.mjs
   ```

4. Read `build/episode_cursor.json`.
5. Read every file listed in its `contextFiles.requiredNow` array.
6. If its stage has a fresh heartbeat, do not duplicate it. Monitor its item cursor.
7. If interrupted, resume the exact command in `stage.exactCommand` using the smallest
   incomplete item scope.
8. If no stage is active, execute only the first incomplete stage identified by the cursor and
   `PIPELINE_STATE.md`.
9. Refresh the cursor before and after every stage.
10. Update and commit `PIPELINE_STATE.md` at verified milestones so the other agent needs no
    private chat context.

Never infer completion from chat, filenames, or an old final. Evidence hashes, stage records,
review attestations, and the current execution-map transition decide what is complete.

