Kind: design
Worker: gpt-6-astra
Title: Freeze the bounded OFFLINE Titanic Works lineage migration-proof order (generation-zero migration root, synthetic independent Git copy only)

Write only plan/orders/W270/SCHEMATICS/W415.astra.md (lane_build format: a "Files:" block listing EVERY file, one path
per line, ending at a blank line; an "Acceptance:" block of `node --test` lines only) and your report. The report holds
any director/operator commands, in order. Design only. Do not implement. Do not run providers, network, releases,
channel sync, adoption, or any write to ../channels/titanic-works or its Git refs.

Verified facts (director, 2026-10-07, read-only):
- Main checkout codex/astra HEAD c36f6c1 has NO build/tools/lib/provider_qualification_release.mjs. The W383 lineage
  implementation exists only in:
  (a) .worktrees/W383 detached at 7a50cfb (W383 acceptance passed: release-train 1/1, qualification-release 10/10,
      qualification-lineage 7/7, auto-repair-runner 1/1; one uncommitted assertion-message-only W414 edit), and
  (b) .worktrees/EP001-readiness branch codex/ep001-readiness-candidate at dd7b83b ("W392 integrate approved W383
      engine qualification changes"), plus 39 modified and 20 untracked uncommitted files (W393-W413 candidate work;
      W402 offline acceptance 39/39). 7a50cfb is NOT an ancestor of dd7b83b and neither is in main.
- Authoritative lineage contract: plan/orders/W383/W383.lineage-decision.md. It requires: missing ledger AND ref =>
  QUALIFICATION_LINEAGE_MIGRATION_REQUIRED; no production genesis, no --force/--assume-new/default-gen0 path; a migration
  root at one authenticated named release, labelled migration root (not historical acceptance), needs "a separate
  bounded decision" for its authority/proof verifier before production bootstrap.
- Titanic Works has only a legacy mutable adoption cache and old single-digest tags. These are preserved inputs, NOT
  proof of accepted history. Do not import them as history.
- Handoff: plan/HANDOFF_CLAUDE.md (blockers 1-2, "Exact next safe action") and plan/HANDOFF_CODEX_20261004.md UPDATE 147.

Decide exactly, with file/line evidence from the source you name as base:
1. Base. Which tree the implementation lane must start from (W383 7a50cfb, the candidate, or a named reconciliation),
   and how the lane worktree obtains it without touching main or the dirty candidate. lane.sh creates worktrees from
   main HEAD by default; LANE_WORKTREE can override. Say exactly what the director runs. Never discard candidate changes.
2. The migration-root verifier and writer: exact API names, inputs (named authenticated release tag, engineTreeHash,
   projection digest, target {slug,episodeId}, registryIdentityDigest), the closed MigrationRoot manifest schema
   (kind distinct from AcceptedProviderQualificationIdentityV1), the exact user-authorization record it requires
   (verbatim quote + content hash, target-specific, digest-bound), and how it refuses without that record.
   Zero qualified routes/providers in the migration root. Legacy cache/tags preserved byte-for-byte and referenced only
   as hashed "observed legacy evidence", never as accepted history.
3. A dry-run/plan mode that writes NOTHING and prints the exact proposed manifest, manifest digest, projection digest,
   target identities, Git ref name, anchor blob bytes digest, ledger path, and the complete write set. This is what
   the director will show the user for approval.
4. The offline proof: tests that build an INDEPENDENT synthetic Git copy (git init + fetch of heads/tags as in the
   lineage-decision fixture topology; no shared common dir, no alternates, repository-contained short TEMP) shaped like
   Titanic Works (legacy cache + old single-digest tags present), and prove: plan-mode no-write; refusal without
   authorization; refusal with authorization for a different digest/target; creation; exact replay (no new row);
   refusal of a second, different root; interruption recovery at each write step (before ledger fsync, after ledger
   before ref CAS, after ref CAS before cache) under the existing W383 recovery rules; subsequent generation-one
   adoption through the real successor API; legacy artifacts unchanged; providers remain unqualified; the real
   ../channels/titanic-works path is never opened for write (assert by realpath guard).
5. Exact Files: and Acceptance: lines, including the existing W383 acceptance commands that must still pass, and the
   Windows short-TEMP procedure (process-only TEMP/TMP/TMPDIR under repository .tmp/t) as a director note.
6. Stop conditions: the lane stops after offline acceptance. Real Titanic migration needs a later, separate,
   target-specific user approval naming the manifest digest. Do not include any real-target command except the
   plan-mode (read-only) command in the report.

Luna must get EXACT instructions: every file, every exported name, every test name. Luna makes no design choice.
Zero paid spend. Effort high. End with `W415-SCHEMATIC-COMPLETE: yes`.
