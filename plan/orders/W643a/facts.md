# W643a facts

## 1. Structure

| Execution order | Lines | Phase | Earlier state consumed |
|---|---:|---|---|
| 1 | 28–33, 45–47 | Create test runtime and fixture handles; seed engine fixture (`seedEngineRepo`) | `repoRoot`, `tempRoot`; creates `engineRoot`, `channelRoot`, `testsRun` in fixture constructor. |
| 2 | 48–98 | Initial release, evidence/tag checks, forged evidence rejection, synthetic qualification genesis, production-mode adoption and tampering | `first`, its evidence and tag; `engineRoot`, `fixtureEpisode`. |
| 3 | 99–110 | Release reuse and dirty-tree/channel-owned/runtime-state checks | `first`, `baselineHash`, mutations to `engineRoot`. |
| 4 | 112–148 | Same-engine qualification successor, adoption and protected profile re-pin | `first`, `sameEngineSuccessor`, generation-zero engine fixture/adoption state. |
| 5 | 149–190 | Generation-one reuse, changed engine tree, staged/candidate mutation rejection, second release | `sameEngineSuccessor`, adopted projection and adoption bytes, `engineRoot`. |
| 6 | 199–298 | Create/populate independent channel fixture; first and successor sync/adoptions; lineage and cache reconstruction checks | `first`, `sameEngineSuccessor`, `channelRoot`, `qualificationInputPaths`, `engineRoot`. |
| 7 | 299–340 | Reject untagged/bare/legacy/tree-only sync references; sync second release; inspect runtime isolation | `second`, tags/releases and existing channel fixture from phase 6. |
| 8 | 341–398 | Third/fourth release, final sync and gate adoption checks | Current channel/engine fixture and accumulated release state; `fourth`. |
| 9 | 404–555 | Tamper/recovery checks for release evidence, projection, gate, lineage, tag and protected/channel-owned paths | `fourth` and the channel fixture prepared above. |
| 10 | 556–570 | Affected-test mapping assertions and PASS output | Repository source/config plus prior run state in `testsRun`. |
| 11 | 571–573 | `finally` cleanup via `trainRuntime.finish(true)` | `trainRuntime` created at line 30. |

The phases after seeding are state-dependent: the first release result is stored in `first` and reused by later release, tag, adoption and sync cases (lines 48–98, 99–148, 199–298); `sameEngineSuccessor` and its adopted bytes feed later generation/reuse and channel scenarios (lines 112–190, 199–298); `second` feeds sync tests (lines 191–198, 299–340); and `fourth` feeds final sync/adoption and tamper cases (lines 350–555). The channel fixture is initialized once at lines 199–240 and then reused through the remaining channel scenarios; no scenario calls `seedEngineRepo` again (only call at line 46; definition at `build/tools/lib/release_train_fixture.mjs:263`).

## 2. Timing

Command run: `node --cpu-prof --cpu-prof-dir=C:\Users\munya\AppData\Local\Temp\W643a-48640154fe8c4d1db0c83efcc612690c build/tools/test_engine_release_train.mjs`; exit 0. Test output reported `wallMs=177879`, or **177.879 seconds** (quoted run output). The profile was `CPU.20261018.212916.16532.0.001.cpuprofile` in that temp directory. The script used to sum `timeDeltas` by `callFrame.functionName + url` was:

```powershell
$js=@'
const p=JSON.parse(require('node:fs').readFileSync(process.argv[1],'utf8'));
const n=new Map(p.nodes.map(x=>[x.id,x.callFrame]));const d=new Map();
for(let i=0;i<p.samples.length;i++){const f=n.get(p.samples[i]);const k=f.functionName+' | '+f.url;d.set(k,(d.get(k)||0)+(p.timeDeltas?.[i]||0));}
console.log([...d].sort((a,b)=>b[1]-a[1]).slice(0,15).map(([k,v])=>(v/1e6).toFixed(3)+'s | '+k).join('\n'));
'@; & node -e $js $profile
```

| Rank | Self time | Function + URL |
|---:|---:|---|
| 1 | 112.451 s | `spawnSync` — `node:internal/child_process` |
| 2 | 15.288 s | `stat` |
| 3 | 6.172 s | `RegExp: import/export specifier` |
| 4 | 5.530 s | `relative` — `node:path` |
| 5 | 5.457 s | `resolve` — `node:path` |
| 6 | 5.100 s | `open` |
| 7 | 3.897 s | `RegExp: dynamic import specifier` |
| 8 | 2.668 s | `existsSync` |
| 9 | 2.303 s | `join` — `node:path` |
| 10 | 1.979 s | `normalizeString` — `node:path` |
| 11 | 1.844 s | `lstat` |
| 12 | 1.563 s | `readFileUtf8` |
| 13 | 1.441 s | `dependencyClosure` — `build/tools/affected_tests.mjs` |
| 14 | 0.998 s | `isFileCached` — `build/tools/affected_tests.mjs` |
| 15 | 0.973 s | `normalize` — `node:path` |

