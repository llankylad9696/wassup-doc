# W506 Carry the S-era premium gate suite (audit_all) into the P11 chapter audit

Kind: complex

START FROM: HEAD (a7d8d3f or later). Read first: plan/orders/W499/REPORT.md; DECISIONS row "Hold EP001 ..." (user: every
S-era capability that was built, validated, necessary and worked must be carried into the P system, or analysed, improved
and installed). build/tools/audit_all.mjs (PRODUCTION_MASTER.md section 8: "ONE-COMMAND premium gate. Run before every
render") runs audit_content_dupe, audit_crossref, audit_css_risk, audit_layout, audit_prose, audit_readability,
audit_render_signature, audit_text. None is reachable from P00-P13; P11 only runs lib/p_chapter_audit.mjs
(auditPChapterComposition / auditPChapterOutput, 74 lines of structural checks).
Parallel lanes: W504 edits build/tools/p11_render_chapters.mjs - do NOT edit it; P11 already calls
auditPChapterComposition, so integrate through lib/p_chapter_audit.mjs.
Do:
1. For each of the eight gates: read it and its tests, state what defect it catches (cite the post-mortem/rationale lines),
   and whether the P chapter composition (videos/<ep>/chapters/<id>/index.html + timeline.json emitted by P11/P10) can
   exhibit that defect. Port every applicable gate as a pure function over the P composition inputs into a new
   build/tools/lib/p_premium_gates.mjs (reuse the S code; adapt selectors/inputs to the P HTML/timeline; keep thresholds
   and data from build/config - never relax a threshold), and call them from auditPChapterComposition so failures become
   findings with the existing QA_BLOCK semantics. Gates that need a rendered frame run in auditPChapterOutput.
2. Gates that cannot apply to P output: list them with the reason (no guessing).
3. Wall clock: the gates are pure in-process checks over one chapter's HTML/timeline; no browser launches, no re-renders.
4. Tests: build/tools/test_w506_premium_gates.mjs (node:test) with a P chapter fixture per ported gate (one passing, one
   failing case each); register it and the new lib in build/tools/lib/gate_integrity.mjs (match how sibling files are
   tiered; judges/audits must be HARDCODED per build/tools/CLAUDE.md - if registering HARDCODED would demand user
   reapproval mid-build, register AUTO and say so in the report).
Files you may change: build/tools/lib/p_premium_gates.mjs (new), build/tools/lib/p_chapter_audit.mjs,
build/tools/test_w506_premium_gates.mjs (new), build/tools/lib/gate_integrity.mjs (registration).
Acceptance (run all, report each): node --check; node build/tools/test_w506_premium_gates.mjs; the existing P11 chapter
audit tests (find them: grep -l p_chapter_audit build/tools/test_*.mjs); node build/tools/test_architecture_regressions.mjs.
Commit naming W506 (if the sandbox blocks git, leave the diff and say so). Report which gates were ported, which not, why.
