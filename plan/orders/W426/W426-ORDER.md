Kind: design
Worker: gpt-6-astra
Title: W426 - runtime wiring follow-ups and the offline P00-P13 harness (one-shot build)

Main checkout C:/Users/munya/Desktop/TQP hyper/Wassup Doc (codex/astra) holds merged W419, W420, W421, W423; W418 and
W422 are being merged now. Read plan/ONE_SHOT_BUILD/MANDATE.md, REPORT.md, PACKAGES.md, the W418-W423 schematics
and every Luna report/director note in plan/orders/W418..W423 (*.report.md, *.director-note.md).
Write ONLY plan/orders/W270/SCHEMATICS/W426.astra.md (lane_build format: "Files:" one main-relative path per line,
"create new file" marked, ending at a blank line; exact behaviour, exported names, schema fields, named tests;
"Acceptance:" only `node --test` lines) and plan/orders/W426/W426.report.md. Its Files must be disjoint from W424
(see plan/orders/W270/SCHEMATICS/W424.astra.md Files) and W425. If two packages are needed to stay disjoint or
small, write W426.astra.md and W427.astra.md.

Close exactly these gaps found during the build (each with a regression test):
1. P12 default runtime never supplies context.services.p12.metadataDraft or writeQualifiedDeliveryArtifacts, and the
   youtube-metadata-draft task is not in the P-route client's allowed task list. Wire the production services
   (createP12ProductionServices / route clients) so a default P12 run can build the package; Opus drafts metadata
   per the user's rule (packaging copies proven competitor patterns from measured research; no invention).
2. P00 readiness: adaptS07S08Readiness in build/tools/lib/p_retained_adapters.mjs always returns PASS and the
   readiness schema only permits PASS. Derive it from real checks with typed FAIL reasons.
3. P08 widened-pick independent review has no authorized route (build/config/llm_routing.json); the router does not
   advance on authentication failure. Give P08 the same reviewer option group used by P07/P09 (Opus, Astra, Sol per
   W363) without breaking test_production_model_routes.
4. No test runs P07 to completion (an out-of-scope variable bug passed every test). Add executing tests for the P07
   completion path and for each P07-P10 producer through its own gate.
5. Level C/D harness: create plan/tools/offline_p00_p13_rehearsal.mjs that runs every P00-P13 producer and its gate in
   order on a contained copy of the real-shaped EP001 retained inputs, with recorded route responses explicitly
   labelled synthetic, no network, no GPU (render steps use a declared stub that is reported as not-real), and
   reports the first failing stage with the gate error. Plus a test. This is what catches cross-stage contract bugs
   before any live run.
6. The pinned Codex CLI is absent in worktrees and the scratch rehearsal (CLI_INSTALLATION_MISSING): specify the
   exact existing setup command (plan/tools/setup_codex_cli.sh or equivalent) the director must run, as a report
   step, not code.
No source edits, no commits, no network, no git checkout, never read .env or print secrets.
End the report with `W426-SCHEMATIC-COMPLETE: yes`.
