# P09 audio policy proposal (PAudioPolicyV1) - awaiting user approval

P09 refuses to plan audio until P00 freezes a user-approved PAudioPolicyV1
(build/schemas/PAudioPolicyV1.schema.json). No policy file exists yet. This is the director's
proposal, built from DECISIONS.md "Audio" (Suno ambience via AI33, fresh per episode, instrumental;
SFX from owned kit / HyperFrames / Freesound / Openverse) and the 2026-10-08 W435 finding that
Freesound API terms are not free for commercial use.

| Field | Proposed value | Why |
|---|---|---|
| policyId | `titanic-works-audio-v1` | channel-scoped |
| locale | `en` | narration language |
| sourceClasses | `suno-ai33-ambience`, `owned-sfx-kit`, `hyperframes-sfx`, `openverse-cc0-cc-by` | DECISIONS.md audio row; Freesound excluded until commercial terms are cleared |
| allowedSilenceReasons.music | `cold-open-impact`, `archival-sound-priority`, `emotional-pause` | silence is a deliberate choice, recorded per cue |
| allowedSilenceReasons.sfx | `narration-density`, `archival-sound-priority` | |
| bedDensityByChapter | `default: 1` (one ambience bed per chapter) | fresh bed per chapter, no loop fatigue |
| sfxDensityLimitPerMinute | `6` | punctuation, not clutter |
| narrationGainDb | `0` | reference level |
| bedGainDb | `-22` | bed sits well under voice |
| sfxGainDb | `-12` | audible accents |
| duckingDb | `-10` | bed ducks under narration |
| maxIncrementalCostUsd | `0` | schema constant: zero-cost only |
| userAuthorityHash | sha256 of the user's exact approval statement | recorded when approved |

Open questions for the user:
1. Approve as-is, or change any value?
2. Freesound: keep excluded (current terms say commercial use is negotiated case by case), or ask
   Freesound for commercial terms?
