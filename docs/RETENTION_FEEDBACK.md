# Retention feedback loop

`npm run retention:learn -- --export path.json --transcript words.json --storyboard beats.json --channel channel-name`
updates `build/channels/<channel>/retention_learned.json`. The command is local and deterministic. It does not query analytics providers or alter episode artifacts. Retention findings are advisory only; script hard checks, scores, and gate rules remain owned by their existing policy.

## Director supplied export

Use this schema for one already-published video. Times are seconds from the start of the video; retention values are percent and may exceed 100 where viewers replay a moment. Include a channel baseline curve when available. If it is absent, drop-off detection compares the local slope to a neutral zero slope and labels that fallback in the learned profile.

```json
{
  "schemaVersion": 1,
  "channel": "engineering-megaprojects",
  "videoId": "published-video-id",
  "publishedAt": "2026-09-20T00:00:00Z",
  "durationSec": 620,
  "points": [
    { "timeSec": 0, "retentionPct": 100 },
    { "timeSec": 30, "retentionPct": 78 },
    { "timeSec": 60, "retentionPct": 72 },
    { "timeSec": 90, "retentionPct": 76 }
  ],
  "channelBaseline": {
    "points": [
      { "timeSec": 0, "retentionPct": 100 },
      { "timeSec": 30, "retentionPct": 80 },
      { "timeSec": 60, "retentionPct": 74 },
      { "timeSec": 90, "retentionPct": 73 }
    ]
  },
  "chapters": [{ "title": "The reveal", "startSec": 90 }]
}
```

The export needs `videoId`, at least two ordered `points`, and `durationSec` (which can be inferred from the last point). `channelBaseline` and `chapters` are optional. Retention points are compared to the baseline by local slope; spikes are treated as possible rewatch moments, not proof of causation. Without a channel baseline, the 30-second hook hold is compared with the policy target of 70% and labeled as such.

## Transcript and storyboard inputs

The word-timed transcript accepts `words: [{"text":"word","startSec":0.1,"endSec":0.4}]` or `segments: [{"words":[...]}]`; the existing transcript `start`/`end` fields are also accepted in seconds. The storyboard must contain `beats`, `sections`, or `items`, each with a positive `startSec` plus `endSec` or `durationSec`. Optional beat fields include `kind`, `treatmentId`, `sotId`, `narration`, `musicSection`/`musicRole`, `visualChangeRate`, `visualChangeCount`, `shots`, `openLoops`, and `chapterStart`.

The analyzer maps drop-offs, rewatch spikes, 30-second hook hold, and chapter boundaries to their beat, then records effect estimates for beat kind, treatment, SOT, pace band, average sentence length, visual-change band, music section, and open-loop presence. Profile samples are deduplicated by `videoId`; reprocessing a video replaces its prior sample. Only features seen in at least `feedback.minimumVideos` distinct videos and meeting the effect/confidence thresholds produce ranked advisories. Raw curves and transcript text are not copied into the profile; input hashes and per-video feature summaries are retained.

`script:retention` accepts `--channel <name>` or `--learned-profile <path>` to append learned advisories to its report. Learned advisories never change pass/fail status or the hard-rule score.
