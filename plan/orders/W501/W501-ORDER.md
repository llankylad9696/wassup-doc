# W501 Read-only audit: reuse/caching and wall clock in every P stage (P00-P13)

Kind: facts

START FROM: HEAD. Rules: READ-ONLY. Change no engine files. Write only plan/orders/W501/REPORT.md. No network.
Context: user 2026-10-12: every stage must have full reuse; later stages must reuse earlier stages' work (e.g. media
fetched once is cached and never fetched again); lowest wall clock. Known today: P04 page cache + per-run checkpoints,
P05 pair checkpoints (stage_retry_store), cross-run CAS reuse (W489), P03 visual plan cache (new, lib/p03_visual_plan.mjs),
qualification memos (lib/provider_qualification_release.mjs). Stage timing: channel build/runtime/stage_timing/EP001.jsonl.
Do: for each stage P00..P13 list every expensive operation (network fetch, media download, ffmpeg/ffprobe, model call,
render, hashing of large files, git spawn) with file:line and state: (a) is it cached/reused across reruns of the same run,
(b) across a new run after a ship (run id changes), (c) across stages (e.g. does P08/P10/P11 re-download or re-probe media
P05 already materialized? does P11 re-render unchanged chapters?), (d) is it parallel or serial, and its cache key - does
the key include only true inputs (no run ids/timestamps that defeat reuse)? Rank gaps by estimated wall-clock cost for a
463-requirement episode. Facts only with file:line; the director decides fixes.
