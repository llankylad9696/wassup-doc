# W660a facts: traced `.codex` tree input

## 1. Traced reproduction

`affected_tests.mjs` launches a test with `TRACE_ROOT_ENV` set to the checkout, `TRACE_DIR_ENV` set to its trace directory, and adds `traceImportFlag()` to `NODE_OPTIONS` ([affected_tests.mjs:482-492](../../../build/tools/affected_tests.mjs#L482), [test_input_trace.mjs:11-20](../../../build/tools/lib/test_input_trace.mjs#L11)). I reproduced this for `node build/tools/test_workspace_hygiene.mjs` with `TQP_TEST_TRACE_ROOT=<checkout>`, `TQP_TEST_TRACE_DIR=<checkout>/.tmp/W660a/trace3`, `TQP_TEST_TEMP_ROOT=<checkout>/.tmp/t/r/W660a/test_workspace`, and `GIT_CEILING_DIRECTORIES=<checkout>/.tmp/t`; these mirror the contained runtime and Git ceiling used by the affected-tests launcher ([contained_temp.mjs:64-82](../../../build/tools/lib/contained_temp.mjs#L64)). `NODE_OPTIONS` included the temporary `.tmp/W660a/capture.mjs` preload and `test_input_trace.mjs`.

The resulting trace body's relevant entries were:

```json
"trees": [".codex"],
"lists": [],
"observed": {"@tree/.codex": "cff798f78208b43464740ce83c23c9b2c62f64412f8adf250a7c0798c87b12cc"}
```

There were no other repo-root tree/list entries. The traced run passed: `test_workspace_hygiene: PASS (dead temps, Python caches, archive-only leftovers, preship inventory, packet runtime sidecar)` (exit code zero; test's success output is at [test_workspace_hygiene.mjs:211-220](../../../build/tools/test_workspace_hygiene.mjs#L211)).

## 2. Call and captured stack

The triggering test call is `runStaleStateSweep({root, ...})` in `testGitInventoryFailureFailsClosed` ([test_workspace_hygiene.mjs:124-132](../../../build/tools/test_workspace_hygiene.mjs#L124)). Its stale-state inspection calls `gitPaths(base, ["ls-files", "--others", "-z", "--", ".codex"])` ([stale_state.mjs:537-545](../../../build/tools/lib/stale_state.mjs#L537)). While tracing that child command, `prepare()` records its existing root argument as `note("tree", absolute)` ([test_input_trace.mjs:480-489](../../../build/tools/lib/test_input_trace.mjs#L480)). The tracer then hashes that tree by recursively calling `list()` in `testInputDigest` ([canonical_test_cache_inputs.mjs:202-213](../../../build/tools/lib/canonical_test_cache_inputs.mjs#L202)).

The temporary `Error().stack` capture for the first recursive read of the real checkout's `.codex` began:

```text
at visit (.../build/tools/lib/canonical_test_cache_inputs.mjs:208:34)
at testInputDigest (.../build/tools/lib/canonical_test_cache_inputs.mjs:213:34)
at observe (.../build/tools/lib/test_input_trace.mjs:197:33)
at note (.../build/tools/lib/test_input_trace.mjs:240:23)
at prepare (.../build/tools/lib/test_input_trace.mjs:488:72)
at tracedSpawn (.../build/tools/lib/test_input_trace.mjs:518:43)
at gitPaths (.../build/tools/lib/stale_state.mjs:164:12)
at inspectStaleRuntimeState (.../build/tools/lib/stale_state.mjs:542:33)
```

Thus the trace's `@tree/.codex` is introduced by attribution of the relative `.codex` argument in the traced Git command, and its recursive filesystem walk is the tracer hashing the attributed tree. It is not a recursive `.codex` walk in the test body.

## 3. Purpose and whether the real `.codex` is needed

`testStaleClassesAndArchive` and `testGitInventoryFailureFailsClosed` create their roots through `fixture()` / `makeTestTempDir()` ([test_workspace_hygiene.mjs:13-17](../../../build/tools/test_workspace_hygiene.mjs#L13), [test_temp.mjs:79-86](../../../build/tools/lib/test_temp.mjs#L79)); their sweeps pass those fixture roots explicitly ([test_workspace_hygiene.mjs:49-80](../../../build/tools/test_workspace_hygiene.mjs#L49), [test_workspace_hygiene.mjs:124-132](../../../build/tools/test_workspace_hygiene.mjs#L124)). The `.codex` Git query is meant to enumerate untracked Codex evidence under the supplied stale-state root ([stale_state.mjs:537-546](../../../build/tools/lib/stale_state.mjs#L537)). The test's packet-sync child also specifies `--root` as the packet fixture ([test_workspace_hygiene.mjs:162-184](../../../build/tools/test_workspace_hygiene.mjs#L162)).

The test's stale-state and packet-sync behavior therefore does not require the real checkout's `.codex`. The real tree is pulled in by the tracer: it resolves the relative `.codex` command argument while preparing the Git child, records it as a tree, and hashes it. `runEngineOnly(process.cwd(), ...)` does run two source-ordering assertions against real repository files ([test_workspace_hygiene.mjs:156-159](../../../build/tools/test_workspace_hygiene.mjs#L156), [test_workspace_hygiene.mjs:162-184](../../../build/tools/test_workspace_hygiene.mjs#L162)); those calls do not explain the captured recursive `.codex` read.

## 4. Policy placement

- `engine_tree_policy.json` puts `.codex/**` in `directorPaths`; its note says director paths are not engine code and must not invalidate a release ([engine_tree_policy.json:140-148](../../../build/config/engine_tree_policy.json#L140)). `.codex/**` is absent from the listed `channelOwnedPaths`, `runtimeStatePaths`, and `releaseArtifactPaths` ([engine_tree_policy.json:3-34](../../../build/config/engine_tree_policy.json#L3), [engine_tree_policy.json:34-138](../../../build/config/engine_tree_policy.json#L34)).
- The trace's `VOLATILE_RUNTIME_INPUT` regex covers selected build runtime/analytics files and production job/completion paths; it does not match `.codex` ([test_input_trace.mjs:19](../../../build/tools/lib/test_input_trace.mjs#L19)).
- `.gitignore` specifically ignores `.codex/control-packet.runtime.json` and `.codex/archive/` ([.gitignore:95-97](../../../.gitignore#L95)); these lines do not ignore all of `.codex`.
