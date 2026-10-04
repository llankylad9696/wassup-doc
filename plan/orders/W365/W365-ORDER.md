Kind: diagnosis
Worker: gpt-6-astra
Title: Carry every runtime lesson of the S01-S30 system into P00-P13 (one inventory, gap schematics)

User directive (2026-10-04): "fix what is known from the S and fits into the new system so that as we go along from
P00 we may still face new challenges but nothing that was already fixed or discovered from the old system".

Write: plan/orders/W365/W365.inventory.md (the inventory) and lane schematics plan/orders/W270/SCHEMATICS/W365A.astra.md,
W365B.astra.md, ... (at most 4, disjoint Files:, lane_build format: "Files:" block one path per line ending at a blank
line; "Acceptance:" only `node --test <file>` lines). Plus your report.

Sources of S-era runtime knowledge (read them; the S stages really ran EP001 S01-S12+ on this machine):
- git history: `git log --all --oneline` (about 1,770 commits). Every fix/W-order commit touching S stages, sourcing,
  providers, rendering, audio, captions, QA, upload; `git show` the important ones. Retired S code: build/tools/legacy/,
  and code deleted in the final-build cleanup (find with git log --diff-filter=D).
- plan/orders/*/ reports (374 orders), plan/POST_VIDEO1_BACKLOG.md, docs/CHANNEL_LAUNCH_PLAYBOOK.md, plan/OVERNIGHT_*.md,
  plan/READINESS_20261002.md, PRODUCTION_MASTER.md, AGENTS.md.
- Real EP001 runtime state: ../channels/titanic-works (retained S artifacts, provider/rate-limit state, intake,
  transcripts, render evidence) and its read-only audit copy .tmp/audit/titanic-works.
Inventory: one row per proven runtime fact or fix. For example:
- a real data shape;
- a provider request that worked, or a quirk (rate limits, auth headers, user-agent, pagination, rights fields);
- a HyperFrames/GPU render setting;
- an audio or caption rule;
- a Gemini review routing rule;
- a Windows path or long-path issue, a lock or race, a resume or idempotency fix;
- a quota or backoff behaviour;
- an upload or packaging rule.
Columns: S source (commit/order/file), the fact, the P stage(s) it applies to, whether the current P code handles it
(cite file:line or say MISSING / CONTRADICTS), and the exact fix.
Already handled today (skip): retained transcript audio identity from intake and short-overlap clamping (W358A), legacy
job dir != jobId, profileId selection, provider live-probe qualification (W360), validator allOf/if.
Then turn every MISSING/CONTRADICTS row that fits the P architecture into the lane schematics: exact changes, reuse
proven S adapter code where it fits, and acceptance tests built on real shapes from the audit copy. Skip rows that the
P design deliberately replaced; list them with the reason.
Rules: zero paid spend; never weaken gates; never remove providers; every HyperFrames render --gpu; numbers as words;
no local media library; production models Opus+Luna, P07-P09 Opus/Astra/Sol. End with `W365-INVENTORY-COMPLETE: yes`.
