# W556 Every channel and episode gets exact, locked settings: capability-aware profile proposal from competitor evidence ("outdo"), channel lock, bounded episode derivation

Kind: complex

START FROM: current HEAD (after W554 + W552B are on main; check `git log` for both).
HISTORY: (read, do not redo) DECISIONS W552B/W553/W554 and W556 (user verbatim 2026-10-13 below); W553 report
(plan/orders/W553/W553.report.md: 53 quantity decisions, 7 channel-sourced, unread profile fields); W554 channel_target_locks.json
+ resolveVisualMixTargets (Titanic Works v2 locked); build/tools/lib/channel_profile_builder.mjs + channel_profile_validator.mjs
(proposal from competitor evidence + treatment-registry capability snapshot + policy, PROPOSED status, competitorMediaImported=false);
build/tools/study_competitor.mjs (metadata+transcript only, ToS); docs/CHANNEL_LAUNCH_PLAYBOOK.md (user chooses identity/voice);
packaging rule (copy proven outlier patterns, cite the pattern); W199 no duplicated literals; W541 no silent paths.
User 2026-10-13 (verbatim): "now that these things are hard coded and will match titanic works how do we get different settings
hard coded for different episodes and channels accurately each time so the system knows exactly what is needed also when we are
launching new channels when i give it competitors to look at it must still create the channel profile according to our tools
capabilities always outdoing competitors but using them for information on what works".

Design (director decision):
- ONE resolver for every channel-necessity value (visual mix, capability floors, variety, and the W553 NEEDS_CHANNEL rows as
  they are wired): engine default by format -> channel lock -> episode derivation. Every resolved value carries provenance.
