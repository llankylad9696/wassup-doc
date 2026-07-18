# KPI and monitoring rules

## North-star outcome

The channel wins when a browse viewer clicks, remains through the avoid list,
reaches the safer picks, and can repeat the final shopping rule.

| Metric | Initial target | Alert | Decision rule |
|---|---:|---:|---|
| Browse CTR | 5.5-8% | <4.5% | Change title/thumbnail only after 10k impressions or 7 days unless clearly broken |
| 30-second retention | 72%+ | <62% | Rewrite opening promise and remove setup before changing body pacing |
| 60-second retention | 62%+ | <52% | Move first ranked payoff earlier and shorten authority setup |
| Average percentage viewed | 42%+ | <32% | Inspect rank transitions, repetition, and unsupported detours |
| Safe-pick section reach | 35%+ | <25% | Strengthen 75% re-hook and shorten weak middle items |
| End-screen reach | 18%+ | <10% | Compress CTA and make final rule the last substantive beat |
| Returning-viewer share | rising 4-week trend | flat after 12 uploads | Tighten topic series and consistent promise |
| Shares per 1k views | 4+ | <2 | Make the final rule more useful and concrete |
| Corrections / substantiated claim complaints | 0 | any | Freeze the affected template, verify sources, correct visibly |

## Retention diagnosis

- Opening cliff before 15 seconds: thumbnail/title promise and first spoken sentence do not match.
- Dip during authority setup: proof is too abstract or the ranked list starts too late.
- Repeated sawtooth drops on rank cards: cards are too long, too similar, or announce
  information already heard.
- Drop within an item: visual evidence is generic, the claim is repetitive, or the
  reason is not actionable.
- Drop before safer picks: the second re-hook fails to promise a concrete payoff.
- Spikes: catalogue the exact claim and visual treatment; reuse the pattern, not the asset.

## Review cadence

- Per upload: CTR, 30s, 60s, first item, 40% re-hook, 75% re-hook, safe-pick reach.
- Weekly: compare the latest 5 uploads by topic, runtime, opening type, and thumbnail grammar.
- Every 10 uploads: update `FORMAT_DNA.json` only when the same pattern appears in at
  least 3 videos and has enough impressions to be credible.
- Monthly: source accuracy audit, corrections log, rights/provenance audit, and
  competitor-format resample.

## Production-system KPIs and automatic rules

| Metric | Target | Automatic failure/action |
|---|---:|---|
| Gate/security tests | 100% pass | Stop; fix root cause; never repin or bypass |
| Provider preflight | 100% required routes live | Infrastructure failure, not a media miss |
| Exact product/package share | 28-42% | Revise plan before storyboard lock |
| Label/document proof share | 18-28% | Add exact proof allocations |
| Generic filler share | <=3% | Reject and re-source affected allocations |
| Credited excerpt share | <=2% | Remove excess; verify every rights/source record |
| Hook median shot duration | 1.5-2.8s | Recut before full render |
| Body median shot duration | 3-5.5s | Inspect long holds and hyperactive sections |
| Hard-cut transition share | >=78% | Remove decorative transition repetition |
| Accent transitions | <=0.5/min | Remove non-structural zoom/light-leak accents |
| Static still duration | <=3s | Apply locked motion treatment or replace |
| Cross-allocation asset reuse | 0 | Re-source duplicate allocation |
| Caption coverage | 100% narration plus SRT | Regenerate captions; no final handoff |
| Semantic frame QA | 100% beats PASS | Fix exact scene and rerun |
| Corrections / unsupported claims | 0 | Freeze affected episode/template and verify |

Never optimize from a single low-sample retention wiggle. Keep a dated before/after
record for every format change.
