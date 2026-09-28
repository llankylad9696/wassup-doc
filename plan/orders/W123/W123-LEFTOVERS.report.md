**Part A:** Archived 128 move roots/items, including 51,842 files from the task caches. The W114 report lists 331 retained entries (246 runtime, 30 named, 55 prototype), plus protected/current candidates. Found 0 junctions.

**Part B:** Removed 25 root stubs; updated references across docs, tests, tools, gate list, and readiness registry. The root now has 12 canonical Markdown docs.

Architecture, hardening, current-docs, and 60 affected tests passed. `node --check` passed on 23 changed files. The execution-blueprint test failed on the existing EP777 allow-list assertion in `test_s09_media_plan.mjs`.

`git rm` was blocked by the worktree Git-metadata ACL, so deletions are unstaged. No commit was made. I left the already-dirty control-packet diff untouched.

[Full work-order report](</C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W123/plan/orders/W123/W123-LEFTOVERS.report.md>)