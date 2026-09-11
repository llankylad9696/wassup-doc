# Autopilot intake

Initialize and verify the workspace ProfilePack first; the publisher fails closed if its hash-bound channel provenance receipt is missing or stale. Then submit a production job through the channel-neutral publisher instead of hand-authoring the inbox directory:

```text
npm run profilepack:init -- <profile-pack.json>
npm run profilepack:verify
```

Then publish the exact local inputs:

```text
npm run production:submit -- --job-id <stable-id> [--episode EP###] --audio "C:\path\final.mp3" --script "C:\path\final.md"
```

The publisher requires a final MP3 plus a Markdown or text script. It copies those exact bytes into a hidden staging directory under `production/inbox`, verifies the copied hashes, writes the canonical `job.json` manifest last, then atomically renames the complete directory to `production/inbox/<jobId>`. A visible target collision is always refused, including an exact duplicate; resubmission therefore requires a new job id or an explicit operator cleanup of the prior job lifecycle.

`job.json` remains channel-neutral:

```json
{"jobId":"2026-08-briefing","inputs":{"audio":"narration.mp3","script":"script.md"}}
```

An explicit episode is optional:

```json
{"jobId":"2026-08-briefing","episode":"EP777","inputs":{"audio":"narration.mp3","script":"script.md"}}
```

## Atomic publication for the persistent watcher

Treat the final rename as the publication event. Only the visible final directory is eligible for autopilot intake; `.incoming-*` directories are intentionally invisible to the supervisor. The publisher owns no episode reservation, supervisor lease, provider execution, production proof, or completion state.

For compatibility with existing producers, a visible directory without `job.json` is treated as waiting/incomplete and is not claimed. It does not block any sibling visible directory whose `job.json` has been published. A visible directory with a valid `job.json` is claimable. A published but malformed `job.json` is claimed and durably recorded as an `invalid-manifest` failure.

When `episode` is omitted, episode reservation remains the supervisor's authority. The supervisor's one runtime front door is `npm.cmd run autopilot -- --watch`. Configure `productionMode` once in `production/SUPERVISOR_POLICY.json`; a missing mode fails closed.
