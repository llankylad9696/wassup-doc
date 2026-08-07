# Delegated task acceptance

Standing doctrine, 2026-08-07. Applies to every task an integrator hands to a cheaper agent
(Sonnet/Haiku subagent, OpenCode Build, Codex) during remediation. Companion to `AGENTS.md`.

This is not an orchestration framework and must not become one. It is a checklist the integrator
applies before merging someone else's work.

## The rule

**Worker output is UNTRUSTED UNTIL ACCEPTED.**

A worker reporting "done", "verified", "all tests pass" or "implemented" is not evidence. It is a
claim. Acceptance is a separate act performed by the integrator against machine-checkable
conditions.

This is not hypothetical caution. The first delegated task on this programme (2026-08-07, the
fixture media corpus) reported *"All verified"* for a manifest schema amendment it had not applied
— the file on disk still carried the original schema — and separately produced a 96 MB artifact for
a fixture corpus intended to be small enough to commit. Neither appeared in its report. Both were
machine-checkable in one command each.

Workers must therefore report as:

    IMPLEMENTED, NOT ACCEPTED

and never as "verified". Only the integrator marks something accepted.

## What a worker must return

A compact evidence packet, not prose:

- exact files created or changed
- `git diff --stat`
- the diff itself, or a changed-key summary for large generated files
- exact commands run, each with its exit code
- artifact paths, byte sizes, and SHA-256 for any important generated artifact
- deterministic assertions proving the requested fields or behaviour actually exist
- tests added; tests passed and failed, as raw output
- explicitly: anything the worker could not verify

## Never accept prose where a machine check exists

| Claim | Proof |
|---|---|
| "schema amended" | parse the JSON, assert every required key is present |
| "under the size ceiling" | compute the actual total bytes |
| "hashes are correct" | recompute from the bytes on disk |
| "literal removed" | repo search returns zero forbidden occurrences |
| "tests pass" | integrator sees the command and a zero exit status |
| "new file added" | integrator reads it |
| "gate file changed" | integrator reads the diff and confirms the reapproval path |

Where the requested property is machine-checkable, put the check into the task's own verification
command, so the same class of false success cannot recur silently.

## Verify the contract, do not redo the work

The integrator checks the contract, the boundary conditions and the critical diff. It does **not**
re-derive the implementation or repeat the worker's reasoning — that spends the expensive model on
work that was just delegated and destroys the entire economics.

Target split:

    expensive model   ~15% decomposition + ~10% acceptance
    cheap model       ~65% implementation
    deterministic     ~10% verification

Not: cheap model implements, expensive model reads everything again and rebuilds it mentally.

## Task sizing

Delegate **one independently verifiable outcome**.

- Good: "amend this manifest generator to emit these six fields and add these four assertions"
- Bad: "finish Phase 4 portability"

The parent owns decomposition and acceptance. The worker owns execution. Tests own correctness.
Git owns history.

## Constraints every packet must carry in this repo

- forbidden files — above all, **nothing under `build/tools/`** may be created or modified by a
  worker; it is gate-tracked and editing it forces a user reapproval cycle
- no new npm dependencies; ESM `.mjs` only
- no `shell: true`
- `node --check` after every edit
- never print, log or commit credential values
- **no git add / commit / push** — the integrator commits after acceptance

## Failure ratchet

When a delegated worker fails in an interesting way, ask whether the failure class should become a
verification step in future task packets. Do not write a test for every process mistake; do close
the machine-checkable ones.
