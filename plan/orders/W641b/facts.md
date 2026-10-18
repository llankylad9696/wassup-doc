## 1. `test_engine_release_train.mjs`

- Command output: `test_engine_release_train: PASS (wallMs=454820; content-addressed reuse, validate-once adoption, stress gating, release tag sync, runtime isolation, affected tests)`. Total: **454.820 seconds** (quoted command output).
- This file declares no Node `test()`/`it()` subtests (`rg -n "^\\s*(test|it|describe)\\(" build/tools/test_engine_release_train.mjs`: no matches). It prints instrumented operation timings as `SECTION` lines instead (instrumentation: [test_engine_release_train.mjs:34-42](../../../build/tools/test_engine_release_train.mjs:34)). These are all the emitted operation timings, sorted descending; durations are quoted verbatim from the command output:

  | Operation | Reporter output | Seconds |
  |---|---:|---:|
  | `adoptReleaseWithStageContext:6` | `SECTION adoptReleaseWithStageContext:6 31606` | 31.606 |
  | `runRelease:12` | `SECTION runRelease:12 30531` | 30.531 |
  | `runRelease:1` | `SECTION runRelease:1 15003` | 15.003 |
  | `adoptReleaseWithStageContext:3` | `SECTION adoptReleaseWithStageContext:3 6860` | 6.860 |
  | `runRelease:11` | `SECTION runRelease:11 6781` | 6.781 |
  | `adoptReleaseWithStageContext:2` | `SECTION adoptReleaseWithStageContext:2 6610` | 6.610 |
  | `adoptReleaseWithStageContext:4` | `SECTION adoptReleaseWithStageContext:4 5989` | 5.989 |
  | `runRelease:6` | `SECTION runRelease:6 5388` | 5.388 |
  | `runRelease:10` | `SECTION runRelease:10 4769` | 4.769 |
  | `adoptReleaseWithStageContext:5` | `SECTION adoptReleaseWithStageContext:5 4638` | 4.638 |
  | `runRelease:9` | `SECTION runRelease:9 2727` | 2.727 |
  | `runRelease:3` | `SECTION runRelease:3 2416` | 2.416 |
  | `runRelease:5` | `SECTION runRelease:5 1960` | 1.960 |
  | `adoptReleaseWithStageContext:1` | `SECTION adoptReleaseWithStageContext:1 1806` | 1.806 |
  | `runRelease:7` | `SECTION runRelease:7 1695` | 1.695 |
  | `runRelease:2` | `SECTION runRelease:2 1470` | 1.470 |
  | `runRelease:4` | `SECTION runRelease:4 392` | 0.392 |
  | `runRelease:8` | `SECTION runRelease:8 379` | 0.379 |

- The suite seeds temporary engine/channel repositories before its release/adoption operations ([test_engine_release_train.mjs:28-48](../../../build/tools/test_engine_release_train.mjs:28)); `runRelease` wraps the release-train fixture operation ([test_engine_release_train.mjs:34-37](../../../build/tools/test_engine_release_train.mjs:34)), while adoption wraps the fixture's adoption operation ([test_engine_release_train.mjs:39-42](../../../build/tools/test_engine_release_train.mjs:39)). The five slowest timed operations therefore set up/run: adoption of the engine release with stage context (operation 6); release train case 12; initial release train case 1; channel adoption case 3; release train case 11. Their exact individual fixture-builder, Git-invocation, and child-process counts are **NOT FOUND**: the source times wrapper calls but does not instrument per-wrapper Git/child process counts (see the wrappers at [test_engine_release_train.mjs:34-42](../../../build/tools/test_engine_release_train.mjs:34), fixture Git/process wrappers at [release_train_fixture.mjs:56-69](../../../build/tools/lib/release_train_fixture.mjs:56), [release_train_fixture.mjs:168-168](../../../build/tools/lib/release_train_fixture.mjs:168), and [release_train_fixture.mjs:202-202](../../../build/tools/lib/release_train_fixture.mjs:202)). The release suite's process-spawn call sites are production-mode Node children and channel-sync Node children ([test_engine_release_train.mjs:86-93](../../../build/tools/test_engine_release_train.mjs:86), [test_engine_release_train.mjs:241-241](../../../build/tools/test_engine_release_train.mjs:241), [test_engine_release_train.mjs:260-260](../../../build/tools/test_engine_release_train.mjs:260), [test_engine_release_train.mjs:299-325](../../../build/tools/test_engine_release_train.mjs:299), [test_engine_release_train.mjs:359-359](../../../build/tools/test_engine_release_train.mjs:359)); call-site counts are not a per-operation count.

## 2. `test_p_recovery_memo.mjs`

- Reporter output gives `ℹ duration_ms 49563.5365`: total **49.564 seconds** (quoted command output).
- Four subtests were reported; no fifth subtest exists in this run. Sorted slowest first, with each duration verbatim:

  | Subtest | Reporter duration |
  |---|---:|
  | `manifest metadata, pointer, map, root, and run identities cannot borrow a pass` | `16700.9539ms` |
  | `touching an output invalidates and reseeds, while changed bytes and deletion stay stale` | `13797.3392ms` |
  | `unchanged eligible P04 and P05 receipts run once per process while currency and checkedAt stay fresh` | `10135.7087ms` |
  | `gate-hash, malformed receipt, and stale owner bindings do not reuse a prior pass` | `6382.0377ms` |

