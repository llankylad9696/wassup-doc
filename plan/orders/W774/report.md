# W774 implementation report

## Changes

- Auto-adopt reads `package.json` and `package-lock.json` from the captured base commit with `git show`. It permits other tracked edits, reports their count and first twenty paths in `baseDirtyTrackedPaths`, and refuses at `clean-base` only for uncommitted tracked changes to those two dependency inputs. `baseLockHash` is the SHA-256 of the committed lock blob.
- `auto-adopt-` maintenance findings now receive class-two release-train steps.
- Catalog qualification identity now hashes sorted lock entries (`key`, `version`, and `integrity`) for executed HyperFrames packages. A missing or malformed lock, incomplete selected entry, or absent `node_modules/hyperframes` entry fails closed.

## Dry outcome on this HEAD

Ran `runAutoAdopt` on base `a0424041246c0bab473eacf35c5b991aa4f4966d` with network-free adapters: dependency proposals used each locked version as both current and latest, the HyperFrames registry returned no changes, and Remotion discovery returned no changes.

- Result: `status=current`, `dryRun=true`, `wouldAdopt=0`; no branch or gates were created.
- Committed lock SHA-256: `7f939e84fa6312e7585a26b6748a62e14747591398e9cbe9b8ca707b679fee2a`.
- At capture time, `baseDirtyTrackedPaths` was count six: the three changed implementation files and three changed tests. The report had not yet been created.

## Catalog lock keys hashed

The current package lock has these selected entries; each hash includes the entry key, version, and integrity:

- `node_modules/ffmpeg-static` — `5.3.0`
- `node_modules/gsap` — `3.15.0`
- `node_modules/hyperframes` — `0.8.200`
- `node_modules/sharp` — `0.35.4`

No `@hyperframes` or nested entries match on this HEAD.

## Validation

- PASS `node build/tools/test_w761_auto_adopt.mjs`
- PASS `node build/tools/test_w761b_release_train_auto_adopt.mjs`
- PASS `node build/tools/test_maintenance_digest.mjs`
- PASS `node build/tools/test_w751a_catalog_qualification.mjs` — `current=0 stale=448 selectable=0`; the existing indexed catalog verdicts require requalification under the changed item and implementation identities. No verdict records were rewritten.
- FAIL `node build/tools/test_w751b_catalog_treatments.mjs` — its temporary project fixture calls the identity helper without creating `package-lock.json`; the new fail-closed contract throws. W751b is outside this order's editable file list, so its fixture was left unchanged.
- FAIL `npm run test:affected -- --base HEAD` — the runner stopped after `build/tools/test_w771_catalog_harness.mjs` mutated tracked W771 fixture images and created `debug.log`. The two images were restored byte-for-byte from `HEAD`, and the test-created log was removed. The pool also reported `test_p_supervisor.mjs` and `test_w722_media_process_pool.mjs` as failed under load but passing alone before it stopped.

## Scope

The implementation and regression edits are limited to the six source/test files named by W774. The only additional file is this required report. Shared files were not edited.

The remaining validation issues are the unlisted W751b fixture update and the W771 harness repository mutation; they require follow-up outside this order's allowed file set.
