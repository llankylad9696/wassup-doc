# Gemini reanalysis of reference videos — 2026-07-27 (PROPOSAL, not merged)

Status: **incomplete run**. Only 1 of 15 planned clips (bread/A, opening hook) returned a real
Gemini response. The remaining 14 (bread B/C, coffee A/B/C, yogurt A/B/C, fastfood A/B/C, honey
A/B/C) failed on every attempt with a genuine, sustained `RESOURCE_EXHAUSTED` 429 from
`gemini-3.6-flash`, message: `limit: 20, model: gemini-3.6-flash`. This is a **hard quota cap**,
not the short per-minute burst the pre-run brief assumed — `Retry-After` climbed across the run
(13s → 25s → 32s → 44s → 55s → 59s → 69s and rising), which is the signature of a quota window
that is not draining, not a transient spike recovering. Correction for `provider_docs_audit.json`'s
gemini entry: whatever the documented 15 RPM / 1,500 RPD figures are for the account overall, this
specific free-tier model (`gemini-3.6-flash`) is separately capped at **20 `generate_content`
calls** in whatever window Google scopes that metric to, and that cap was already spent before this
run started (yesterday's burst) and did not meaningfully refill during today's session. Pacing at
one call/6s and using `requestJson`'s 429 backoff (both applied correctly this run, confirmed via
the run log) does not help once the daily/window cap itself is exhausted — there is no backoff
duration that fixes a used-up quota. Process was terminated rather than continued burning retries.

## What the one real clip showed (bread, opening hook, 0:00-0:17)

Consumer Exposed's opening hook: 4 hard-cut UGC-style shots in ~17s (hand-squeeze demo, high-angle
package close-up, in-store shelf grab, held-up loaf), no dynamic on-screen captions — only a small
creator-attribution watermark, top-left. One directional zoom/blur transition at 0:15. Lighting is
inconsistent shot-to-shot (bright outdoor sun, flat studio, retail ambient) rather than a locked
grade. Audio: tense low synth drone under voiceover, one whoosh SFX timed to the 0:15 transition.

## Proposed doctrine-addendum (tentative, single-clip evidence only — do not merge)

- Do not assume opening hooks need a single consistent lighting grade across cut-together UGC
  shots — mixed shot lighting reads as authentic/investigative here, not sloppy. Locked studio
  lighting per `image_treatment_policy.json` may be a deliberate differentiator, not a gap to close.
- Watermark-only text (no dynamic captions) in this competitor's hook is notable but should not be
  treated as a pattern from n=1 — needs the other 14 clips before generalizing.

## Redundancy flags (none actionable yet)

None. A single clip cannot support a claim that any existing gate or review step is redundant;
that assessment needs the full 15-clip set REFERENCE_VIDEO_FORENSICS.md was scoped against.

## Recommendation

Re-run the remaining 14 clips only after independently confirming in Google AI Studio / the
Gemini API console that the `generate_content_free_tier_requests` quota for `gemini-3.6-flash` has
actually reset (this cannot be verified from inside this pipeline — it needs the account
dashboard), or by switching the reanalysis to a different Gemini model/tier with separate quota.
Firing more paced calls at an already-exhausted daily cap will just accumulate more 429s.

Temp clip files and results at `%TEMP%\gv_gemini_clips\` have been deleted. No git changes made.
