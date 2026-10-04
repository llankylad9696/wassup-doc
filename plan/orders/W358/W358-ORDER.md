Kind: design
Worker: gpt-6-astra
Title: Turn the W357 audit into implementation schematics for Luna (EP001 P00-P13 run-readiness wave)

Write files only under plan/orders/W270/SCHEMATICS/ (new files W358A.astra.md .. W358F.astra.md) and your report.
Input: plan/orders/W357/W357.report.md (53 findings, exact fixes) and plan/orders/W357/director_findings.md.
Group the findings into at most 6 independent lanes that can run in PARALLEL without touching the same files:
  A runtime + P00-P03 (profile pointer/approval/qualification, retained adapters, P01-P03, receipt revalidation, failure typing)
  B P04-P06 media (providers, owned media, materializer, probe, relevance, gap recovery, resume)
  C P07-P10 allocation/audio (route clients, budget, review prompts/provenance, overlays, optional gaps, P09 audio, P10 manifest)
  D P11 render (graph hash, render child inputs, treatment/runtime contract, media types, per-chapter narration, audio cues)
  E P12-P13 delivery (reviewer transport, final mix, packaging/verification producers, purge order)
  F cross-stage lifecycle (durable retries/parking, idempotent artifact retry, migration retained-boundary publication)
Adjust the grouping if file overlap requires it; never put one file in two lanes.
Each schematic MUST contain, in this order:
- "Files:" lines listing EVERY file the lane may change (exact paths; tests included). Nothing else may change.
- The finding numbers it covers and, per finding, the exact required change (Luna makes no design decisions; you decide
  every interface, name, schema field and behaviour). Where two lanes share an interface, define it identically in both.
- Real-data requirement: behaviour must work on the REAL migrated EP001 state (.tmp/audit/titanic-works copy) — name the
  real files each fix must accept.
- "Acceptance:" block of `node ...` lines only (focused tests the lane adds/updates; engine tests via `node --test ...`).
Production rules that must hold: zero paid spend, never weaken gates/validators, Opus 5.5 + Luna only in production routes,
every HyperFrames render passes --gpu, numbers-as-words narration, no local media library (fetch per episode).
Report: the lane list, which findings each covers, any finding you deferred and why. End with `W358-SCHEMATICS-COMPLETE: yes`.
