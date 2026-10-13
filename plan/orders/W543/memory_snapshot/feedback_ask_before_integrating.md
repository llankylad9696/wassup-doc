---
name: feedback-ask-before-integrating
description: User picks which new services/keys/models get integrated — present an inventory + proposal and wait; OmniRoute use is free-tier quotas only
metadata:
  node_type: memory
  type: feedback
  originSessionId: 662d14c6-480b-4d73-95c2-1a6fd9da82d0
  modified: 2026-10-01T10:58:32.541Z
---

User 2026-10-01: "before you integrate anything stop and show me and ask me i will tell you what to take and what to leave" and "on omniroute you are aiming for only free tier quotas and limits".

**Why:** the user wants control over which providers/services enter the engine; paid OmniRoute routes must never be used.

**How to apply:** for any new provider, key, model route or service, lanes produce a report-only proposal (what, stage, free limits, gain, risk). Show it to the user and integrate only what they choose. Don't edit `.env` without asking. Every OmniRoute route must be classified free-tier, paid or unknown, and only free-tier routes are used. User-requested behaviour changes (OmniRoute autostart, pay-once rendering) are not new-service integrations. Related: [[feedback-conserve-opus-quota]], [[project-provider-routing-storage]].