- Recovery memo identity censuses module `build/tools` with source-file state, module `build/schemas` with all files, and—only if the resolved project root differs from the module root—project `build/schemas` with all files ([p_recovery_resolver.mjs:351-353](../../../build/tools/lib/p_recovery_resolver.mjs:351)). `memoTreeState` enumerates directory entries and hashes eligible file state; `allFiles:true` includes every file ([p_recovery_resolver.mjs:123-143](../../../build/tools/lib/p_recovery_resolver.mjs:123)). In this checkout the one-off counts were `git ls-files build/tools | wc -l` → `1321`, and `git ls-files build/schemas | wc -l` → `123` (quoted command output). The project-root schema census is skipped when roots are equal ([p_recovery_resolver.mjs:353](../../../build/tools/lib/p_recovery_resolver.mjs:353)). Thus each of the four subtests is associated with a possible module census of 1,321 tracked paths and module schema census of 123 tracked paths; resolver caching can reuse an existing census ([p_recovery_resolver.mjs:119-125](../../../build/tools/lib/p_recovery_resolver.mjs:119)).

## 3. Serial ordering and lane scheduling

- `orderSerialLaneTests` sorts changed tests first when `changedTests` is supplied; then tests with recorded durations before unknown durations; known durations descending; ties and unknown durations alphabetically by normalized path ([affected_tests.mjs:1137-1149](../../../build/tools/affected_tests.mjs:1137)). The ordering rule is therefore **longest recorded test first within the same changed/unchanged group**, not unconditionally across changed status.
- `poolLanePlan` groups by resource and orders each queue using that rule ([affected_tests.mjs:1152-1165](../../../build/tools/affected_tests.mjs:1152)). `runPoolLanes` starts all lane runners through one `Promise.all`; lanes do not wait for one another to finish ([affected_tests.mjs:1168-1175](../../../build/tools/affected_tests.mjs:1168)).

## 4. Adopted provider channel fixture

- `createAdoptedProviderChannelFixture` calls `cloneAtCapturedSource` for engine then channel ([adopted_provider_channel.mjs:128-149](../../../build/tools/fixtures/adopted_provider_channel.mjs:128)). Each clone runs, in order: `git -c safe.directory=<canonicalRepo> -C <canonicalRepo> rev-parse --verify HEAD^{commit}` (line 34); `git -c safe.directory=<canonicalRepo> clone --shared --no-checkout --single-branch --no-tags -- <canonicalRepo> <destination>` (38); destination `config core.autocrlf false` (39); destination `config core.longpaths true` (40); source `rev-parse --verify HEAD^{commit}` again (41); destination `cat-file -e <capturedHead>^{commit}` (43); destination `update-ref refs/heads/w358-fixture <capturedHead> <zeroOid>` (44); destination `checkout w358-fixture` (45); destination `rev-parse HEAD` (46); destination `config user.name Fixture` (47); destination `config user.email fixture@example.invalid` (48) ([adopted_provider_channel.mjs:32-48](../../../build/tools/fixtures/adopted_provider_channel.mjs:32)).
- After those clone commands, source line 156 conditionally commits the qualification-input overlay; if inputs differ, channel runs `fetch --no-tags` (157), `reset --hard` (158), and `rev-parse HEAD` (159). Release construction runs engine `add -f` (98), `commit` (99), `branch --show-current` (104), `add -f` (106), `commit` (107), `tag -a` (108). Fixture adoption setup then fetches the release tag and `merge --ff-only` (166-167); commits channel identity (172); resolves the tag commit (173). With lineage seeding enabled, it runs `hash-object -w --stdin`, `update-ref`, then helper `commit` which runs `add -A`, `commit`, and `rev-parse HEAD` ([adopted_provider_channel.mjs:95-108](../../../build/tools/fixtures/adopted_provider_channel.mjs:95), [adopted_provider_channel.mjs:112-124](../../../build/tools/fixtures/adopted_provider_channel.mjs:112), [adopted_provider_channel.mjs:153-173](../../../build/tools/fixtures/adopted_provider_channel.mjs:153)).
- The one-call timing command output was `{"createMs":107023,"cleanupMs":7128,"totalMs":114151}`: fixture creation **107.023 seconds**, cleanup **7.128 seconds**, total **114.151 seconds** (quoted command output). The call explicitly invoked `fixture.cleanup()`; cleanup removes the temporary fixture container ([adopted_provider_channel.mjs:136-143](../../../build/tools/fixtures/adopted_provider_channel.mjs:136)).
- Grep call-site counts (`rg -n "createAdoptedProviderChannelFixture" ...`, quoted matches): `test_provider_revalidation.mjs` 1; `test_provider_qualification_release.mjs` 1; `test_provider_qualification_genesis.mjs` 2; `test_w358_p04_p06_real.mjs` 1; `test_w593_lineage_incremental.mjs` 2. Call-site lines: [test_provider_revalidation.mjs:5-12](../../../build/tools/test_provider_revalidation.mjs:5), [test_provider_qualification_release.mjs:13-22](../../../build/tools/test_provider_qualification_release.mjs:13), [test_provider_qualification_genesis.mjs:13-17](../../../build/tools/test_provider_qualification_genesis.mjs:13), [test_w358_p04_p06_real.mjs:11-27](../../../build/tools/test_w358_p04_p06_real.mjs:11), [test_w593_lineage_incremental.mjs:8-64](../../../build/tools/test_w593_lineage_incremental.mjs:8).

## 5. Resource workers and machine

- `RESOURCE_LANE_WORKERS` sets `git-heavy: 3` and `fs-heavy: 4`; `resourceLaneWorkers` returns the configured value ([hardening_test_catalog.mjs:83-90](../../../build/tools/lib/hardening_test_catalog.mjs:83)).
- `node -p "os.cpus().length"` output: `12` (quoted command output).
- `node -p "os.freemem()/2**30"` output: `4.277446746826172` GiB (quoted command output).
