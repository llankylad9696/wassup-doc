# W652 implementation report

Implemented W652 steps one through five in the named files. No provider search was called by the admission preview; its search sentinel throws if invoked. The channel preview used a per-process Git `safe.directory` setting because the channel checkout is owned by a different Windows SID; no Git configuration was persisted.

## Acceptance

- `node build/tools/test_provider_frontier_admission_message.mjs` — **PASS**
- `node build/tools/test_pool_slice_stream.mjs` — **PASS**
- `node build/tools/test_provider_rate_limits.mjs` — **PASS**
- `node build/tools/test_w537_media_pacing.mjs` — **PASS**
- `node build/tools/test_rule_registry.mjs` — **PASS** (`303 rules; 15 AGENTS HARD RULE declarations; all config files tiered`). The first run identified the missing rule symbol and code enforcement point; both were added before this passing rerun.
- `node build/tools/test_architecture_regressions.mjs` — **PASS** (`P00-P13 map/package/gate bijection, supervisor-owned startup and recovery, typed receipt validation, and no selectable legacy stage routes verified`).
- `node --check plan/tools/p04_admission_preview.mjs` — **PASS**
- `node --check build/tools/lib/provider_frontier.mjs` — **PASS**
- `node --check build/tools/lib/provider_clients.mjs` — **PASS**
- Parse `build/config/provider_rate_limits.json` and `build/config/rule_registry.json` as JSON — **PASS**
- Real channel preview command shown below — **PASS** (offline result printed in full).

Consumer-grep matches and results:

- `build/tools/test_pool_slice_stream.mjs` — **PASS**
- `build/tools/test_provider_frontier_admission_message.mjs` — **PASS**
- `build/tools/test_provider_rate_limits.mjs` — **PASS**
- `build/tools/test_w537_media_pacing.mjs` — **PASS**

## Real offline admission preview

Command:

```text
node plan/tools/p04_admission_preview.mjs --channel "C:/Users/munya/Desktop/TQP hyper/channels/titanic-works" --episode EP001 --run run-v1-c24dca111a8d1e06f13065b07316e26e947feaac33a29ae542bd189858730ef7
```

Output:

```json
{
  "providers": {
    "commons-agency": {
      "planned": 1155,
      "admitted": 1155,
      "refused": 0,
      "refusedByMessage": {}
    },
    "dpla": {
      "planned": 304,
      "admitted": 304,
      "refused": 0,
      "refusedByMessage": {}
    },
    "nara": {
      "planned": 1090,
      "admitted": 1090,
      "refused": 0,
      "refusedByMessage": {}
    },
    "openverse": {
      "planned": 455,
      "admitted": 455,
      "refused": 0,
      "refusedByMessage": {}
    },
    "pexels": {
      "planned": 596,
      "admitted": 596,
      "refused": 0,
      "refusedByMessage": {}
    },
    "unsplash": {
      "planned": 301,
      "admitted": 301,
      "refused": 0,
      "refusedByMessage": {}
    },
    "usgs-3dep": {
      "planned": 8,
      "admitted": 8,
      "refused": 0,
      "refusedByMessage": {}
    },
    "web-discovery": {
      "planned": 643,
      "admitted": 643,
      "refused": 0,
      "refusedByMessage": {}
    },
    "wikimedia": {
      "planned": 1263,
      "admitted": 1263,
      "refused": 0,
      "refusedByMessage": {}
    }
  },
  "requirementsWithoutVariants": {}
}
```

## `git diff --stat`

```text
 build/config/provider_rate_limits.json    |  2 +-
 build/config/rule_registry.json           | 19 +++++++++++++++++++
 build/tools/lib/gate_file_tiers.mjs       |  1 +
 build/tools/lib/provider_clients.mjs      |  4 ++--
 build/tools/lib/provider_frontier.mjs     | 19 ++++++++++++++++---
 build/tools/test_provider_rate_limits.mjs |  2 +-
 6 files changed, 40 insertions(+), 7 deletions(-)
```

This standard `git diff --stat` omits the three untracked deliverables until staged: `plan/tools/p04_admission_preview.mjs`, `build/tools/test_provider_frontier_admission_message.mjs`, and this report.
