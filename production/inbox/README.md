# Autopilot intake

Create one directory per job, containing `job.json`, the final MP3, and the final Markdown or text script. `job.json` is channel-neutral:

```json
{"jobId":"2026-08-briefing","inputs":{"audio":"narration.mp3","script":"script.md"}}
```

## Atomic publication for the persistent watcher

Treat the final rename as the publication event. Create a hidden staging directory inside
`production/inbox` (for example, `.incoming-<unique-id>`), copy the narration and script into it
completely, write `job.json` completely, then atomically rename that finished directory to its
final visible job directory. Only the visible final directory is eligible for autopilot intake.

For compatibility with existing producers, a visible directory without `job.json` is treated as
waiting/incomplete and is not claimed. It does not block any sibling visible directory whose
`job.json` has been published. A visible directory with a valid `job.json` is claimable.
A published but malformed `job.json` is claimed and durably recorded as an `invalid-manifest`
failure. The schema above is unchanged; this publication contract adds no creative fields.

`episode` is optional and is reserved atomically when omitted. The supervisor’s one runtime front door is `npm.cmd run autopilot -- --watch`. Configure `productionMode` once in `production/SUPERVISOR_POLICY.json`; a missing mode fails closed.
