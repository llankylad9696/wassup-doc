# Work order W257-ALL-PROVIDERS-DOCS-AUDIT: check every other media provider against its current (October 2026) docs and fix it

Kind: implementation

Worker: gpt-6-astra. Work ONLY in `.worktrees/W257` (fresh at HEAD). ORDER = W257. Network is allowed for provider docs and live probes.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W256, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## User (2026-10-02, verbatim)
"wait before removing check they are being used correctly with correct keys and calls as their october 2026 docs show they should al be working fix them" and "are the other providers also being checked against their docs".

## Scope
W253A (separate lane, do not touch its worktree) covers Commons Agency, DPLA, NASA Images and Poly Haven; it found real defects (DPLA rights field, NASA thumbnail-vs-original, Poly Haven /info vs /files, overlong queries). Audit ALL other enabled providers in `build/config/provider_capabilities.json` / `provider_contracts.json` the same way: Wikimedia Commons, Europeana, Smithsonian Open Access, Internet Archive, U.S. National Archives (NARA), Openverse, Freesound, NASA 3D Resources, Pexels, Pixabay, Unsplash, Logo.dev, Brandfetch, Klipy, NASA SVS (no live probe adapter), YouTube excerpt lane (no live probe adapter), Library of Congress (bot challenge; no bypass, just document the supported API route if one exists).

## Tasks, per provider
1. Fetch its current official API docs; compare endpoint, auth (key name/how sent), parameters, query syntax and length limits, paging, rate limits, response fields we parse (media URL vs thumbnail, dimensions, duration), rights fields.
2. Use Video 1 yield data (`plan/orders/W249/W249-S12-YIELD-ANALYSIS.md`) and live probes with 3-5 real Video 1 queries (read keys only through the existing credential helpers; never print or persist secrets) to find zero-hit, thumbnail-only, rights-dropped or overconstrained-query defects.
3. Fix defects with recorded-response fixture tests (no network in tests). For NASA SVS and YouTube, add the missing live probe adapter if the docs allow.
4. Report a table: provider, docs URL checked, defects found, fixed, live probe before/after hits and usable candidates.

## Rules
- Never write the live channel, `.worktrees/ENG-rel`, or another lane worktree. No commits. Never remove or disable providers. Never print secrets.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, `node build/tools/test_provider_profiles.mjs`, `node --test engine/tests/pool_provider_preflight.test.mjs engine/tests/pool_harvest.test.mjs`.
- End with exactly `W257-READY-TO-SHIP: yes` or `W257-READY-TO-SHIP: no`.

## Resume note (2026-10-02 19:35)
The previous run of this order failed on infrastructure (elevated Windows sandbox account lockout, error 1909, and/or Agent.Space 429). Lanes now run the unelevated sandbox. Any changes already in this worktree are yours: review them, finish every task, run the acceptance checks, and write the full report.


## Astra takeover (2026-10-02 19:50)
This order is complex work and now runs on gpt-6-astra (user hard rule: complex work goes to Astra, not Luna). Any changes already in this worktree were made by a Luna worker and are UNREVIEWED drafts: review them critically, keep only what is correct and complete, redo what is not, then finish every task and write the full report.

## Reasoning effort (user, 2026-10-02)
Astra and every model call use medium or high effort only. Do not add or keep xhigh, max or ultra anywhere (lanes, production engine calls, decision records). Earlier drafts recommending max/xhigh are superseded.
