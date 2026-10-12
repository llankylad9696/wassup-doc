# W494 Read-only audit: P04-P13 upstream field contracts vs real producer output

Kind: facts

START FROM: HEAD (47fa7cd or later). Prior: 0f16811 fixed the first live P04 failure: lib/provider_frontier.mjs
normalizeRequirementId read requirementId/id only, but real P03 VisualRequirementSetV1 rows carry only opportunityId. Stage
tests passed because their fixtures used requirementId (fixture shape != production shape). Audit plan/orders/W490/AUDIT_P04_P13.md
for context only; do not redo it.
Rules: READ-ONLY. Change no engine files. Write only plan/orders/W494/REPORT.md. No network.

Real P03 outputs from the live run are in plan/orders/W494/samples/ (requirements.json, opportunities.json,
requirement_derivation_receipt.json).
Do: for every stage P04..P13 (build/tools/p04_*.mjs .. p13_*.mjs, lib/p_*adapters*.mjs, lib/provider_frontier.mjs,
lib/p_stage_gates/P04..P13.mjs and the libs they call), list every field each stage READS from an upstream stage artifact
(P03 requirements/opportunities and each later stage's outputs) and check it against what the upstream PRODUCER actually
writes (producer code + JSON schemas under build/schemas or wherever PArtifact schemas live; for P03 also the real samples).
Facts only, every claim with file:line citations; the director decides fixes. Report ONLY concrete mismatches that would throw, fail a gate, or silently drop data in production: file:line of the reader,
the field it expects, what the producer writes (file:line), and the minimal fix. Also list stage tests whose fixtures use a
shape the real producer never writes. Rank by which stage hits first (P04 first). No style notes.
