# W642a facts

## 1. Dependencies in this worktree

`Test-Path node_modules` returned `False`; therefore this worktree has no `node_modules` directory to classify as a junction, copy, or partial tree. The requested command `node -p "require('fs').lstatSync('node_modules').isSymbolicLink()"` cannot run successfully because the path is absent (Node `ENOENT`). `Test-Path node_modules/maplibre-gl/dist/maplibre-gl.mjs` returned `False`; `node_modules/hyperframes/package.json` is absent, so there is no version to quote. (Quoted command output.)

## 2. Lane dependency preparation

`REQUIRED_MODULES` lists `acorn`, `ffmpeg-static`, `ffprobe-static`, `maplibre-gl`, `sharp`, `puppeteer-core`, and `smol-toml` (`plan/tools/prepare_lane_dependencies.mjs:6`). `resolveDependencyEntries(base)` obtains each list member's path by running `import.meta.resolve(name)` in a child Node process with `cwd: base` (`plan/tools/prepare_lane_dependencies.mjs:41-53`). It verifies source resolutions against `node_modules` and computes their relative paths (`plan/tools/prepare_lane_dependencies.mjs:72-75`), then verifies the same resolutions in the worktree (`plan/tools/prepare_lane_dependencies.mjs:77-81`).

`copyTree` recursively copies every directory and file under the dependency root, skipping only entries named `.main-junction`; its copy operation is not restricted to `REQUIRED_MODULES` (`plan/tools/prepare_lane_dependencies.mjs:23-39`). The required list is used for resolution/validation, while the complete tree is copied (`plan/tools/prepare_lane_dependencies.mjs:67-81`).

Caller in `lane.sh`: **NOT FOUND**. Exact search: `rg -n "prepare_lane_dependencies" plan/tools/lane.sh` returned no matches. (Quoted search result.)

## 3. Direct test outcomes and roots

- `node build/tools/test_treatment_registry.mjs` failed with: `Error: treatment_registry: missing treatment vendor node_modules/maplibre-gl/dist/maplibre-gl.mjs`. The helper forms its source using `resolveInside(root, relative, ...)` and tests that path (`build/tools/lib/treatment_registry.mjs:86-89`); the test's `ROOT` is the checkout containing the test file (`build/tools/test_treatment_registry.mjs:25`).
- `node build/tools/test_title_safe_containment.mjs` failed with: `Error: hyperframes-render-wrapper: catalog render requires the pinned HyperFrames 0.8.67 package`. The helper builds `packageRoot` as `path.join(projectRoot, "node_modules", "hyperframes")` and checks its `package.json` and exact version (`build/tools/lib/hyperframes_render_wrapper.mjs:10-16`); the test root is derived from its own file path (`build/tools/test_title_safe_containment.mjs:11`), and passes it to the render check (`build/tools/test_title_safe_containment.mjs:36`).
- `node build/tools/test_audio_timeline.mjs` failed with the decisive assertion `AssertionError [ERR_ASSERTION]: Expected values to be strictly equal: null !== 0`, at `test_audio_timeline.mjs:34:68`. Line 34 asserts `result.status === 0` for a spawned ffmpeg command. The test chooses `ffmpeg` from `FFMPEG_PATH` or `path.join(projectRoot, "node_modules", "ffmpeg-static", "ffmpeg.exe")`; `projectRoot` is `process.cwd()` (`build/tools/test_audio_timeline.mjs:13`, `:29-34`). Thus this command resolves its binary against the invocation working directory (the worktree here), not a package-relative test root.

## 4. Main-checkout write path and EPERM evidence

The affected-test cache path derives from `releaseMarkerPath(root)`, whose Git command asks for `--git-common-dir` and returns a path inside that shared directory (`build/tools/lib/release_marker.mjs:8-13`). In this worktree, `git rev-parse --git-common-dir` printed `C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.git` (quoted command output). `canonicalTestCachePath` places the test cache beside that marker (`build/tools/affected_tests.mjs:675-681`), and `writeTestCache` creates the parent and writes/renames the cache there (`build/tools/affected_tests.mjs:791-806`). This is the identified affected-test code path that can write in the main checkout's shared `.git` directory from a lane worktree.

The `build/runtime` check in this worktree showed `LinkType` empty and `realpath` equal to the worktree's own `build/runtime` path (quoted PowerShell/Node output), so no runtime junction to the main checkout was observed here. The prescribed broad search was `rg -n "Wassup Doc|realpathSync|build/runtime" build/tools plan/tools`; among its matches, the explicit main-checkout absolute path is in `plan/tools/lane_cycle.sh:37`, where a review path is placed in generated text. The EPERM incident itself was not reproduced by these direct test runs; no more specific failing open path is established by this evidence.

## 5. Recovery-memo status delta

Before `node build/tools/test_p_recovery_memo.mjs`, `git status --short` printed no lines. The test exited zero and reported four passing tests (`4` pass, `0` fail). Afterward, `git status --short` again printed no lines. New status lines: **none**. (Quoted command output.) The entrypoint imports `./fixtures/p_recovery_memo_fixture.mjs` after setting `W533_MEMO_GROUP` (`build/tools/test_p_recovery_memo.mjs:1-3`).
