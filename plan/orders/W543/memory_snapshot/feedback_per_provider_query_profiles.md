---
name: feedback-per-provider-query-profiles
description: 2026-10-13 HARD RULE: no global/family query rules for providers; each provider gets its own probe-derived query profile (W535)
metadata:
  type: feedback
---

No "global" rules for sourcing providers. Each provider (Europeana, Internet Archive, NARA, Commons, YouTube, Pexels, ...) gets exactly the query shape that provider responds to best: term count, anchor order, era in query vs filter vs none, first-pass filters, fallback ladder. Profiles come from live probes with real episode beats and keep their evidence.

**Why:** User 2026-10-13, after Europeana (839/917 pages) and Internet Archive (659/917) returned nothing under the W495 shared anchor shape: "There should be no 'global' rules for providers, just exactly what each provider wants and how best to use each provider".

**How to apply:** When a provider under-yields, re-probe that provider and change its profile only; never fix by changing a shared rule. Accuracy is P05's job (full-context review), not the query's. Related: [[feedback-fix-providers-not-remove]], [[feedback-adaptive-sourcing]].

Extended same day: queries must also use each provider's documented native search syntax and traversal (fielded search, categories, collections, record groups, pagination depth) plus short one-to-two keyword variants where they yield better. User: "I never want us to miss out on potential candidates and media because we didn't query properly". This restates the 2026-10-02 rule [[feedback-fix-providers-not-remove]] (audit adapter vs current docs, live-probe, fix): the W495 global anchor shape and the NARA q-field-clause bug (0 results for every P04 search until 2026-10-13) both broke it unnoticed. Check per-provider yield after every P04, not only when asked.
