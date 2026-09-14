# Build-1 S0-S30 and Media Audit

## Current checkpoint (2026-09-14)

- Current exact head is obtained with `git rev-parse HEAD` on `Build-1`; the protected gate manifest is revalidated and re-pinned to that committed head before gated work.
- Architecture authority: Agent.Space `gpt-6-astra` (Astra). Native/local Sol and legacy external Sol are not authorities for this build.
- Latest exact-head protected validation is green: critical `61/61`, full `176/176` (one explicitly skipped live-provider case), and stress `85/85`.
- EP002's exact user-provided script/audio pair is approved and hash-bound by the canonical intake artifacts. Its existing job remains held at S04 because immutable proof spans engine revisions; this is a provenance boundary, not an input-content failure.
- The completion gate is `INCOMPLETE`, first unmet `ep901-ep905-restart-fault-concurrency`. The five-context S0-S30 campaign is not yet complete, and real Grocery Verdict EP002 S01-S30 proof remains outstanding.
- No item below, and no historical green run, is a production-readiness claim. Current runtime evidence and the production-readiness registry outrank this audit.

## Historical audit basis

The priority findings below were originally audited against Build-1 parent `116dfa38baa585b678fdb1870cc311aaca8dbcb4`. Historical run #312 remains valid only for `504696a17ff406b4bfb587e00f5a946d73c97256`. This audit does not manufacture live-provider or post-change execution evidence.

## Priority work orders

| ID | Priority | Ownership surface | Finding | Acceptance evidence |
|---|---|---|---|---|
| B1-008 | P1 | render signature QA | Undefined accent counters make total `NaN`, so total budget can fail open; unknown accents are incomplete. | Focused tests reject unknown/whip kinds and enforce finite configured totals. |
| B1-009 | P1 | S25 assembly launcher | Bash and npm CLI discovery is Windows-only, blocking Codespaces/Linux. | Resolver tests cover Windows, Linux and overrides; S25 smoke executes on both supported platforms. |
| B1-010 | P1 | S08→S10 contract | Media preflight emits schema 4 while inventory requires schema 3. | Producer/consumer schema contract test and focused stage test pass. |
| B1-011 | P1 | S05/S06 transcript | Transcript lacks source-audio hash, intake/provider/contract identity; stale reuse can survive. Poll/request deadlines are not globally bounded. | Identity-bound atomic transcript, bounded request/poll deadlines, stale/restart tests. |
| B1-012 | P1 | S01 resume | Episode discovery omits active `production/jobs/intake` state when storyboard/production mode is absent. | Interrupted intake resumes exact job without duplicate initialization. |
| B1-013 | P1 | S07 briefing | Acknowledgement is not identity-bound or atomic, and write failures are swallowed. | Fail-closed identity binding, atomic write and stale-ack regression. |
| B1-014 | P1 | S15-S30 review | Music review evaluates only the first candidate and fabricates rejection notes for others; review provenance is weak. | Every candidate is reviewed or explicitly excluded with evidence; selected hash/provider/review identity is sealed. |
| B1-015 | P1 | media QA | No unified probe report or final loudness/peak/clipping/silence/channel report; visual samples are not retained as a compact dashboard. | Machine-readable per-run QA packet with ffprobe, timing, audio metrics, samples/contact sheets and provenance. |

## Additional P2 findings

- S02 channel-specific acting-agent default repaired as B1-016; exact-head execution remains pending.
- S04 profile binding repaired as B1-018: intake and recovery are bound to exact channel-profile bytes and identity; exact-head broader execution remains pending.
- S09 media-plan atomic publication repaired as B1-019 across grocery/generic producers; S04 intake artifacts already use validated atomic writes. Exact-head broader execution remains pending.
- S11 media-review content/contract provenance repaired as B1-020 with exact byte bindings, true per-item authorship/run separation and authoritative recovery; exact-head broader execution remains pending.
- S28 delivery coverage and S15-S30 documentation are incomplete.
- Media cache identity repaired as B1-021: chapter reuse now binds format, quality, fps, accelerator, FFmpeg version, dependency lock and renderer-policy bytes; exact-head render integration remains pending.
- Generator/render media-tool portability repaired as B1-022: both consumers use the shared override/project-static/PATH resolver instead of a Windows-only FFprobe package path; exact-head generation/render integration remains pending.
- Codex image provider recovery repaired as B1-023: transient failures use packet-bound finite cooldowns and rolling-window backoff rather than permanent null defers; exact-head route integration remains pending.
- Transition configuration drift repaired as B1-024 by validating generated accents against the canonical policy; audio-event generator-policy drift remains open.
- Execution-map/supervisor lease TTL drift repaired as B1-017 by binding stage-journal staleness to the canonical supervisor policy; exact-head recovery execution remains pending.

## Existing strengths retained

- Bounded FFmpeg/ffprobe candidate strips and waveform generation exist.
- Contact-sheet observations and semantic-frame QA are content-hash bound.
- Render chapters carry fingerprints and provenance.
- Final media verification checks content hash, freshness, 1080p, audio and duration.
- Audio timeline cue checks exist.
- Run #312 passed the historical deterministic, recovery, compatibility, security and source-mutation suites at its exact head.

## Qualification boundary

The first repair slice B1-008 through B1-010 is implemented with focused regression files and syntax evidence only. Behavioral execution, FFmpeg/media qualification, portability, restart/recovery, cross-profile/channel proof and live production evidence remain open until a zero-minute runner is proven.
