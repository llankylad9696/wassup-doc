# W465 EP001 forward audit P02-P13 (director, 2026-10-10; parallel to ship 41b)

Kind: diagnosis

EP001 (channels/titanic-works) has only P00; P01 is being fixed through ship 41b. P02-P13 have never run live on EP001.
Standing rules: "shadow-run real state ahead of the live job" and "dry-run ALL remaining gates before resume; fix in one batch".

You are architect + diagnostician (Astra). Work ONLY on a private copy: create .tmp/W465-shadow/ by copying the channel's
build/ (config, channel_project.json, production_mode.json, runtime/pipeline/EP001, qualification/lineage files) — never
write to ../channels/titanic-works, never start autopilot/supervisor, never call paid/live providers (no network model or
media calls; quota-free local checks only). Avoid heavy test suites while a ship_release.sh/preship/engine:release process
runs (check first).
For each stage P02..P13, from code (build/tools/p*.mjs, build/tools/lib/p_*.mjs, p_readiness.mjs, EXECUTION_MAP.json):
1. List its prerequisites (inputs, routes/providers + qualification, credentials presence by NAME only, quotas, tools such as
   hyperframes/ffmpeg/whisper, disk, user-locked inputs like the AI33 voiceId in narration_profile.json) and check each
   against the copied real EP001 state and this machine (read-only probes, tool --version).
2. Run whatever offline readiness/gate dry-runs exist for that stage on the copy (p_readiness, stage --dry-run flags,
   fixture e2e like build/tools/test_pipeline_e2e_fixture.mjs) and record PASS/BLOCKED with the exact error.
3. Produce plan/orders/W465/W465_forward_audit.md: table stage | prerequisite | status | evidence | exact fix (file +
   change) | needs user? (e.g. voice id, keys). Group fixes into one batch the director can ship once.
Do not modify engine files. No commits.
