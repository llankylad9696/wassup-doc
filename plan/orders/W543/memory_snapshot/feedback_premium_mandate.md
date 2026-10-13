---
name: feedback-premium-mandate
description: "User wants every part of the output premium; proactively find and fix quality gaps the user has not named (image treatment, catalog use, audio, captions, grading, QA...)"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 662d14c6-480b-4d73-95c2-1a6fd9da82d0
  modified: 2026-09-27T18:01:13.083Z
---

Be proactive about premium quality. Find and fix gaps the user has not named; do not wait to be told.

User (verbatim, 2026-09-27): "if ther is anything like the image treatment or catalog that i didn't consider or that is a gap that should be fixed to get our system to its best high production state then do so aswell I may be forgetting other things or am not aware of other things so just make sure that all is premium 100% and giving us the ultimate best results".

**Why:** The user found the still-image treatment gap themselves: the parallax, cutout and depth tooling existed but no production stage invoked it. They expect the director to find gaps like that without being told.

**How to apply:**
- Keep plan/design/PREMIUM_GAP_AUDIT.md (Astra, W129) current and turn its ranked gaps into lanes.
- When touching any stage, ask "is this output top-tier?", not only "does it pass the gates?".
- Verify premium features are actually invoked in production, not just present as helpers.

Related: [[feedback-rules-must-be-enforced]], [[project-product-vision]].

**Decision authority (user, verbatim, 2026-09-27):** "each gap you confirm should first be determined if it should be integrated and installed by you not by astra astra can identify etc but you should make final decisions for best way to install and improve also if you have any ideas that maybe even ASTRA didn't consider".
- Astra (and other reviewers) only identify gaps and propose options.
- The Opus director decides, per gap: adopt or reject, the integration design, and where it plugs in. The director also adds gaps from its own review.
- Record each decision (adopted/rejected, design, reason) in plan/design/PREMIUM_DECISIONS.md.
- Then dispatch Luna build lanes against those decisions. Never dispatch a build lane straight from an Astra proposal.
