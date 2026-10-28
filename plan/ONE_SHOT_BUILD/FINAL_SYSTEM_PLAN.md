# FINAL SYSTEM PLAN (2026-10-20) - the step-by-step route to the finished system and the EP001 one-shot

Authority: DECISIONS rows "Final stretch: one-shot professional system; stage overhaul permitted (2026-10-20)" and "Final system plan,
storage, topic, script method and git (2026-10-20)". This file is the single ordered plan. PROFESSIONAL_PLAN.md is the charter it
implements; DECISIONS.md wins on any conflict.

## 0. How every session uses this file (survives compaction and account switches)

1. After any compaction or account switch read, in order: CLAUDE.md, CONTINUE_HERE.md, plan/ONE_SHOT_BUILD/MANDATE.md, DECISIONS.md,
   PROFESSIONAL_PLAN.md, THIS FILE (section 4 status table), then the last UPDATE in plan/HANDOFF_CODEX_20261004.md.
2. UNTIL EP001 (user 2026-10-28): plan/ONE_SHOT_BUILD/CRITICAL_PATH.json is the ordered checkpoint list; run
   `node plan/tools/critical_path.mjs` and work its CURRENT checkpoint only (or a declared side job). The session-start hook prints
   it on every start, resume and compaction; work_pulse alerts when work strays. Otherwise:
   Work the first step in section 4 whose status is not DONE and whose dependencies are DONE. Independent steps run in parallel
   (Luna lanes, disjoint files).
3. A step is DONE only when its "Done when" evidence exists and is committed. Then set its row to DONE with the commit sha, and
   append a handoff UPDATE naming the step id. That commit is the checkpoint: nothing verified is ever left uncommitted.
4. Before every decision, order and review apply the professional gate (section 2). Before every dispatch verify each cited path,
   symbol, caller and the live producer on HEAD (PROFESSIONAL_PLAN section 3).
5. Efficiency: reuse every passed result whose input identity is unchanged (reuse ledgers, caches, lane worktrees, facts files);
   never redo a step that is DONE unless its inputs changed; long jobs run in the background; one batched ship per wave.
6. Storage: every step that creates files states where they live and when they are removed (section 3.3); the storage guard runs at
   every lane dispatch and ship.
7. Research tools: vidIQ and NexLev MCPs (read-only, plan/tools/research_mcp.sh) for topic/competitor/keyword/packaging research.
8. Quota: this build may use 100% weekly and 100% 5-hour; leave a reset-wake task before the 5-hour limit runs out.

## 1. Goals (non-negotiable, user verbatim in DECISIONS)

G1 The system runs EP001 end to end smoothly and properly, hands-off, as a top documentary showrunner, YouTube channel operator and
   pipeline engineer would run it together (the charter in DECISIONS 2026-10-20).
G2 Raw material first: primary sources, rendered frames, raw platform analytics, competitor videos decomposed shot by shot, raw
   provider responses, official policy pages.
G3 Measured methods: shot + transcript decomposition, retention aligned to beats, blind pairwise review vs the niche's best, two-source
   fact checks, item-level rights ledgers, golden end-to-end tests, per-stage cost and time accounting.
G4 Hard constraints at choice time: YouTube policy (W688), rights, channel identity - a violation cannot be produced.
G5 External proof: retention/AVD and CTR vs benchmarks, YouTube monetisation and copyright outcomes, blind raters, primary sources,
   deterministic measurements.
G6 Scripts beat competitors: learn what drives the niche's best results, match it where it works, improve on it; never ship a first
   draft - at least three measured revisions; hook and pacing match or beat the benchmark; stay inside YouTube policy.
G7 Topic, episode and channel choices are evidence-led (demand, competition, archive availability, policy risk) and re-checked now.
G8 Storage-aware and lean: measured budgets, nothing large persists without need, worktrees and caches pruned automatically.
G9 Git clean and synced: stale work closed, history pushable, every account resumes from the remote.
G10 Everything built is connected and selectable; per-channel/per-episode choice so nothing feels templated.

## 2. The professional gate (asked at every step)

1. What would a top showrunner + channel operator + pipeline engineer do here that is not yet asked for? Add it.
2. What is the rawest material for this decision? Use it, not a summary.
3. Which measured method decides it? Name the metric and threshold.
4. What evidence outside the director and the user shows it is right? Record it with the step.
5. What does it cost in time, money and storage, and can a passed result be reused?

## 3. Target architecture (frozen after Phase 1 evidence; W690 design records the final contracts)

