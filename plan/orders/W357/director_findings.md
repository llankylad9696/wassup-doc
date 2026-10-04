# Director findings from the real P00 canary on the scratch copy (2026-10-04, release 84672f3)
1. P00 BLOCKED MISSING_FIELD "channel project must explicitly select profileId": channels/titanic-works/build/channel_project.json
   has no profileId (p_stage_runtime.mjs:75, p00_bind_qualify.mjs:11). channel_init / channel_profile approve never write it.
2. P00 BLOCKED SCHEMA_MISMATCH "selected channel profile pointer is missing or malformed": channel_profiles.json stores the
   full ChannelProfileV2 inline under profiles[id] (written by channel_profile.mjs approve), but p_stage_runtime.mjs:76
   requires profiles[id] = {path, sha256} pointing to a profile file. Two lanes implemented different contracts.
3. Supervisor discards the P stage error: P00 wrote PipelineStageResultV1 {status:BLOCKED, error.message}, but with
   episodeId/jobId/runId null (error before context), so the supervisor treats it as invalid and records only "p00 exit 1".
   A BLOCKED result must keep its error message in the job failure and repair brief.
