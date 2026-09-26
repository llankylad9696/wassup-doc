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

## Revise an active job

Do not replace files in a claimed job directory or edit its `job.json`. Publish an immutable,
monotonically numbered revision through the CLI; publication writes a hidden directory under this
inbox, validates all inputs, then renames it to the visible revision directory atomically:

```powershell
node build/tools/publish_job_revision.mjs --job-id titanic-works-v1 --episode EP001 --revision 1 --reason "director-approved narration and structure update" --audio .tmp/voice/v10_job/narration.mp3 --script .tmp/voice/v10_job/script.md --transcript .tmp/voice/v10_job/narration.transcript.json --structure research/channels/engineering-megaprojects/video1/script/v10/structure.json
```

The publisher reads the existing active job identity but writes only a new hidden staging folder
and the final `production/inbox/titanic-works-v1.rev-1/` directory; it does not edit the active
job, reservation, or control plane. Use the next integer after the currently adopted revision.
After publication, the persistent `npm.cmd run autopilot -- --watch` supervisor claims its normal
job lease and adopts the next revision automatically. There is no separate adoption command.

Optional `--sot <file>` supplies a revised SOT manifest with referenced media copied into the
published revision. The CLI verifies job ID, episode, the next revision number, media/script
formats, W81 structure shape, SOT containment, spoken-text policy, and at least 98 percent
script-to-ASR alignment after shared spoken-text/ASR token normalization. Spoken narration may not
contain digits. The transcript's recognized words must align to the script; an embedded self-claimed
audio hash is checked when present, but the spoken-text match itself is the required alignment
evidence. Only include a transcript for the exact revision audio.

The persistent supervisor notices only the next `<jobId>.rev-<n>` while holding the active job's
lease. It stages the
revision under `production/jobs/<jobId>/revisions/r<n>`, verifies the published input hashes again,
and invokes supervisor-bound intake with `--replace`. The existing reservation remains in place.
Intake updates the global input binding and copies the declared structure to
`scripts/EP###/structure.json`; S06 consumes that episode copy and binds its hash to the authored
beats. The supervisor records `revision`, source hashes, `{revision, from, to, reason, at}` in job
state and `revision_ledger.json`; `build/stage_journal.json` records the revision and marks changed
stages superseded. A durable pending checkpoint allows the same adoption to resume after
interruption.

Only stages whose W65 declared input fingerprints changed are invalidated. The normal audio input
change invalidates S05 transcription and S06 authoring. Script-only changes leave S05 current; later
stages remain current when their declared inputs are unchanged. A current terminal review-quality or
rights failure in an unaffected stage remains terminal. The supervisor clears the failure and its
retry counters only when the failed stage's fingerprint changed. The reservation is never released
by input revision.
