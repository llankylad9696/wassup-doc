# W553 Facts: does every P stage take its needs/thresholds/targets from the running channel's profile?

Kind: facts

START FROM: current HEAD (8a08ebf or later).
HISTORY: (read, do not redo) DECISIONS W552/W552B (user 2026-10-13: P04 must stop at "enough", and "enough" is per channel;
"Everything for this channel should determine how the channel behaves in terms of the necessity and this will change depending
on the channel/profile running at the time. With each channel having its own threshholds and targets"); W199 checks read
the blueprint/policy resolvers, no duplicated literals; W535 per-provider profiles; W541 no silent alternate paths;
media_role_policy.mjs resolveVisualMixTargets (channel/format/default mix targets with provenance). Known finding: the
channel mix targets are consumed only by review/verify tools (author_media_shortlist, llm_review_media, resolve_review_gaps,
verify_media_review, visual_fill_priority) and by no P00-P13 stage file; P04 (p04_discovery.mjs) has no need/enough rule.

Do (read-only inventory, no code changes):
For each P stage P00-P13 (production/EXECUTION_MAP.json + build/tools/p0*_*.mjs/p1*_*.mjs and the libs they call), list every
decision that depends on a quantity, threshold, target, cap, budget, count, share, ratio, tier order or "how much/how many"
(e.g. candidates per slot, pages per query, review sample size, shot pacing, treatment counts, music/SFX density, thumbnail
variants, retry caps, widen limits). For each row record: stage, file:line, what it decides, current value, and where the
value comes from - one of CHANNEL_PROFILE (channel_profile.json / channel config), POLICY_RESOLVER (a resolver with
byChannel/byFormat/default provenance), GLOBAL_CONFIG (engine config with no channel/format override), LITERAL (in code),
NONE (no limit: exhaustive/unbounded). Mark NEEDS_CHANNEL when the value should vary by channel/format (content/editorial
necessity) vs ENGINE_ONLY (pure engineering: timeouts, lock waits). Also list channel-profile fields that exist but no P
stage reads.
Output: plan/orders/W553/W553.report.md with one table per stage, a summary count per source class, and the NEEDS_CHANNEL rows
ranked by wall-clock/quality impact. Facts only; no recommendations beyond the NEEDS_CHANNEL mark.
Acceptance: every P00-P13 stage has a table (or an explicit "no quantity decisions" line); every row has file:line;
`git diff --stat` shows only the report.
