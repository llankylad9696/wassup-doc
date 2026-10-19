# W676 report

## Implementation

1. **P05 policy config:** grouped `upload.wikimedia.org` and `thumb.wikimedia.org` under `wikimedia-media`, set the shared concurrency to two, and configured the conservative 24 Mbps / ten second window with the Robot Policy URL.
2. **P05 host keys and validation:** exported `p05HostKey`, used it for materialize and all-mode host limiter keys, and added fail-closed group, hostname, concurrency-entry, and bandwidth validation.
3. **Download pacing:** added the optional `bandwidth` download option and one process-wide byte-window map per policy key. Unconfigured downloads retain their existing behavior.
4. **Production media service:** reads the P05 group/bandwidth config once per service instance and applies the matching bandwidth policy to transfers from configured hosts.
5. **Search concurrency:** set Wikimedia to two and Commons Agency to one under `mediaAcquisition.searchConcurrency.perProvider`; left `mediaProviderLimits` unchanged.
6. **Regression and governance:** added the local-server regression, registered it in `GATE_FILES_AUTO`, mapped affected tests, and added the enforced rule registry row.

## Acceptance

- `node --check` on all changed `.mjs` files — **PASS**.
- `node -e "for(const f of ['build/config/p05_demand.json','build/config/provider_rate_limits.json'])JSON.parse(require('fs').readFileSync(f,'utf8'))"` — **PASS**.
- `node build/tools/test_wikimedia_media_policy.mjs` — **PASS**.
- `node build/tools/test_p05_demand.mjs` — **FAIL**. Its existing temporary fixture at `build/tools/test_p05_demand.mjs:70` keeps `downloadHostGroups` but replaces `downloadHostConcurrency` with `{default:1}`. The new required validation rejects the missing `wikimedia-media` entry. The fixture is outside this order's allowed file list, so it was not modified.
- `node build/tools/test_p05_ladder_retry.mjs` — **PASS**.
- `node build/tools/test_http.mjs` — **absent**.
- `node build/tools/test_rule_registry.mjs` — **PASS** (`313 rules; 15 AGENTS HARD RULE declarations; all config files tiered`).
- `node build/tools/test_architecture_regressions.mjs` — **PASS**.
- `git diff --stat` — **PASS**; listed tracked changes are within the ordered Files list. The new test and this report are untracked additions within that same list.
- `git diff --check` — **PASS** (clean).
