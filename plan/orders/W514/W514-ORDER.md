# W514 Read-only audit (part 3): decide the 237 UNKNOWN S-era modules from production evidence

Kind: facts

START FROM: d0008f0. Rules: READ-ONLY; write only plan/orders/W514/REPORT.md; no network.
Context: plan/orders/W508/REPORT.md classified 340 unreachable S-era modules; 237 are UNKNOWN because no production
evidence was cited. User rule (DECISIONS.md "Hold EP001 ..."): every S-era capability that was built, validated, necessary
and worked must be carried into P (or improved and installed).
Do: for every UNKNOWN row in W508's report, in priority order sourcing/media -> storyboard/editorial -> motion
graphics/treatments -> audio -> captions/text -> QA/audits -> packaging -> other, look for PRODUCTION evidence that it ran
and mattered: S-era episode outputs and receipts (build/runtime/**, videos/*/ manifests, archive/ dirs, the channel
project ../channels/titanic-works build/runtime if present), stage journals/ledgers naming the module or its npm script,
package.json scripts, handoff UPDATE mentions (plan/HANDOFF_CODEX_20261004.md, plan/OVERNIGHT_*.md), and test coverage.
Then classify CARRY / IMPROVE / OBSOLETE (cite the P replacement file:line) / TOOLING, or keep UNKNOWN only with the exact
missing evidence. For each CARRY/IMPROVE give: capability, evidence (path or commit), P stage it belongs in, and the
smallest P seam (file:line) to call it from. Rank CARRY/IMPROVE by output-quality impact. Facts with citations only;
the director decides.
Acceptance: REPORT.md exists with a row for every W508 UNKNOWN module (count them and state the count).
