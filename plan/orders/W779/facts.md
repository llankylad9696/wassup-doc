# W779 facts: dependency installs for pinned Remotion repositories

## Scope and method

The intake manifest configures three installable Git repositories: RenderComp `free-remotion-templates` at `f648980e528defb7594e24c6447055f0540f340b`, `av/remotion-bits` at `de35fda84b7b6acbe549a0b302a82ef211e8ef1e`, and `kapishdima/remocn` at `7aebcbe6514ed9e54e3a4a6786f83f8425a4a9af`. The configured website listing has no repository/ref and is not installable. The fetched source trees and installed dependencies are measurement scratch under `build/cache/remotion_library` in this W779 worktree. The rerun used a W779-local intake config and output; the tracked catalog index was restored byte-for-byte to HEAD after the intake command.

The registry license evidence records every direct `dependencies`, `devDependencies`, and `optionalDependencies` entry at the exact version in that source's lockfile. “Outside” below means the npm registry's `license` field is not itself one of the listed SPDX values; compound `MIT OR Apache-2.0` values are called out separately because both options are on the allow-list. Full package names, locked versions, and exact registry fields are in [direct-dependency-licenses.json](evidence/direct-dependency-licenses.json).

## Source results

| Pinned source | Lockfile and expected manager | Lock entries / actual install | Direct dependency registry licenses | Install with scripts disabled and bundle outcome |
|---|---|---|---|---|
| RenderComp/free-remotion-templates | `package-lock.json` (lockfile v3); npm (`npm ci`) | 297 package records in lock; `npm ci --ignore-scripts` added 252 packages; installed `node_modules` size 242,461,336 bytes (231.23 MiB). | Six direct dependencies. Two outside the list: `@remotion/cli@4.0.518` and `remotion@4.0.518` report `SEE LICENSE IN LICENSE.md`. The other four registry fields are allow-listed. | **Yes for the tested intake:** scripts-disabled install succeeded and all 50 discovered compositions indexed/bundled; zero exclusions. |
| av/remotion-bits | `package-lock.json` (lockfile v3); npm (`npm ci`) | 409 package records in lock; `npm ci --ignore-scripts` added 299 packages; installed `node_modules` size 189,197,160 bytes (180.43 MiB). | 23 direct dependencies. No non-allow-listed license choice. `@biomejs/biome` reports `MIT OR Apache-2.0`; both options are on the list. | **Install: yes. Bundle: no.** The sole discovered entry point fails because its import resolves outside the pinned checkout to a missing `src/components/MotionTransition`; install scripts do not repair that source path. |
| kapishdima/remocn | `bun.lock` (Bun lockfile v1, configVersion 1); Bun (`bun install --frozen-lockfile`) | 957 locked package descriptors; **no source install completed**, so installed package count and size are unavailable. Bun was absent. Bun `1.4.4` and `1.3.8` Windows x64 npm distributions both failed to launch with Windows' “not compatible with the version of Windows you're running” loader message. | 63 direct dependencies. Registry metadata fields outside the list: `@paper-design/shaders-react@0.0.76` (`SEE LICENSE IN https://github.com/paper-design/shaders/blob/main/LICENSE`); `@remotion/bundler@4.0.530`, `@remotion/cli@4.0.530`, `@remotion/google-fonts@4.0.530`, `@remotion/player@4.0.530`, `@remotion/renderer@4.0.530`, and `remotion@4.0.530` (`SEE LICENSE IN LICENSE.md`); `@remotion/studio-protocol@4.0.530` (`Remotion License`); `@remotion/transitions@4.0.530` (`UNLICENSED`); and `ogl@1.0.11` (`Unlicense`). `@biomejs/biome` and `takumi-js` report `MIT OR Apache-2.0` (both choices allowed). | Bun documents `bun install --ignore-scripts`, but this install and post-install bundle could not be tested here. The eleven source exclusions below therefore remain unverified after installation. |

Actual install output and size observations are summarized in [install-results.txt](evidence/install-results.txt). Lockfile record counts are in [lock-package-counts.txt](evidence/lock-package-counts.txt). The npm registry results are in the linked JSON package list.

## Intake after installs

The W769c intake code was run with the cached pinned source trees and the worktree-local output config. Across this selected three-source run it indexed 104 compositions and excluded 12. Per source:

| Source | Indexed | Excluded |
|---|---:|---:|
| RenderComp | 50 | 0 |
| remocn | 54 | 11 |
| remotion-bits | 0 | 1 |

The exclusions are listed by entry point and unresolved import in [intake-exclusions.txt](evidence/intake-exclusions.txt). The eleven `remocn` exclusions still name unresolved dependencies (`@fontsource/*`, `@paper-design/shaders-react`, `culori`, and `date-fns`) because its Bun install did not run. The `remotion-bits` import remains `../../../src/components/MotionTransition` from `demo/src/index.tsx`.

## remotion-bits path and upstream check

At the pinned commit, `demo/src/index.tsx` imports `../../../src/components/MotionTransition`. Relative to that entry point, the path climbs above the repository root. The expected file is also absent from the pinned tree. The checkout is a full, non-sparse clone (`git sparse-checkout list` reports it is not sparse); the repository has no `.gitmodules`. This is a source path defect at the pinned ref, not a missing submodule or sparse checkout.

The current remote `master` ref is still the pinned commit `de35fda84b7b6acbe549a0b302a82ef211e8ef1e`; `git ls-remote --heads --tags` found no newer branch or tag ref containing the missing file. No newer upstream commit to cite was found.

## License/install-script interpretation

The Remotion registry fields that say `SEE LICENSE IN LICENSE.md`, `Remotion License`, or `UNLICENSED` are outside the order's explicit allow-list and remain flagged for review. The package registry field alone does not provide the terms text. The exact fields and package versions are preserved in the JSON evidence. Both tested npm installs completed with lifecycle scripts disabled. Bun's official install documentation supports both `--frozen-lockfile` and `--ignore-scripts`, but neither was executable in this Windows environment, so no empirical `remocn` install/bundle claim is made.

## Evidence

- [install-results.txt](evidence/install-results.txt): commands, package counts, byte sizes, and the Bun runtime blocker.
- [direct-dependency-licenses.json](evidence/direct-dependency-licenses.json): every direct dependency, lockfile version, and npm registry `license` field.
- [intake-exclusions.txt](evidence/intake-exclusions.txt): post-install intake counts and each remaining exclusion.
- [intake-after-install.log](evidence/intake-after-install.log): raw intake command result.
- Registry/package-manager references: [npm ci](https://docs.npmjs.com/cli/commands/npm-ci), [Bun lockfile](https://bun.sh/docs/pm/lockfile), [Bun install](https://bun.sh/docs/pm/cli/install), [Bun lifecycle scripts](https://bun.sh/docs/pm/lifecycle), [Remotion bundle()](https://www.remotion.dev/docs/bundle), and [Remotion getCompositions()](https://www.remotion.dev/docs/renderer/get-compositions).
