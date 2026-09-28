# Work order W95-S06-DETERMINISTIC-SECTIONS — S06 binding must not depend on the author flagging section starts

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna (lane). Work ONLY in `.worktrees/W95` (junctions: never delete through them). Do not edit the main checkout or ..\channels\*.

## Authorization
Continuity satisfied — proceed. Authorized (work_orders id "W95-S06-DETERMINISTIC-SECTIONS" in the main checkout's .codex/control-packet.json, copied here; active EP001 engine delegation with protected-engineering-repair; architecture amendment .codex/overhaul-prep/OPUS_AUTHORITY_AMENDMENT_20260925_ARCHITECTURE_99ba175.json). Protected edits authorized; never re-pin. No git commits; do not edit the control packet. Offline only.

## Failure (Video 1, live, 2026-09-26 23:21)
`npm run script:bind -- EP001` → `bindDirectorStructure` (build/tools/validate_script_package.mjs ~line 129): "director structure section binding contradicts authored beats: 8 headings but 0 section starts". The Codex S06 author sometimes sets `sectionStart`/`sectionTitle` on beats and sometimes does not (the 22:55 run passed; the 23:1x run did not). The author instruction in production/EXECUTION_MAP.json (S06 author-script-evidence) never asks for it.

## Task
1. Make section starts deterministic: in the S06 bind path, derive each script heading's first beat from the script (headings in scripts/EPxxx/script.md, spoken paragraphs mapped 1:1 to beats per the author contract) and set `sectionStart`/`sectionTitle` on beats.json when the author omitted them; when the author DID set them, they must agree with the derived mapping (fail closed on contradiction, as today). Reuse existing parsing helpers in validate_script_package.mjs / lib; no second copy.
2. Also add one sentence to the S06 author instruction in production/EXECUTION_MAP.json asking for sectionStart/sectionTitle on the first beat of each heading (belt and braces).
3. Regression in build/tools/test_s06_authoring.mjs: beats without section flags bind successfully with derived sections; contradictory flags still fail. `node --check`; run test_s06_authoring, test_execution_blueprint, test_architecture_regressions.
Do not weaken the director-structure binding rules.

## Final message (<150 words)
Change, files, test results.
