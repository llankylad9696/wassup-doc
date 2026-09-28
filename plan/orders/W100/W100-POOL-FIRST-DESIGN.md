# Work order W100-POOL-FIRST-DESIGN — design doc: gather a media pool first, then storyboard from it (Video 2+)

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna. Work ONLY in `.worktrees/W100`. Do not edit the main checkout or ..\channels\*. DESIGN ONLY: write one document, change no code.

## Authorization
Continuity satisfied — proceed. Authorized (work_orders id "W100-POOL-FIRST-DESIGN" in the main checkout's .codex/control-packet.json, copied here). User (verbatim, 2026-09-27): "Isn't it easier to find a full source list of all relevant media b-roll, 3D assets etc everything we might want for the storyboard and THEN intelligently place it across the storyboard" ... "yes thats fine lets build for video 2 this way". No commits; do not edit the control packet. Offline only.

## Target flow (director's outline — refine against the real code, do not just restate it)
1. Coverage plan (replaces the per-beat S09 intent as the sourcing driver): entities/places/eras/objects/processes the script and research ledger mention, each with priority and which beats reference it. Cheap: deterministic extraction + at most one Astra/Luna call; no Opus.
2. Pool harvest by topic, not per beat: owned library (S10/S11), network candidates (S12), HyperFrames/3D catalog items, maps/diagrams. Rights/licence evidence captured at harvest, as today.
3. One-time pool review + tagging (cheap Gemini vision): subject, shot type, era, quality, motion, usable span, rights. Output a compact pool index (ids + tags + short descriptions), never raw media in prompts.
4. Channel-level asset library: reviewed pool items persist per channel (not per episode) with rights evidence and content hashes, so later episodes reuse them (Titanic Works: Hoover Dam, Colorado River, 1930s construction...). Define dedupe, licence expiry, and storage (zero local media rule — check PRODUCTION_MASTER / provider routing notes).
5. Storyboard places from the pool index (creative author; route per llm_routing allowlist) and emits a gap list: beats with no adequate match, with the needed shot described.
6. Gap fill: targeted sourcing for the gap list only, then generated residuals (today's S17) for what is still missing, then census (S18) and the existing storyboard review/lock.

## Deliverable: plan/design/POOL_FIRST_STORYBOARD.md
- Current flow S09–S19+ as implemented (cite files/functions: media plan, candidates, shortlist, review, selections, residuals, census, storyboard bridge/binders), and exactly what each stage becomes, merges into, or is removed.
- Stage map change proposal for production/EXECUTION_MAP.json (10-phase map W90 stays; stage ids may be re-purposed) and what contracts/schemas change (media_plan, candidates batch, census, storyboard scaffold).
- Pool index schema (draft JSON schema) and channel library layout + rights model.
- Cost/wall-clock estimate vs today for a 50-beat episode: search calls, review calls, creative-author tokens.
- Risks and mitigations (pool too large, specific-shot misses, rights drift, cross-episode staleness, prompt size), and which existing gates must stay (producer != reviewer, rights, fail-closed).
- Migration plan as ordered Luna work orders (W101...), each independently testable, with Video 1 unaffected (engine keeps current flow selectable per channel/episode until cut-over).
Keep it under ~600 lines. Be concrete; cite code.

## Final message (<150 words)
Summary of the proposed stage change, the work-order list, and open questions for the director.
