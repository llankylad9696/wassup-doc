---
name: feedback-review-gated-sourcing
description: "Sourcing must be review-gated in tiers — search first-choice candidates, review them, and only search further for allocations that fail review (W210)"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 662d14c6-480b-4d73-95c2-1a6fd9da82d0
  modified: 2026-10-01T19:47:12.285Z
---

User 2026-10-01: "if you have enough first choice candidates you should check them first and then only go try look for more fill if it doesn't pass after review isn't that the best approach".

**Why:** S12 searched every provider for every entity before any review. That gave 8-10 h runs, mostly wasted on providers that returned nothing or on extra fill that was never needed.

**How to apply:**
- Design every sourcing stage (S12, and any future harvest or fill step) as tiers. Tier 1 is the first-choice sources, following [[feedback-visual-fill-priority]].
- Review each tier's results at once.
- Allocations that pass stop their remaining jobs, with proof.
- Only allocations that fail review unlock the next tier.
- The review stays real: never lower its floors to get early stops.
- Implemented by W210 (`plan/orders/W210`).

Related: [[feedback-wall-clock-watchdog]], [[project-post-video1-backlog]].

**Extension (same day):** the user wants the whole system parallel wherever it does not depend on local resources. Each allocation runs its own closed loop, all allocations at once: search a tier, slice and review, accept or deny. A denial immediately triggers a widened search for that allocation only, then the new results are reviewed again. The loop must stay controlled and reliable: bounded widening, checkpointed events, shared rate limits, and a global de-duplication/assignment pass. Stages should start per unit (entity or chapter), not wait for the whole previous stage. Design audit: W211.

**Provider routing (same day):** never send every query to every provider. Route by content class using provider capability profiles: archival/period subjects go to archives (Commons, NARA, IA, Europeana, DPLA, LoC); generic modern b-roll goes to stock (Pexels, Pixabay). Build each query in the provider's documented native format (era, media type and licence as API filters), checked against the provider's current docs. Implemented by W213 (`build/config/provider_capabilities.json`).
