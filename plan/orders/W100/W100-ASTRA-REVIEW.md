# Work order W100-ASTRA-REVIEW — independent review of the pool-first design (Video 2+)

Reviewer: gpt-6-astra. Work ONLY in `.worktrees/W100`. Read-only except the review file named below. No commits. Offline only.

## Authorization
Continuity satisfied — proceed. Authorized (work_orders id "W100-POOL-FIRST-DESIGN" in the main checkout's .codex/control-packet.json). User (verbatim, 2026-09-27): "yes thats fine lets build for video 2 this way". Astra is the user's flagship for decisions and reviews.

## Director answers to the design's section 9 questions
1. Yes: transient image/frame attachments to the authorized Gemini vision task are allowed; no media bytes in author text prompts or durable evidence.
2. Yes: unreachable publisher/rights record means unavailable until revalidated.
3. Yes: 250 unique items per pool snapshot, per-entity slices to the author, explicit overflow gaps.

## Task
Review `plan/design/POOL_FIRST_STORYBOARD.md` against the actual code (cite files) for: correctness of the current-flow description; whether the stage disposition is sound and minimal; gate preservation (producer != reviewer, rights, fail-closed, census/lock); wall-clock and cost realism; the W101–W110 order sequencing (anything missing, mis-ordered, too large for one lane, or parallelizable); risks the design misses; and whether any simpler design reaches the same outcome. Be decisive: give a verdict (approve / approve with changes / reject) and a numbered list of required changes.

Write the review to `plan/design/POOL_FIRST_STORYBOARD.review.md` (< 250 lines).

## Final message (<150 words)
Verdict and top required changes.
