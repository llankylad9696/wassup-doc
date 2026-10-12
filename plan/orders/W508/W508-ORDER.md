# W508 Read-only audit (part 2): classify every unreachable S-era module

Kind: facts

START FROM: HEAD. Rules: READ-ONLY; write only plan/orders/W508/REPORT.md; no network.
Context: plan/orders/W499/REPORT.md lists 340 modules unreachable from P00-P13 and left most UNKNOWN. User rule: every
S-era capability that was built, validated, necessary and worked must be carried into P (or improved and installed).
Do: for EVERY module in W499's "Exhaustive remaining unreachable inventory", determine from its test file(s), `git log
--format=%h%x09%ad%x09%s --date=short -- <file>` (first/last commits), references in plan/HANDOFF_CODEX_20261004.md,
PRODUCTION_MASTER.md, docs/, and the P code: (a) what quality/capability it provides for the produced video/audio/
packaging, (b) was it validated in production (evidence), (c) the P equivalent (file:line) if any, (d) classification
CARRY / IMPROVE / OBSOLETE (cite the replacement) / TOOLING (director, release or maintenance tooling - not a stage
capability) / UNKNOWN (state exactly what evidence is missing). Group by area: sourcing/media, storyboard/editorial,
motion graphics/treatments, audio/music/SFX, captions/text, QA/audits, packaging/thumbnails/metadata, other. Rank CARRY
and IMPROVE items by output-quality impact. Facts with citations only; the director decides.
