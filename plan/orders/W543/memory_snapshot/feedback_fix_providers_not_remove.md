---
name: feedback-fix-providers-not-remove
description: Never remove or disable a provider for low yield; audit its adapter against current docs and fix it, because later projects need it
metadata:
  type: feedback
---

User 2026-10-02 (stopping a routing cut that removed Commons Agency, DPLA, NASA Images and Poly Haven for zero S12 yield): "wait before removing check they are being used correctly with correct keys and calls as their october 2026 docs show they should al be working fix them removing them might mean later projects don't have access to these providers and what they have".

**Why:** zero yield is usually our defect (wrong query format, parsing or rights mapping, late scheduling cut by the deadline), and removal loses the provider's catalogue for future channels.

**How to apply:** for a low-yield provider, first audit the adapter against the provider's current official docs, live-probe it with real queries, and fix it. Routing may reorder providers by content fit, but never removes one. That applies even when a flagship review (Astra) recommends removal: this rule wins.

Related: [[feedback-review-gated-sourcing]], [[feedback-astra-for-decisions]].