### 3.1 Stage order (working design - confirmed or amended by W690a-d, W691, W692)
- C0 Channel strategy (per channel, refreshed per slate): niche benchmark set (outliers, views/sub ratio, recency), packaging
  patterns, pacing/hook standards, identity, policy profile. Output: channel standards + benchmark dataset with provenance.
- E0 Topic selection (per episode): candidate topics scored on measured demand (outlier performance, search interest), competition
  saturation, archive availability (live yield probe), policy risk, channel fit. Packaging-first: title + thumbnail concept tested
  against measured patterns before research spend.
- E1 Research + primary sources: claims ledger, every factual claim backed by two independent sources (one primary where possible);
  quotes verified against the source text.
- E2 Archive pull + shot bank: harvest by topic/entity/place/period across all qualified providers; judge; rights ledger per item;
  metadata only until selected (storage).
- E3 Script drafting loop: draft 1 written against claims ledger + shot bank + benchmark; each revision scored by an independent
  reviewer against the benchmark (hook length and structure, open loops, pacing per minute, retention devices, claim coverage,
  visual coverage from the shot bank, policy) and rewritten; >=3 revisions, draft 1 never ships; blind pairwise table-read vs top
  competitor transcripts; stop when the score passes thresholds or improves less than a set margin.
- E4 Narration + word alignment (existing P02).
- E5 Requirements = shot-bank assignments + gaps; gap fill uses the W679 beat loop only for beats the bank does not cover.
- E6-E11 Existing materialise / allocation (W688 limits) / overlays / audio / compile / render / QA, unchanged unless Phase 1 shows
  a defect.
- E12 Package + deliver (W688 compliance, credits), then upload private/unlisted ONLY with user approval per upload.
- E13 Close + storage purge; post-publish analytics loop: retention curve aligned to beats, AVD, CTR, impressions, monetisation and
  Content ID status ingested on a schedule; feeds C0 standards and E3 scoring.
- Cross-cutting: per-stage time + cost + storage ledger; golden short episode (60-120 s) runs every stage live on every ship.

### 3.2 Script method (G6) - measured, not stylistic
Benchmark from decomposed competitor videos (W692): hook duration and beats, time to first payoff, open-loop count and spacing,
words per minute, shot length distribution, pattern interrupts per minute, chapter structure, retention proxies (views/sub,
like/view, comment depth; real retention once our own analytics arrive). Each draft gets a score card against it; revisions target
the largest gaps; the final script must meet or beat each benchmark band and pass policy (W688 sensitive terms, no misleading
claims), claims ledger coverage and shot-bank coverage.

### 3.3 Storage policy (G8)
Measured budget per area (repo .git, .worktrees, build/runtime, channel runtime, archives, caches); a storage guard at lane dispatch
and ship refuses to start when a budget is exceeded and names the reclaimable items; media is fetched per episode and purged at close
(existing rule); caches are content-addressed with a size cap and LRU eviction; lane worktrees retire on collect; large blobs never
enter git (pre-commit size guard).

## 4. Steps and status (update the Status column at every checkpoint)

