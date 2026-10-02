# Work order W209-S12-ARCHIVE-ADAPTERS: Wikimedia, Internet Archive and DPLA adapters return 0 where their APIs return hundreds of results; pool path ignores provider relevance; leftover junk queries; supplemental harvest

Worker: gpt-6-luna. Work ONLY in `.worktrees/W209` (fresh at current HEAD). ORDER = W209. Network is allowed for read-only public API probes of these providers, a few calls each. Never write the live channel; read its checkpoint read-only.

## Authority
The director dispatches this order through lane.sh under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved".

## Live evidence (Video 1 S12 after W208, `../channels/titanic-works/assets/history/_review/pool_candidate_checkpoint.json`, 21:22)
Per provider (jobs / jobs with hits / candidates):

| Provider | Jobs | Jobs with hits | Candidates |
|---|---|---|---|
| nara | 16 | 16 | 283 |
| pexels | 20 | 20 | 160 |
| pixabay | 19 | 19 | 152 |
| openverse | 7 | 7 | 121 |
| nasa-3d | 23 | 10 | 86 |
| unsplash | 5 | 3 | 60 |
| smithsonian | 9 | 7 | 14 |
| wikimedia | 10 | 2 | 4 |
| europeana | 23 | 0 | 0 |
| commons-agency | 24 | 0 | 0 |
| polyhaven | 23 | 0 | 0 |
| dpla | 22 | 0 | 0 |
| nasa | 23 | 0 | 0 |
| internet-archive | 23 | 0 | 0 |

Direct API checks by the director:
- Commons `list=search srnamespace=6 srsearch="Hoover Dam high scalers"` returns totalhits 615, yet our wikimedia job for "Hoover Dam high scalers early 1930s" got 0.
- archive.org advancedsearch "Hoover Dam construction" returns numFound 121, yet internet-archive got 0 on every query.

## Tasks
1. **Adapters.** For wikimedia, internet-archive, dpla, commons-agency and europeana, compare our adapter request (URL, params, filters, media-type and licence filters, result parsing / responseShape) against a direct API call for the same query. Find why each returns 0 and fix it, keeping licence and rights filtering intact (never loosen rights). Add an adapter contract test per provider using a recorded real response fixture. Report the cause per provider.
2. **Provider relevance in the pool path.** W208's `providerFitsContentClass` is not applied when the pool adapter builds jobs: polyhaven got "Hoover Dam Police Department History endurance", nasa and nasa-3d got Hoover Dam queries. Apply the same routing in `media_pool_adapter` / pool job building.
3. **Leftover junk query sources.** "worker faces documentary b roll", "Hoover Dam dimensions arch gravity cross", "worker faces Archival construction Ragtown" come from a query path that bypasses the W208 planner (likely S09 searchPasses passed through verbatim, or visible-action roles). Route every query through the planner's normalisation.
4. **Circuit breaker.** Within one S12 run, a provider with 0 hits after N consecutive jobs (default 6) for the episode gets deprioritised: its remaining jobs run last, or are skipped once role floors are met. Record it in the checkpoint.
5. **Supplemental harvest.** The live S12 is mid-run and must not restart from zero. Make it possible for the next S12 run, after release, to re-run ONLY the jobs whose provider adapter identity changed (bind each completed job to its adapter version/fingerprint through the reuse-identity rules), keeping every valid completed job.

## Rules
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, and `node build/tools/affected_tests.mjs --base HEAD`.
- No hardcoded episode ids.
- No commits.
- Report a table: provider | cause | fix.
- End with exactly `W209-READY-TO-SHIP: yes` or `W209-READY-TO-SHIP: no`.
