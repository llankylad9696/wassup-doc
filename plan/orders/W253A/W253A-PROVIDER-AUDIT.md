# Work order W253A-PROVIDER-AUDIT: four providers returned zero S12 candidates; make them work, do not remove them

Worker: gpt-6-luna. Work ONLY in `.worktrees/W253A` (fresh at HEAD). ORDER = W253A. Network is allowed for provider docs and live probes.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W252, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## User instruction (2026-10-02, verbatim)
"wait before removing check they are being used correctly with correct keys and calls as their october 2026 docs show they should al be working fix them removing them might mean later projects don't have access to these providers and what they have surelu"

## Evidence
`plan/orders/W249/W249-S12-YIELD-ANALYSIS.md`: in Video 1's S12, Commons Agency (`commons-agency`), DPLA (`dpla`), NASA Images (`nasa`) and Poly Haven (`polyhaven`) produced zero pool candidates (3,353 jobs). Most of their jobs ended with S12_RUN_DEADLINE_EXCEEDED, so some may never have been called. Preflight passed for Commons Agency, DPLA, NASA Images and Poly Haven (shapes: query.search[] PD-USGov agency template; docs[]+count with exact rights URI; collection.items[]+metadata; assets?type=models). Config: `build/config/provider_capabilities.json` (profiles with query syntax and docs URLs); adapters under `build/tools/lib/` (`pool_catalog_adapter.mjs`, `model3d_adapters.mjs`, provider search code used by `media_pool_adapter.mjs` / `fetch_history_media.mjs`).

## Tasks, for each of the four providers
1. Read its current official API docs (October 2026; fetch the live docs pages) and compare with our adapter: endpoint, auth (key name and how it is sent), required parameters, query syntax, paging, rate limits, response fields we parse, rights fields.
2. Determine why it yielded zero for Video 1: never called (deadline/tier scheduling), called but zero hits (query format), hits dropped by our parsing/rights/relevance filters, or errors. Use the Video 1 plan (read-only copy from `../channels/titanic-works`) and real queries from it.
3. Live-probe with the configured keys (read keys only from the existing env/credential helpers; never print, log or persist secret values) using 3-5 real Video 1 queries per provider (e.g. Hoover Dam construction, Lake Mead, Boulder City, Colorado River diversion tunnels, high scalers). Record hit counts and whether candidates survive our filters.
4. Fix adapter/query/parsing/rights-mapping defects so each provider returns usable candidates where its docs say it should. If a provider genuinely has nothing relevant for this topic (e.g. Poly Haven 3D for a dam), say so with evidence and keep it enabled for content classes where it fits; never remove a provider.
5. If the cause is scheduling (late tier, deadline), report it and propose how routing should give fitting providers an early slot for their strengths.
6. Tests per fix (recorded-response fixtures, no network in tests).

## Rules
- Never write the live channel, `.worktrees/ENG-rel`, or another lane worktree. No commits. Never print or persist secrets.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, `node build/tools/test_provider_profiles.mjs`, `node --test engine/tests/pool_provider_preflight.test.mjs engine/tests/pool_harvest.test.mjs`.
- End with exactly `W253A-READY-TO-SHIP: yes` or `W253A-READY-TO-SHIP: no`.
