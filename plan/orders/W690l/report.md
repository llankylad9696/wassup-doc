# W690l implementation report

Start point: `4b656362166572c54e6c42d79528890920f5570c`.

## Implementation steps

1. **ShotBankV1 builder — PASS.** `buildShotBank` validates CandidateV2 records, reprojects rights, deduplicates provider/candidate identities, applies the P05 rights admission rule, orders and caps items, and records source pull hashes and exclusions. `promptRows` exposes only the approved prompt fields. The applicable open-rights P05 condition is `build/tools/lib/candidate_checks.mjs:84-85`: rights must be `VALUE`/`KNOWN`, use a supported license, include a statement or evidence URI, be unexpired, and pass admission/window checks. With no requirement context in a bank, fair-use fallback items are not admitted here; P05 still judges candidates in context.
2. **Shot-bank CLI — PASS.** `build/tools/build_shot_bank.mjs` accepts the requested episode and pull arguments and writes the bank and table.
3. **P04 shot-bank merge — PASS.** `mergeShotBankCandidates` adds each valid bank candidate and creates query/candidate ledger rows only for requirements whose beat lists that item in `shotBankIds`. P04 reads and merges the bank only when both optional files exist; otherwise this seam does not alter the frontier.
4. **Authoring map — PASS.** Added the ordered A01-A06 map and P00 handoff through `build/intake/current_input_binding.json`, with the requested HARDCODED tier and registry rows.
5. **Authoring orchestration — IMPLEMENTED WITH A06 HANDOFF LIMITATION.** `runAuthoring` runs the mapped stages in order, binds stage inputs to upstream output hashes, reuses matching records whose outputs still exist, writes run records atomically, and records each attempt in RunLedger. The fixture verifies failure and resume behavior. The live A06 binding output cannot be produced by this call as currently authorized: `prepareEpisodeIntake` writes `current_input_binding.json` only on its supervisor-controlled path (`build/tools/lib/episode_intake.mjs:157-187`), while this order supplies no supervisor/job binding. The runner does not fabricate one; a real A06 run therefore needs the controlled supervisor handoff before it can satisfy the map's binding output.
6. **Authoring CLI — PASS.** Added the requested inputs, `--from`, and dry-run plan/reuse display.
7. **ShotBankV1 schema — PASS.** Added the schema for bank identity, source pulls, items, CandidateV2 records, and exclusion counts.
8. **W690l test — PASS.** The injected-runner fixture covers filtering, ordering, caps, beat-scoped P04 edges, the absent-file behavior, A01-A06 order, reuse/invalidation, failure/resume, and ledger entries.

## Acceptance

- `node --check` on every changed `.mjs` — **PASS**.
- `node build/tools/test_w690l_authoring_front_end.mjs` — **PASS**.
- `node build/tools/test_rule_registry.mjs` — **PASS** (341 rules; all config files tiered).
- `node build/tools/test_architecture_regressions.mjs` — **PASS**.
- `npm.cmd run test:affected -- --base 4b656362166572c54e6c42d79528890920f5570c` — **FAIL**, summary `passed=204 failed=2`. `build/tools/test_p_engine_rebind.mjs` fails because route `research-queries` is unmapped (`test_p_engine_rebind.mjs:122`). `build/tools/test_p_supervisor.mjs` fails because `script-independent-review` does not resolve to an allowlisted creative route (`build/tools/lib/autopilot_supervisor.mjs:2014`). These failures concern routing/rebind policy outside the W690l file allowlist and were not changed.
- Changed paths are confined to the W690l file allowlist — **PASS** (three tracked modifications plus the authorized new files and this report; `git diff --stat` lists only tracked allowlisted paths).
- `git diff --check` — **PASS**.

No commit, network access, or live provider chain was run.

## Director amendment (2026-10-20, Opus)

A06 no longer calls prepareEpisodeIntake (its binding is written only on the supervisor-controlled path). A06 now publishes the
authored narration + script as an autopilot inbox job per production/inbox/README.md (hidden staging dir, files, job.json last,
atomic rename) and records research/<EP>/inbox_publish.json; the supervisor claims the job and its controlled intake writes
build/intake/current_input_binding.json. Identical re-publish reuses the receipt; changed inputs require publish_job_revision.mjs.
test_w690l_authoring_front_end.mjs gained testInboxPublication. The two test:affected failures (test_p_engine_rebind unmapped
routes, test_p_supervisor creativeAuthor allowlist) were pre-existing W690h/W690n defects fixed on main in db04e0d9d and 274e14d2a.
