# W499 Read-only audit: S-era capabilities that were built and validated but are not in the P00-P13 pipeline

Kind: facts

START FROM: HEAD. Rules: READ-ONLY. Change no engine files. Write only plan/orders/W499/REPORT.md. No network.
Context: user 2026-10-12 (plan/ONE_SHOT_BUILD/DECISIONS.md last rows): every S-era capability that was built, validated,
necessary and worked must be carried into the P pipeline (or analysed, improved and installed). A quick scan found these
modules referenced by no P stage: audit_content_dupe, look_grade, audit_sequence, media_geometry, media_enhance,
analyze_reference_videos, author_media_shortlist, audit_final_watchthrough, llm_review_final_watchthrough (P12 uses
lib/final_watchthrough.mjs instead). There are likely more.
Do: enumerate EVERY build/tools/*.mjs and build/tools/lib/*.mjs module (excluding tests) that is NOT reachable by static
import from build/tools/p0*.mjs, p1*.mjs, lib/p_*.mjs, lib/p_stage_gates/*.mjs (compute the import closure; also count
string references used for spawned npm scripts). For each unreachable module give: what it does (1 line), evidence it was
validated/used in production (its test file, git log first/last commit, references in plan/HANDOFF_CODEX_20261004.md or
docs), whether a P stage already has an equivalent (file:line), and where it would plug into P00-P13 (stage + function).
Classify: CARRY (validated, needed, no P equivalent), IMPROVE (P has a weaker equivalent), OBSOLETE (superseded - cite the
replacement), UNKNOWN. Facts only with file:line citations; the director decides. Rank CARRY items by visual/audio output
quality impact for a documentary channel.
