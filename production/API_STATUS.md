# API capability status

Checked: 2026-07-18  
Secret values are intentionally omitted.

## Ready

- Pexels
- Pixabay
- Unsplash
- Wikimedia Commons
- Library of Congress
- Europeana
- Smithsonian
- Internet Archive
- NARA
- Openverse
- NASA
- Freesound
- Logo.dev
- Brandfetch
- KLIPY
- USDA FoodData Central / data.gov
- openFDA research route
- YouTube Data API metadata discovery only; no audiovisual download/cache route
- Codex connected image generation
- Claude AI33 generation route

## Conditional or pending

- DPLA: adapter exists; disabled after the live connectivity check timed out. A
  provider outage must remain an infrastructure failure, not a false media miss.
- Trove: disabled until a credential is configured.
- FSIS Recall API: official endpoint and routing policy are documented; activate the
  adapter only after a reproducible response fixture and contract test pass.

## Search discipline

1. Exact package/product identity and primary evidence before generic visuals.
2. Two or more concrete terms per search; no episode IDs or workflow tokens.
3. Literal subject, visible action, then contextual substitute.
4. Candidate topical coverage before provider balancing.
5. Download only the chosen review shortlist, maximum five candidates.
6. Right-size preview and selected renditions; do not pull the largest file by default.
7. Cache equivalent requests for 24 hours where provider terms require or allow it.
8. Honor rate-limit headers and retries; never turn network failure into a sourced miss.
9. Preserve attribution, license, source URL, retrieval time, and selection-time
   tracking obligations.
10. Never use generated media as evidence for a real product, label, recall, filing,
    test result, or certification.

## Verification commands

```powershell
npm.cmd run test:providers
npm.cmd run test:grocery
```

These validate adapter contracts and the grocery-specific query/relevance regression
without exposing credential values.
