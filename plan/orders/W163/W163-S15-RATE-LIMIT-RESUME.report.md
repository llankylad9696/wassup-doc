Implemented in `.worktrees/W163`.

Root cause: the supervisor processed materialization before rate-limit deferral, creating an unsealed frontier. Provider reset timestamps were also lost.

Fixed sealed transport retries, deadline propagation, automatic resume, verdict preservation, and incomplete-graph deferral. Bulk reviews use Gemma; Flash-Lite handles schema repair; strong models serve finalists.

Expected review time: **30–90 minutes after adoption**, assuming healthy providers. Missing media and semantic gaps may extend S15 completion.

After adoption, parked Video 1 reopens automatically and resumes its pending frontier, reusing completed verdicts.

All required checks passed, including **15 affected tests**. No commits, provider calls, gate re-pins, or live writes.

[Report](</C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W163/plan/orders/W163/W163-S15-RATE-LIMIT-RESUME.report.md>)