Implemented W82 leases and exact episode arbitration. Warm startup avoids re-probing while leases are current; provider defers retain their type and eligibility time and park the job until retry is allowed. With no active job, live reservation, or current cursor, the engine reports idle.

The fixture measured **105.6 ms before and 2.6 ms after**, saving **103 ms**. Lease, provider, arbitration, resume, supervisor, blueprint, and gate audit checks passed. The broad affected-test run stopped at its mutation guard; architecture lint also found a missing image-route file.

The completion report is [W82-LEASES.report.md](/C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/plan/orders/W82/W82-LEASES.report.md). Protected files changed are listed there. No commit or gate re-pin was performed.