| Id | Step | Depends | Done when (evidence) | Status |
|---|---|---|---|---|
| S0.1 | Record directives + this plan; wire into CLAUDE.md, CONTINUE_HERE, memory | - | committed | DONE (4a75603) |
| S0.2 | Finish W688b-e collects (YouTube compliance by construction) | - | COLLECTED.md for W688b-e | DONE (W688b-e merged) |
| S0.3 | Storage audit of C:\Users\munya\Desktop\TQP hyper with per-area sizes and reclaimable items | - | plan/orders/W693/storage_audit.md | PARTIAL: storage_guard.mjs measures per area (W690i); 179.8 -> 150.9 GB; written audit file still TODO |
| S0.4 | Safe cleanup: retire collected worktrees, prune archives/caches/runner logs inside the repo per MANDATE rules | S0.3 | before/after sizes in the audit | PARTIAL: 16.7 GB .tmp + 4 merged worktrees + EP001/_work 90.7 GB (user-approved) removed |
| S0.5 | Git cleanup: close stale orders/branches/worktrees, decide tracked runtime noise, .gitignore | S0.3 | git status clean of noise | PARTIAL: noisy W287/progress diffs reset by the history rewrite (patch saved); W449 runner outs remain untracked |
| S0.6 | Git sync: remove the oversized blob(s) from history and push (user approval required before rewrite/force-push) | S0.5 | remote == local | DONE: W326 blob removed from unpushed range (filter-repo), gc 7.6 GB -> 478 MB pack, pushed 4b65636 (fast-forward) |
| S1.1 | W690a stage/charter coverage matrix | - | plan/orders/W690a/facts.md | DONE |
| S1.2 | W690b EP001 measured history | - | plan/orders/W690b/facts.md | DONE |
| S1.3 | W690c archive-first live yield probe | - | plan/orders/W690c/facts.md | DONE |
| S1.4 | W690d script/research/competitor/analytics audit | - | plan/orders/W690d/facts.md | DONE |
| S1.5 | W691 topic re-selection evidence: Hoover Dam vs alternatives (demand, saturation, archive yield, policy risk); vidIQ + NexLev read-only pulls via plan/tools/research_mcp.sh | S1.3 | plan/orders/W691/facts.md + raw/ | DONE: Hoover Dam, angle-led (DECISIONS 'EP001 topic'; plan/orders/W691/decision/) |
| S1.6 | W692 competitor decomposition: top niche outliers (vidIQ/NexLev outliers) shot by shot + transcript + hook/pacing benchmark | S1.5 | benchmark dataset + facts | IN PROGRESS: tool + transcript bands done (W690g, W692 collected); live --cuts run for EP001 running after fixes (ffmpeg path, classifier retries, media-review scope 0c1e5122d) |
| S1.7 | Storage design facts: what grows, why, per stage | S0.3 | plan/orders/W693/facts.md | PARTIAL: storage_budget.json + guard (W690i) |
| S2.1 | Freeze W690 final architecture design (stage order, contracts, Consumers lines) from S1 evidence | S1.* | plan/orders/W690/W690.opus.md | DONE (frozen 2026-10-20; topic-dependent parts wait on S1.5) |
| S2.2 | Split into verified, disjoint Luna build orders | S2.1 | orders committed | DONE: all orders written (W690e-q, W692, W694a-c, W696a-f, W698a-g); W690j dropped (manual upload); W690m moved after EP001 |
| S3.x | Build lanes: channel strategy, topic selection, research/claims ledger, shot bank, script loop, analytics loop, cost/time/storage ledger, storage guard, golden episode, upload (approval-gated) | S2.2 | each COLLECTED | IN PROGRESS: collected W690e-l,n,o,p,q, W692, W694a, W694c, W696a-e (batches W697A, W697B); reviewed + committed in lanes W694b, W698a-d; running W698e; then batch W697C + ONE final ship |
| S4.1 | Golden short episode live end to end on the shipped system | S3.* | delivered package + ledgers | CHANGED (DECISIONS 2026-10-20): pre-EP001 end-to-end check = rehearse_ep001_downstream on EP001 authored inputs after the final ship; frozen golden fixture wired into ship is the first item after EP001 |
| S4.2 | Blind pairwise review of golden vs niche best; fixes | S4.1 | review record | TODO |
| S5.1 | EP001 (topic per S1.5) one-shot run on the final system | S4.* | delivered package, compliance receipt PASS | IN PROGRESS (2026-10-23: P00-P05 on engine 68f7653, P06 COVERAGE_BLOCK; ship ag = rights + DVIDS + YouTube guards + planner A-C; then part D per W711): earlier: A00-A03 done in channel; A04 rehearsal PASS in scratch (7 drafts, 3249 words); next = channel A04 replay, A05/A06, pilot P00-P13, one fix ship, full run (see last UPDATE) 2026-10-27: validation-episode prerequisites: release #1 waits on the gated HyperFrames 0.8.208 update, which reruns after W791 (catalog qualification conformant to the official docs) is collected; see HANDOFF UPDATE 681. |
| S5.2 | Upload EP001 private (user approval), analytics loop live | S5.1 | video id + first analytics pull | CHANGED: user uploads manually; system delivers the package + Studio settings sheet |
| S6.1 | Feedback: retention/AVD/CTR vs benchmark feed channel standards and script scoring | S5.2 | standards revision with evidence | CHANGED: user supplies analytics after each video; director imports (retention_learn.mjs), aligns to beats, revises standards |
| S6.2 | New-channel discovery: niches scored on demand, competition, RPM, archive footage, policy risk -> channel strategy, competitor set, benchmark (DECISIONS 'Research automation sequencing') | S5.1 | discovery run record + chosen niche | TODO (right after EP001) |
| S6.3 | Native replacements for every vidIQ/NexLev function used (outliers, stats, keyword demand, similar videos/thumbnails, title/thumbnail scoring), calibrated on the snapshots and Test & Compare results gathered until then (DECISIONS 'vidIQ and NexLev') | S5.1 | native provider + calibration record | TODO (after EP001) |
