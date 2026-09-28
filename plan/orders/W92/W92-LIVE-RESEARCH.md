# Work order W92-LIVE-RESEARCH — S06 evidence research must actually retrieve and verify evidence (set-and-forget)

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna (lane). Work ONLY in `.worktrees/W92` (detached at the director's HEAD; node_modules and build/runtime/{tools,bin,venv-cv} are junctions — never delete through them). Do not edit the main checkout or ..\channels\*.

## Authorization
Continuity satisfied — proceed; HEAD may advance while you work (bound to the work_orders entry, not a commit). Authorized (work_orders id "W92-LIVE-RESEARCH" in the main checkout's .codex/control-packet.json, copied into this worktree; packet next_action authorizes every dispatched order; active EP001 engine delegation `build/runtime/build_delegation.json` present in this worktree with protected-engineering-repair; architecture amendment .codex/overhaul-prep/OPUS_AUTHORITY_AMENDMENT_20260925_ARCHITECTURE_99ba175.json). User (verbatim, 2026-09-26): "You are the architecht with full authority to change anything or upgrade anything or fix anything ... I should be able to 'set and forget'". Protected (HARDCODED) edits are authorized; the director integrates and re-pins — you never re-pin. No git commits; do not edit the control packet. Network is NOT needed for this order (write the engine code + offline tests with injected fetchers).

## Problem (Video 1, 2026-09-26)
S06 `research-evidence` (`npm run research:evidence`, build/tools/research_evidence_generic.mjs) writes only a query plan (`mode: "query-plan-only"`, `evidenceAuthority: "none"`, `requiresLiveWebResearch: true`). Nothing retrieves evidence, so any script sentence not already in the channel's verified claim ledger blocks S06 forever: the S06 author correctly refuses to bind unsupported claims. The director resolved Video 1's two open queries by hand (see research/episodes/EP001 claims C57/C58 in the Titanic Works channel for the exact ledger shape: claim, safe_wording, support[] with source_id, source_url, quoted_passage, locator, source_tier, confidence, access_date; sources[] with id/title/url/publisher/tier/type/locator/accessed/supports).

## Task
Make the S06 research step a real, bounded, fail-closed evidence worker that runs unattended for every episode/channel:
1. After `research:evidence` plans queries, a live research step (workflow step in production/EXECUTION_MAP.json S06, owner implementation-lane, webSearch "live", network on) retrieves primary/official sources for each open query and produces a candidate ledger delta: new claims with exact quoted passages + URLs, status verified ONLY when a quoted passage directly supports the claim; otherwise disputed/unverifiable with the reason.
2. A deterministic verifier (new or existing validator; reuse lib helpers) checks the delta before it is merged into the channel's episode ledger (`{channelProfile.research.claimsFile}` / `sourcesFile`, EP### resolved via build/tools/lib/channel_research.mjs): schema, unique ids, every verified claim has ≥1 support row with non-empty quoted_passage + https URL, sources exist and cross-reference, no existing claim modified or deleted, status_counts recomputed. Preserve the ledger file's existing formatting/line endings where possible.
3. The S06 author then binds only verified claims (unchanged rule). Unresolvable queries stay listed in unmatchedFactualSentences → the step fails closed with a clear classification (not an infinite loop).
4. Offline regression tests with an injected fetch/search fake (no network): verified delta merges; unsupported claim stays unverified; malformed delta rejected; existing claims immutable. Register new files in lib/gate_integrity.mjs and build/config/affected_tests.json.
Do not weaken any validator, the claim-verification standard, rights policy, or producer≠reviewer.

## Final message (<250 words)
Design, files changed (`git -C .worktrees/W92 diff --stat`), tests + results, HARDCODED files changed, anything the director must decide.
