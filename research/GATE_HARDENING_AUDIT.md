# Gate hardening audit

Date: 2026-07-18  
Status: **BLOCKED — do not start Video 1 yet**

## Outcome

The ordinary architecture, provider, Grocery sourcing, and architecture-lint suites
pass. An adversarial pass found trust-boundary defects those suites do not test.
The pipeline is therefore not yet honestly “no escape hatches.”

## Proven findings

### P0 — direct gate-manifest repinning

`pinGateManifest()` is exported without enforcing a runner capability or user-only
reapproval context. A temporary untracked script successfully imported it and wrote a
new 96-file manifest marked as a reapproval.

Required repair:

- permit initial pinning only from the exact production-mode stage;
- require a hash-verified stage capability;
- require interactive `PRODUCTION_AGENT=user` for reapproval;
- refuse a dirty or uncommitted HARDCODED diff at initial baseline.

### P0 — arbitrary stage-wrapper child

`stage_runner.mjs` accepts any stage name and any executable. A harmless adversarial
probe successfully ran:

`unauthorized-stage -> node -e ...`

Required repair:

- derive the exact approved stage/child tuples from the HARDCODED `package.json`;
- refuse any tuple not present in that map;
- retain `shell:false`;
- add a regression that proves an arbitrary child exits nonzero.

### P0 — stage context is a public identifier, not a capability

`requireStageContext()` checks only `STAGE_RUN_ID`, an active journal record, and its
age. It does not verify `PIPELINE_INTERNAL_TOKEN` against `internalTokenHash`.

Required repair:

- require a 32-byte runner token;
- hash it and compare with `crypto.timingSafeEqual`;
- bind the child to the recorded parent PID and approved command.

### P0 — AUTO gates self-approve before proof

The first invocation after an AUTO gate change updates its baseline immediately. That
is auditable, but it is still an enforcement escape hatch: a weakened judge can run
before tests or a commit prove the change.

Required policy decision:

- correctness judges (`audit_*`, `verify_*`, `validate_*`, final-media checks, and
  authorization/destructive tools) become HARDCODED; or
- AUTO changes fail closed until a hash-bound regression attestation and real commit
  cover every changed file.

Producer/provider implementations can remain AUTO because a separate immutable judge
checks their outputs.

### P0 — package production targets outside both tiers

Multiple production executables referenced by `package.json` are not integrity-pinned,
including documentary assembly/evidence, generated image/music/SFX tools, narration,
script/storyboard/music validators, and independent review tools.

Required repair:

- classify every production target and every trust-bearing helper;
- architecture regression must fail when a package target is unclassified;
- token-minting orchestrators and destructive authorization helpers must be HARDCODED.

### P0 — final acceptance cannot prove a human interaction

`final_acceptance.mjs` does not call `verifyGateIntegrity()`. Its second phase uses a
token stored in a readable pending JSON file, a static phrase, and a two-second delay.
That proves sequence, not a second user decision.

Required repair:

- invoke gate integrity at startup;
- require an interactive user terminal for both acceptance phases;
- bind the pending record to the final hash, run-summary hash, cleanup-plan hash, user
  terminal session, and current gate manifest;
- store reset authorization as a hash, not a reusable plaintext token.

### P0 — incompatible episode and assembly contracts

The current child project mixes:

- `EP###` production mode and mature `run_episode.mjs`;
- `DOC###` Grocery intake, documentary runner, and final acceptance;
- an EP-only destructive reset;
- a documentary run summary that omits the `VISUALQA` and `YTMETA` stages expected by
  final acceptance.

Recommended resolution: standardize Grocery Verdict on `EP###`, point `run:episode`
to the mature EP orchestrator, and retire the DOC-only assembly route from the active
package contract. This also matches the 1920x1080 Grocery format rather than the
inherited 4K documentary scaffold.

### P1 — plaintext classic handoff grant

The classic assembly grant writes its bearer token in plaintext. The documentary path
already stores a hash, showing the safer pattern.

Required repair:

- store only `tokenHash`;
- compare using constant-time equality;
- bind episode, parent run, exact orchestrator command, expiry, and one-time use.

### P1 — user-only designed-assets allowlist is AUTO

`build/approved_designed_assets.json` is in the AUTO tier although doctrine declares it
USER-ONLY/HARDCODED. Reclassifying it changes the HARDCODED integrity list and needs
human reapproval.

## Tests performed

- `npm.cmd run test:architecture` — PASS, but insufficient for these attacks.
- `npm.cmd run test:providers` — PASS.
- `npm.cmd run lint:architecture` — PASS.
- Grocery sourcing regression — PASS.
- Arbitrary stage child probe — **unexpected PASS**, proving the wrapper defect.
- Direct `pinGateManifest()` import probe — **unexpected PASS**, proving repin bypass.
- Static package-target classification audit — multiple untracked production targets.

The probes used temporary directories and were removed after inspection.

## Required user-owned hardening boundary

The necessary repairs modify HARDCODED trust files: `package.json`,
`gate_integrity.mjs`, `stage_runner.mjs`, `stage_context.mjs`,
`handoff_guard.mjs`, `production_mode.mjs`, and `final_acceptance.mjs`.

An agent must not reapprove those changes. After a reviewed patch and dedicated commit,
the user must run the documented reapproval command from an interactive terminal.

## Resolution after user approval

Status: implemented and regression-tested on 2026-07-18; user-only manifest
reapproval remains intentionally pending.

- Gate manifest is persistent across episodes; normal mode declaration verifies it
  and cannot repin it.
- Pinning requires an exact machine-issued production-mode stage, interactive TTY,
  `PRODUCTION_AGENT=user`, and clean committed HARDCODED files.
- Stage runner accepts only the exact HARDCODED package route and uses a hash-bound
  secret capability plus parent PID binding.
- Judges, policies, orchestrators, package triggers, schemas, doctrine, final
  acceptance, and reset authorization are HARDCODED.
- AUTO contains producers/retrievers only and self-repins only after a real commit.
- Every package production target is classified; adversarial arbitrary-child and
  direct-pin probes fail.
- Handoff/reset/acceptance grants store hashes only and bind their parent stage,
  exact final/evidence hashes, expiry, and one-time use.
- Grocery Verdict is EP-only. The inactive DOC assembly stack was removed.
- Project-pinned media binaries are injected into every atomic stage.
- Final audit: 97 HARDCODED, 42 AUTO, zero security findings.
