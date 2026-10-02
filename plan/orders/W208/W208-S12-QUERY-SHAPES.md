# Work order W208-S12-QUERY-SHAPES: S12 search queries are malformed (chapter-title prefix, spelled-out years, 15-20 words), so only 8% of searches return anything

Worker: gpt-6-luna. Work ONLY in `.worktrees/W208` (fresh at current HEAD). ORDER = W208. No provider calls; use the recorded live queries below plus fixtures. Never write the live channel.

## Authority
The director dispatches this order through lane.sh under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". The user previously said (verbatim): "You can't search exact words on b-roll searches like 1930s construction workers black and white always and expect to get results ... this has to be intelligently done otherwise pixabay and the like will return no results."

## Live evidence (Video 1 S12, 2026-10-01 19:20-19:37)
Source: `../channels/titanic-works/assets/history/_review/pool_candidate_checkpoint.json` (read-only). 197 search jobs were completed; only 16 returned any candidates (156 candidates total). Examples (provider | role | hits | query):
- wikimedia | archive-archive-literal-specific | 0 | "diverting river water Hoover Dam construction canyon dam construction site 1930s high-scalers working on canyo…"
- nasa | archive-subject-literal-specific | 0 | "diverting river water Hoover Dam first concrete pour dam foundation blocks June nineteen thirty-three bucket l…"
- internet-archive | archive-archive-literal-core | 0 | "diverting river water Hoover Dam first concrete pour"
- polyhaven | visible-action | 0 | "diverting river water Return from worker faces concrete left machine that close up"
- pexels | narrative-stock-image-context | 8 | "diverting river water photograph june sixth"
- logo-dev | literal-subject | 10 | "diverting river water Technical elevation section Base width six hundred sixty…"
- openverse | narrative-stock-image-context | 0 | "diverting river water technical elevation section"

## Defects to fix at the root (`build/tools/lib/sourcing_query_planner.mjs` and its callers: the media pool adapter and fetch_history_media)
1. **Chapter-title prefix.** A chapter/section title ("diverting river water", "constructing the dam") is prepended to every query. Remove it. Section context informs which terms to choose; it is never literal query text.
2. **Spelled-out numbers.** "nineteen thirty-three", "six hundred sixty" and "june sixth" come from the narration numbers-as-words rule. Search queries must use digits (1933, 660). Normalise spoken numbers, years and dates back to digits before building queries. The narration rule applies only to narration.
3. **Query length.** Archive and stock search engines need 2-5 key terms, not sentences. Build a ladder from core to specific, for example: "Hoover Dam 1933", then "Hoover Dam construction", then "Hoover Dam high scalers", then "Boulder Dam diversion tunnel". Include known alternate names (Boulder Dam) from the episode's entities/S06 evidence when present. Stock and b-roll providers get short visual context terms that fit the scene's context ("dam construction workers", "concrete pour", "canyon river"), never script phrases, dates or proper nouns that stock libraries don't index.
4. **Provider relevance.** Route each query only to providers whose content class fits it. Logo.dev and Brandfetch are for brand/logo intents only. Polyhaven is for HDRIs/textures/3D assets only, not "worker faces". NASA is for space/aerospace subjects.
5. **Junk tokens.** Drop shot-direction words leaking into queries ("Return from", "left machine that close up", "editorial image", "photograph").

## Acceptance
- A fixture test that replays the 7 live examples above through the planner. Each must produce short (≤6 words), digit-normalised queries with no chapter prefix, routed only to relevant providers.
- A generic test that runs on an S09 media plan fixture from a different niche (no Hoover-specific code; no hardcoded episode ids).
- Focused tests, `node --check`, and `node build/tools/test_execution_blueprint.mjs`.
- No commits.
- End with exactly `W208-READY-TO-SHIP: yes` or `W208-READY-TO-SHIP: no`.

## Director review round 2 (planner output on the REAL live Video 1 media plan, 2026-10-01 19:50)
Good: "Colorado River Compact 1922", "Hoover Dam 1931 strike diversion tunnels", "Hoover Dam desert canyon reservoir", pexels "rock drilling", "desert reservoir".

Still wrong (fix generically):
1. **Decades.** "Hoover Dam high scalers early 19": "early nineteen thirties" must normalise to "1930s". Handle decades ("thirties", "the nineteen-thirties"), and never truncate inside a number phrase.
2. **Dangling words.** Truncation leaves a dangling function word or fragment: "hang from", "high scalers hang from ropes and", "Colorado River Compact signing the", "camera reveals bathtub ring above lowered". Cut at phrase boundaries, and strip trailing stopwords and prepositions (the, and, from, of, above, at, with, to, ...). Prefer noun-phrase extraction over word-count truncation.
3. **Shot-direction vocabulary.** Words like "camera", "reveals", "pan", "zoom", "close up", "wide", "shot", "frame", "cut", "card", "chapter" must never reach a query.
4. **Junk stock context terms.** "chapter bargain upstream", "bargain upstream card", "dated tunnel work", "tunnel work contemporary". Stock terms must be concrete visual nouns plus an optional activity from the scene's context fit (subject / place type / activity), e.g. "tunnel construction workers", "river dam", "document signing". Never abstract script words ("bargain", "dated", "contemporary").
5. Add these exact strings as regression cases (input context → expected properties), still niche-agnostic.

Same acceptance as above. Re-run your focused tests and `test_execution_blueprint`.
