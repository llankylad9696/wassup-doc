Kind: design
Worker: gpt-6-astra
Title: One-shot consolidation: REPORT.md (17 sections) and frozen Luna packages

You are the lead architect. Main checkout C:/Users/munya/Desktop/TQP hyper/Wassup Doc (branch codex/astra) now holds
ALL engine code (candidate fast-forwarded in at 3d8b328); every Files: path is main-relative.
Read: plan/ONE_SHOT_BUILD/MANDATE.md, INSPECTION_PLAN.md, BASELINE.md, and inspect/I1.md..I6.md (I1 P00-P03,
I2 P04-P06, I3 P07-P10, I4 P11-P13, I5 cross-cutting, I6 S-lesson register). Also plan/orders/W415/W415-ORDER.md
(lineage migration root: no-write plan mode, target-specific user authorization, zero qualified providers at
genesis), plan/orders/W416/W416-ORDER.md (Codex "bounded-response" Luna admission; director already chose this
fail-closed option because the Codex CLI has no native output cap; see plan/orders/W270/SCHEMATICS/W370.astra.md)
and plan/orders/W403/W403.astra.md (P12 field mappings).

Write ONLY, inside your worktree (the director copies them out):
1. plan/ONE_SHOT_BUILD/REPORT.md — the 17 sections listed in MANDATE.md. Write it INCREMENTALLY, one section at a
   time, appending as each is finished. Deduplicate/reconcile the six reports; where they conflict, read the code
   and decide, recording the decision. Classify every gap per MANDATE.md. Decide retain/correct/simplify/replace
   per subsystem. Exact stage contracts. Live validation plan: each zero-cost director-run operation, expected
   result, evidence kept. Section 17 = ONE batched user ask, at least: lineage migration-root approval (after the
   offline proof prints the manifest), P09 audio policy/profile change, music/SFX source (user chose Suno/AI33
   ambience beds 2026-09-23, zero paid spend; state what is free), thumbnails (user rule: NanoBanana prompts as a
   .md the user generates), and anything else genuinely needed.
2. plan/orders/W270/SCHEMATICS/OS-P<N>.astra.md — frozen Luna packages: at most SIX parallel (P1-P6) with DISJOINT
   write sets, plus sequenced follow-ons (P7+) where files must be shared. lane_build format: a line "Files:" then
   one main-relative path per line ending at a blank line; then objective, forbidden files, contracts to preserve,
   exact behaviour, input/output contracts, edge cases, evidence behaviour, named tests with exact names and
   assertions, stop conditions; then a line "Acceptance:" followed only by `node --test <file>` lines. Name every
   exported function, schema field and test; Luna makes no design choice. build/tools/lib/p_stage_gates.mjs and
   build/tools/lib/p_stage_runtime.mjs each belong to exactly one package. Include the W416 admission and W415
   migration-root packages, and resolve the 4 BASELINE.md failures (fix, or delete superseded S tooling with its
   test). Every fix carries a regression test so the class cannot recur. Prefer porting proven S helpers (I6).
   Never weaken a gate or fabricate evidence.
3. plan/ONE_SHOT_BUILD/PACKAGES.md — package table, write sets, dependencies/sequence, file-overlap check proving
   disjointness, and the integration order after lanes merge.
No source edits, no commits, no network/providers, no git checkout; never read .env or print secrets.
Standard: after these packages plus the live evidence steps, a real EP001 run P00-P13 hits no failure we could
have found now. End PACKAGES.md with `OS-DESIGN-COMPLETE: yes`.