- Channel lock (generalise W554's titanic-works lock): per channel, the full necessity settings object pinned by hash, loaded at
  P00 into the frozen run identity; drift fails P00. Changes only via a new proposal -> user approval -> lock update + gate repin.
- Profile proposal at launch: competitor evidence package (measured per competitor: visual mix shares, AI share, footage share,
  shot length, map/3D/chart usage, packaging patterns, outlier views) + our capability snapshot (qualified treatments by category)
  -> proposed settings under a declared OUTDO policy (build/config/channel_outdo_policy.json): for each metric, the target is a
  rule over the competitor distribution and our capability, e.g. real evidence share >= leader-outlier share and never below the
  format default; synthetic share <= min(competitor, policy cap); capability floors for every category our registry supports
  that competitors under-use; variety stricter than the best competitor. Every proposed value cites its evidence refs and the
  policy rule id; values without evidence fall back to the format default and say so. The user still chooses identity/voice
  (playbook); the proposal fills only necessity settings.
- Capability change (new treatments qualified): re-run the proposal for each channel, print the diff vs its lock, and queue it for
  user approval; never auto-apply.
- Episode derivation: an episode never edits channel values. P00/P03 compute an episode demand profile from the episode's own
  facts (era/topic -> archival-film availability class from P04 history, chapter count, narration length) using declared rules
  that may only move values inside per-key bounds stored in the channel lock (e.g. minimumMovingFootageShare may drop to its
  lockedFloor for a pre-film-era subject). The derived object and the rules that fired are frozen in the run identity and printed
  (EPISODE_DEMAND_PROFILE ...). Outside bounds = typed failure, not a deviation.
Competitor evidence must be WATCHED, not only read (user 2026-10-13, verbatim: "it doesn't have to download the media but it
should watch the media and outliers and best performers like we did to get titanic works infromation. We used gemini i think to
figure out the hooks, pacing etc and places we can improve plus checking how their audio and sfx is etc or using vidiq and nexlev
watch video tools through the plugins i think worked aswell that is just quota dependent and not just metadata and transcripts but
always also analyse the title formats working the keywords being used the thumbnails working etc all this also helps when
developing a new video for the channel aswell it can take all this into consideration aswell as later on the retention graphs and
AVD etc"). Titanic Works precedent: research/channels/engineering-megaprojects/{competitors.md (vidiq_video_watch, 4 watched),
structure_analysis.md (NexLev timestamped transcripts), packaging_patterns.json}; channel_standards.mjs already accepts vidIQ/NexLev
competitor snapshots.
- Selection: per competitor, outliers and best performers by views vs that channel's median (outlier score), plus recent uploads.
- Watch ladder (no media download, quota-aware, every result records which tool watched it): Gemini video understanding on the
  public YouTube URL (engine adapter, existing Gemini key pools) -> vidIQ watch / NexLev watch tools (Claude plugins: run through
  the Claude bridge on the director account, results saved as JSON evidence; lanes cannot call plugins) -> transcript-only
  fallback marked "inferred". A metric measured only by inference is labelled so, never presented as watched.
- Measured per video: hook (first 30-60 s: device, first payoff time), pacing (shot length distribution, cuts/min by segment),
  visual mix (real footage / stills / AI / maps / 3D / charts / documents shares), annotation style, audio (music bed presence and
  density, SFX density and types, VO style/WPM), chapters/structure, retention devices, CTA; improvement gaps vs our capabilities.
- Packaging: title formula patterns, keywords (vidIQ keyword data), thumbnail analysis (Gemini on the public thumbnail image:
  layout, text count, faces/objects, contrast), outlier packaging patterns with citations (packaging rule).
- One evidence package schema feeds both (a) the channel settings proposal and (b) per-episode development (topic choice, hook,
  structure, packaging) - store it channel-side under research/ with provenance; later YouTube Analytics retention/AVD (approved
  backlog item after EP001) plugs into the same package as first-party evidence that outranks competitor inference.

Do:
0. Evidence package schema + Gemini watch adapter (URL-based, quota ledger, typed failures) + ingestion of vidIQ/NexLev watch JSON +
   outlier selection; fixture tests (no network) for each source and for the inferred-vs-watched labelling.
1. Generalise channel_target_locks.json to all channels (schema: values, bounds, provenance, evidence refs, policy version, hash);
   migrate titanic-works with bounds equal to its values except where you can justify a bound from the editorial profile (report).
2. channel_outdo_policy.json + channel_profile_builder.mjs: produce the necessity settings proposal from an evidence package +
   capability snapshot; extend study_competitor evidence to emit the measured metrics above where the transcript/metadata path can
   measure them (mark unmeasurable ones; never download media).
3. Episode demand profile at P00/P03 with bounded rules; frozen; printed; tests.
4. CLI: `npm run channel:propose -- --channel <slug>` (writes PROPOSED settings + diff vs lock), `npm run channel:lock -- --channel
   <slug> --approve <proposalId>` (requires user statement capture like build delegation; writes lock).
5. Tests: two fixture channels with different competitor evidence get different locked settings; proposal always >= OUTDO rules;
   every value has provenance/evidence or explicit default; episode derivation stays in bounds and fails typed outside; lock
   drift fails P00; capability-change diff is queued not applied; titanic-works migration resolves to the W554 values.
Ownership: new build/tools/lib/competitor_evidence*.mjs + gemini watch adapter + evidence schema, build/config/channel_target_locks.json, new build/config/channel_outdo_policy.json, build/tools/lib/channel_profile_builder.mjs,
build/tools/lib/channel_profile_validator.mjs, build/tools/study_competitor.mjs (metrics emission only), build/tools/lib/media_role_policy.mjs
(resolver generalisation), p00_context.mjs/P03 (episode demand profile), new CLI tools + package.json scripts (stage_runner-wrapped),
schemas, gate_integrity.mjs registration, rule registry rows, docs/CHANNEL_LAUNCH_PLAYBOOK.md (procedure section), new tests.
No network. Do NOT run a ship. Do NOT write to a live channel.
Acceptance (run all, report each): node --check; new tests; test_channel_profile_proposal.mjs; test_channel_profile_validator.mjs;
test_channel_profile_cli.mjs; test_channel_profile_review.mjs; test_channel_visual_targets.mjs; test_media_role_policy.mjs;
test_channel_init_portability.mjs; test_rule_registry.mjs; test_architecture_regressions.mjs. Report: files changed, the
titanic-works migrated lock, and a worked example proposal for a fixture competitor set.
