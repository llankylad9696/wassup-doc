# Autopilot intake

Create one directory per job, containing `job.json`, the final MP3, and the final Markdown or text script. `job.json` is channel-neutral:

```json
{"jobId":"2026-08-briefing","inputs":{"audio":"narration.mp3","script":"script.md"}}
```

`episode` is optional and is reserved atomically when omitted. The supervisor’s one runtime front door is `npm.cmd run autopilot -- --watch`. Configure `productionMode` once in `production/SUPERVISOR_POLICY.json`; a missing mode fails closed.
