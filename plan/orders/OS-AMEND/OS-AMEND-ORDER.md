Kind: design
Worker: gpt-6-astra
Title: Amend the one-shot Luna schematics after the first dispatch blocked (all six lanes)

You are the lead architect (you wrote plan/ONE_SHOT_BUILD/REPORT.md, PACKAGES.md and
plan/orders/W270/SCHEMATICS/OS-P1..P8.astra.md). Main checkout C:/Users/munya/Desktop/TQP hyper/Wassup Doc, branch
codex/astra. The first Luna dispatch of OS-P1..P6 blocked. Luna correctly refused to make design choices. Read every
Luna report: plan/orders/OS-P<N>/OS-P<N>.report.md and build.out (N=1..6), and the P3 draft patch
plan/orders/OS-P3/OS-P3.draft.patch (Luna implemented P3 and said ready; it never reached acceptance).

Blockers to resolve exactly, with code evidence:
1. P1: classifyPFailure must preserve oversized-completion, invalid-structured-completion, PAUSE_CHECKPOINT and typed
   actions, but CommonErrorV1 / PipelineStageResultV1 schemas reject those values. Add the exact schema files and
   exact enum/field additions to P1 (or give the exact mapping to existing values).
2. P2: "P00 binds approved audioPolicyRef passed from P4" is not implementable: P00 runs before P04 and no source
   exists. Define the exact source (e.g. optional ChannelProfileV2.audioPolicyRef/audioPolicyHash, schema owned by
   P4) and exactly what P00 does when absent (omit; P09 blocks with a typed code). Name every field.
3. P4: needs P09 producer and gate to use identical cue inputs, but p_stage_gates.mjs is P1-owned. Freeze the exact
   shared contract (persisted artifact field names, the exported helper and its owning file) that P1's validateP09
   consumes and P4 produces, so both lanes implement it independently and meet. Also test_p07_p10_contract.mjs is
   listed in Acceptance but absent: Files must list it as created, with its exact test names.
4. P5: Luna claims build/tools/lib/p12_delivery_supplier.mjs is not in Files (it is). Make the instruction impossible
   to misread: state "create new file" for every new path, and the exact export list for the supplier.
5. P6: the pinned Codex CLI (build/runtime/tools/codex-cli) is absent in worktrees; and no interface supplies account
   auth/zero-charge evidence. Decide exactly: how the launcher is resolved in tests vs production (existing
   resolveCodexLauncher behaviour), what is verified offline (argv assembly with --output-schema, bounded-response
   validation) vs by the director live canary, and the exact evidence fields; no invented account proof.
6. Environment: plan/tools/prepare_lane_dependencies.mjs only accepts worktree names matching /^W[0-9]+.../, so OS-P*
   names fail director acceptance. Rename the packages to W418 (P1), W419 (P2), W420 (P3), W421 (P4), W422 (P5),
   W423 (P6), W424 (P7), W425 (P8): write plan/orders/W270/SCHEMATICS/W418.astra.md .. W425.astra.md (lane_build
   format) and update PACKAGES.md. For W420 (P3) review the draft patch: keep what is correct, list fixes as a
   "Draft disposition" section (keep/fix/redo per file) — the director will apply the patch into the W420 worktree.
Check every other schematic (P7, P8 too) for the same classes of ambiguity: every new file marked "create", every
cross-package interface frozen with exact names on both sides, every Acceptance file existing or created.
Keep write sets disjoint; update the overlap audit. Write ONLY those schematics and PACKAGES.md (plus a short
plan/orders/OS-AMEND/OS-AMEND.report.md). No source edits, no commits, no network, no git checkout, no secrets.
End PACKAGES.md with `OS-AMEND-COMPLETE: yes`.