Existing SECTION output: `seedEngineRepo 1692 ms`; `runRelease` calls 1–12 totaled 40,776 ms from the emitted per-call values (the exact values, in order: 10022, 1054, 2176, 331, 2196, 4470, 1445, 374, 2355, 3993, 5555, 6805 ms); `adoptReleaseWithStageContext` calls 1–6: 1508, 5490, 4963, 6808, 4567, 5724 ms. These SECTION calls omit scenario work between wrappers, the two direct `production_mode.mjs` children, eight direct `channel_sync.mjs` children, Git helper calls, and final cleanup. Profile self time attributes 112.451 s to `spawnSync`; thus child-process synchronization is the largest sampled self-time category. (SECTION wrapper definitions: `build/tools/test_engine_release_train.mjs:35-43`; call sites: lines 48–570.)

## 3. Child processes

Static spawn-site inventory from the test and its directly imported fixture/release/adoption/sync/affected-test helpers:

| Site | Calls / scope evidenced by source |
|---|---|
| `build/tools/test_engine_release_train.mjs:86,93` | Two explicit `spawnSync(process.execPath, production_mode.mjs...)` calls, one successful adoption and one tampered-adoption case. |
| `build/tools/test_engine_release_train.mjs:241,260,299,304,316,321,325,359` | Eight explicit `spawnSync(process.execPath, channel_sync.mjs...)` calls for first/successor/untagged/bare-tree/legacy/tree-only/second/final release sync cases. |
| `build/tools/lib/release_train_fixture.mjs:60,69,144,168,202` | Git text/byte helpers, qualification object write, injectable `recordRun` runner, and a production-mode adoption helper. The fixture's normal `run` and `runTest` use spawnSync; `recordRun` is called by release validation. |
| `build/tools/engine_release.mjs:28,246,488,835` | Git helper and tree listing spawnSync; comparison classification can spawn tests; release body defaults both command/test runners to `spawnSync`. Release invocation sites are `test_engine_release_train.mjs:48,99,112,155,182,191,341,351`. |
| `build/tools/affected_tests.mjs:23,509,1090,1193,1264,1285` | Git helper; process-tree termination helper; pooled child runner; individual test spawn; HEAD query; pool selection. Which runner branches execute depends on the selected affected-test set and pool. |
| `build/tools/lib/engine_tree.mjs:46,119,148,166,209`; `channel_runtime_state.mjs:9`; `gate_integrity.mjs:208`; `automatic_repair.mjs:22`; `release_marker.mjs:9,27,34`; `provider_qualification_release.mjs:59`; `engine/tests/support/exact_head.mjs:5` | Additional Git or process-helper sites reachable through the imported release/adoption paths; these are call sites, not a count of dynamic invocations. |

This run's profile reports **112.451 seconds self time in `spawnSync`**, but the supplied profile aggregation is by function frame, not process invocation count. Static grep counts call expressions/sites and cannot establish a total dynamic invocation count: several sites are inside loops/helpers and the test does not emit per-child counts. `npm` spawn sites were NOT FOUND in the listed direct test/fixture/release paths (search: `rg -n 'spawnSync|execFileSync|spawn\\('` over the listed files); the explicit children in the test invoke Node scripts, and fixture/release helpers invoke Git and Node test runners.

## 4. Fixture seeding

`createReleaseTrainFixture` is defined at `build/tools/lib/release_train_fixture.mjs:26`; it creates fixture paths/closures. Its returned `seedEngineRepo` implementation is at lines 263–353, and the test calls it once at `build/tools/test_engine_release_train.mjs:46`. The seed function explicitly copies six files (`engine_tree_policy.json`, `engine_release_policy.json`, `provider_qualification_policy.json`, `provider_docs_audit.json`, `duration_budgets.json`, `.gitattributes`) at fixture lines 268–269 and 288–289; it writes additional generated fixture files and protected/suite placeholders at lines 264–287 and 290–352. It commits the baseline once at line 352 and switches branch at line 353. Therefore the count of explicitly copied source files is **six**; total generated/written file count is not a fixed literal in this function because the protected-file and suite loops depend on `GATE_FILES_HARDCODED`, `CRITICAL_TESTS`, `STRESS_TESTS`, and existing paths (lines 320–343).

The channel repository is initialized later in the test at lines 199–240 by `git init`, checkout and release fetch; it is not a second call to `seedEngineRepo`. Search for calls: `rg -n 'seedEngineRepo\\(' build/tools/test_engine_release_train.mjs` returns the single call at line 46 (definition is in `build/tools/lib/release_train_fixture.mjs:263`). No scenario re-seeds the engine fixture from scratch.
