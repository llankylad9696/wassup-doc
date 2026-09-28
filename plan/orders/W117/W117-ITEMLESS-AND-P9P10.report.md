| Stage | Symptom | Root cause | Fix |
|---|---|---|---|
| S21/S22 | Video 1’s narrative beats failed item checks. | Readers required ranked items for every format. | Added profile-aware item handling; ranked-list validation stays strict. |
| S24 | A chapter gap could pass. | Audit checked overlaps only. | S24 now rejects gaps. |
| S27 | Reviews could omit frames or bind stale renders. | Frame, render-hash, and reviewer identity weren’t reconciled. | Added current-frame coverage and review-binding checks. |
| S28 | S26’s final route was rejected; final bytes could differ from assembly. | Route names disagreed and MP4 hashes weren’t compared. | S28 accepts S26’s route and binds final media to S25 output. |

All 8 focused suites passed; item structure passed 14/14, render input 32/32. The offline S23–S30 fixture passed with a network-isolated `--gpu` render, mock S27 review, decode, metadata, and non-destructive close. No provider calls, commits, packet edits, or gate re-pins.

Details: [W117 report](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W117/plan/orders/W117/W117-ITEMLESS-AND-P9P10.report.md>) · [fixture summary](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W117/.tmp/w117-p9p10-exFb42/build/w117_dryrun_summary.json>).