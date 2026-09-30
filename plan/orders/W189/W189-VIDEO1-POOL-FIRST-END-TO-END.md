# Work order W189-VIDEO1-POOL-FIRST-END-TO-END — run Video 1 on the final sourcing-first engine, S09 through S30, as the end-to-end proof

Worker: gpt-6-luna. Work ONLY in `.worktrees/W189` (fresh at current HEAD, which includes W181 S16-S18, W185 routing, W186 YouTube lane, W187 credits/smart sourcing/mix bands and W188 gate publisher). ORDER = W189. No provider calls. Never write the live channel `C:\Users\munya\Desktop\TQP hyper\channels\titanic-works`; copy non-media state into `.worktrees/W189/.tmp/shadow/` for proofs.

## Authorization (verbatim user, 2026-09-30)
"okay since video 1 is yet to ship anyway just do the sourcing first final setup anway that we have planned for video 2 and then it can run properly how it is supposed to fully from top to bottom then we 100% know it is ready for end to end video production since we are doing these stages again anyway we might aswell just get the engine fully done anad start episode 1. which might mean a need to upgrade or change stages which again you have full permission to do"
Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". Stage upgrades/restructuring authorized. Never re-pin gates by hand; gates pass only through their supported publishers. Never weaken truthfulness/rights/secret/credit checks. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. Never write tests that only pass while changes are uncommitted.

## Hard rules that must hold on this route (see memory/rule registry)
- Visual fill priority: real subject footage, then reviewed real still with camera move/annotation, then content-matched catalog/map/3D/diagram treatment, then generated (narrative only, capped). No repetitive cards; variety guards.
- Credits: small, non-distracting, semi-transparent lower-left `CREDIT: <source>` on every third-party excerpt; source audio always stripped; sources credited in the metadata description; credits document delivered.
- Sourcing: subject-literal YouTube/news/agency footage and public-domain archives (USBR, HAER/LOC, NARA, NPS) first; stock libraries get short provider-friendly terms; context fit, not word fit.
- Mix bands per channel config (competitor floor to beat, not copy): real subject footage 20-35%, archival 20-30%, designed 35-50%, stock <=10%, generated <=5%.
- Review throughput: W182 key rotation, Live overflow; 3.x Flash never bulk.

## Tasks
1. **Route Video 1 to pool-first.** Remove the "ordinal one must stay legacy" pin (W185) through config/data: channel titanic-works, all episodes, pool-first. Pool-first stays fail-closed unless the W103 gate is published by W188's publisher; run that publisher so the gate passes legitimately.
2. **Pool-first parity with everything since W104-W108.** Audit and wire the pool-first S09-S18 path so it uses the W184/W186/W187 query planner and providers, the YouTube credited-excerpt lane, the W166-W181 role floors / ladder / fill priority / variety, W187 credits and mix bands, W182 review throughput, and the S16-S18 apply/census contracts. Upgrade or restructure stages where the current split slows things or duplicates work: fewer handoffs, parallel provider queries, review running while sourcing continues, early stop per beat.
3. **Supported restart of Video 1 at S09.** Build or use the supported job-revision/invalidation path (never hand-edit job, cursor or evidence records) so the live job keeps S01-S08 (script, research, narration, preflight; reused, not redone) and restarts S09 onward on pool-first. It must be triggered automatically on adoption of this release, once, idempotently, with the repeat guard.
4. **End-to-end shadow.** On copied current state (S01-S08 real; providers stubbed with realistic metadata: video and stills, YouTube excerpt candidates, archives, unavailable/unverified rights), run S09 through S30 in order with the real stage runners (renders: tiny `--gpu` smoke only). Show every gate passing, the credits in render markup, the metadata sources section and credits document at S30, the mix, and supervisor_probe claimability at each stage boundary. Fix every blocker found, in one batch.
5. **Wall clock.** Report expected live time per stage for Video 1 (235 allocations) using measured W182/W184 figures, and list any stage still above its budget, with the fix.

## Acceptance
Shadow S09-S30 summary (all gates pass), focused tests, node --check, `npm.cmd run test:affected -- --base HEAD`, `npm.cmd run test:blueprint`, defect ledger rows. A protected gate pin left untouched is NOT a reason for "no" if the ship/publisher handles it. End with exactly `W189-READY-TO-SHIP: yes` or `W189-READY-TO-SHIP: no`.
