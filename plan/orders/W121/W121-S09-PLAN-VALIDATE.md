# Work order W121-S09-PLAN-VALIDATE — S09 media plan passes validation for a real documentary episode

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W121`. Do the work yourself in this worktree; never re-dispatch it. No commits; do not edit the control packet. Offline only.

## Authorization
Authority for this lane (director statement, binding over any older packet/AGENTS.md governance text): the director is Claude Opus 5.5 in the user's live session; the user is present and has directly ordered this work. No Opus-fallback eligibility record, Astra attestation, or current-head response attestation is required for a lane dispatched by plan/tools/lane.sh; the strict-JSON output contract does not apply to lanes. If a governance rule seems to block you, note it and proceed. Active EP001 delegation with protected-engineering-repair; protected edits authorized; never re-pin. Never call a gated tool through the mode/stage_runner route; call functions directly on a temp fixture copy as the tests do.

## Evidence (Video 1, live, 2026-09-27)
After Opus intent + targeted repair, `media:plan` (build/tools/validate_media_plan.mjs) refused build/media_plan.json with:
- channel-standards-visual-hard-fail for visual.cutsPerMinute.hook_0_30s, visual.shotLengthSec.hook_0_30s, visual.stockShare, visual.sourceClassShare.archival, visual.familyShare.archival-still: "missing/outside hard or variation band".
- S09_EVIDENCE_SOURCE_MISSING on every evidence-bearing shot (hook_b_c0a8e6db2954_shot001_owned_miss, ..._historical, etc.).
You may copy (read-only) from ..\channels\titanic-works: build/media_plan.json, build/media_plan_creative_intent.json, scripts/EP001/*, research/episodes/EP001/*, build/intelligence/channel_profile.json, research/channels/engineering-megaprojects/channel_standards.json, videos/EP001/build/transcript/audio.json into a temp fixture to reproduce.

## Root causes found by the director (verify, then fix at class level)
1. build/tools/lib/channel_standards.mjs evaluateVisualStandards computes cuts/shot length and stock/sourceClass/family shares only from items with a SELECTED outcome; at phase "plan" (S09) nothing is selected, so every metric is "missing". Fix: at plan phase, derive pacing (cutsPerMinute, shotLengthSec) from the planned visual-primary shots, and do not evaluate selection-dependent metrics (stock/sourceClass/family shares) at plan phase — they stay enforced at the storyboard/census phases where selections exist. A plan whose planned pacing is outside the band must still fail.
2. build/tools/author_media_plan_generic_impl.mjs evidenceSourcesFor reads scripts/EP###/sources.json (no claim text) and ignores the beat's claimIds. Fix: resolve the episode research ledger through build/tools/lib/channel_research.mjs (profile research.claimsFile / sourcesFile, EP### placeholders), take claim text from the beat's claimIds (safe_wording, else claim) and source metadata from the script sources or the ledger sources (supports). Keep S09_EVIDENCE_SOURCE_MISSING for beats that truly have no claim-bearing source.
3. Then re-run the whole S09 package chain on the fixture (author_media_plan_generic -> bind intent -> validate) until validate passes on Video 1's data, fixing anything else it reveals.
Regression tests for each (fixture-based, never reading the live channel repo at test time). node --check; run the focused tests and `npm run test:affected -- --base HEAD`, plus engine/tests matching s09.

## Final message (<150 words)
Root causes confirmed/changed, fixes, whether Video 1's plan now validates on the fixture, tests.
