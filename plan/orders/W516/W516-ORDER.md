# W516 P11 cross-reference gate: every on-screen number traces to the narration or a sourced data value

Kind: complex

START FROM: fe8e46e. Read first: plan/orders/W506/W506.report.md (row "Cross-reference: Not ported"), `git show b58ce9e:build/tools/audit_crossref.mjs`
(the S-era gate: catches a typo'd or fabricated on-screen stat that nothing else checks), build/tools/lib/p_chapter_audit.mjs (premium gates run
here; findings -> pre-render QA_BLOCK), build/tools/lib/p_premium_gates.mjs, P02 alignment (narration words) and P04 data-values
(DataValueSetV1, bound into the graph by lib/p_data_values.mjs). plan/ONE_SHOT_BUILD/DECISIONS.md. HARD RULE: narration never contains digits -
numbers are spoken words ("nineteen thirty one", "seven hundred and twenty six feet", "forty percent").

Do:
1. New lib/p_crossref_gate.mjs: numericTokens(visibleText) (normalise "1,600" / "$1,600" / "1600" / "40%" / "1.6M" / "726 ft" to canonical
   numbers; years as 4-digit ints) and spokenNumbers(words) (English number words to values incl. "and", hyphens, "point", "percent",
   "million"/"billion", year forms "nineteen thirty one" and "nineteen thirty-one"). Pure functions, table-driven tests.
2. Gate: for each chapter, every number visible in the emitted chapter HTML must equal (exactly, or the same value at the displayed precision)
   a number spoken in that chapter's narration span (P02 alignment words for the chapter), or a bound data value of that chapter's graph nodes
   (DataValueSetV1 value with its source). Exempt only the lower-left CREDIT label text and numbers inside a source citation string. A number
   that traces to nothing is a finding ("cross-reference: on-screen 1932 is not spoken in chapter X and is not a bound data value").
3. Wire it into the p_chapter_audit premium findings (same QA_BLOCK path); P11 passes the chapter's narration words and bound data values
   (read the P10 chapter input / graph; no new provider calls). Fail closed when narration words are unavailable.

Ownership: new lib/p_crossref_gate.mjs, lib/p_chapter_audit.mjs, lib/p_premium_gates.mjs, p11_render_chapters.mjs (input plumbing only),
lib/gate_integrity.mjs (AUTO registration), tests.
Tests: number-parsing tables; a chapter whose card shows "1931" with narration "nineteen thirty one" passes; "1932" fails; a bound data value
passes; CREDIT label numbers ignored; missing narration -> finding.
Acceptance (run all, report each): node --check on changed files; your tests; node build/tools/test_w506_premium_gates.mjs; the P11
chapter-audit tests (ls build/tools/test_*chapter_audit*); test_p07_p11_pipeline.mjs; test_architecture_regressions.mjs;
node plan/tools/test_offline_p00_p13_rehearsal.mjs.
Report header lists exact files changed. Commit naming W516 (if the sandbox blocks git, leave the diff and say so).
