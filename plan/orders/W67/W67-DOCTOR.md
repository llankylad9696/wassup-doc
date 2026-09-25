# Work order W67-DOCTOR — channel doctor: validate every stage's config and inputs before a job is published

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna xhigh (Fast). Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra.

## Authorization
Continuity satisfied — proceed; HEAD may advance while you work (bound to the work_orders entry, not a commit). Authorized (work_orders id "W67-DOCTOR" in .codex/control-packet.json; standing user amendment + Video 1 amendment). Local-only: no network, no paid calls, no live provider calls; credential checks by NAME only through build/tools/lib/env.mjs, never values. No git commits (the director commits), do not edit the control packet. Tests fixture-only in os.tmpdir(). Concurrent: W65-INPUTRETRY and W66-RELEASETRAIN — don't edit their files.

## User direction (2026-09-25, verbatim)
"is our retry and project continuation setup the best for our plans? I mean having to repin gates always etc is ther a better way we aren't doing or something to improve so it works more reliably, more efficiently, faster, and better than the current setup i mean that for all stages and considerations that was the whole point of this engine overhaul"

## Evidence
Titanic Works Video 1 failed at startup twice (missing .env pointer handling, optional skills counted as stale) and then failed S05 because build/intelligence/channel_profile.json `audience.language` was a descriptive sentence instead of a locale — each discovered only when that stage ran, each costing a full validate/re-pin cycle.

## Task
Build `npm run channel:doctor -- [--job <inbox dir>]` (stage_runner-wrapped per build/tools/CLAUDE.md): for every stage S01–S30 in production/EXECUTION_MAP.json, statically validate what that stage will need from channel config and job inputs, without running the stage: locales (AssemblyAI/TTS normalizers), narration profile locked + voice id present, channel standards bound and valid, domain strategy registered, brand/format docs present, required credentials resolvable (names only), skills/providers the stage routes to available, creative-author route (claude-local) declared/reachable, job inputs (audio duration vs transcript, script spoken-text validation honoring VISUAL/ON-SCREEN labels, SOT/clips manifests schema-valid), disk budget. Declare each check next to its stage (map metadata or a checks registry) so new stages add checks in one place. Output build/doctor/report.json + a readable summary with per-stage PASS/FAIL and the exact fix. The supervisor runs it on claim before startup; a FAIL parks the job as blocked-infrastructure with the report path (no stage attempt), and a later claim re-runs it. Tests with fixture channels (bad locale, unlocked voice, missing standards, script digits, missing credential name) plus a passing fixture. Register in gate_integrity; list protected files changed.

## Final message (<220 words)
Checks per stage, how it runs (manual + supervisor), tests, protected files changed.
