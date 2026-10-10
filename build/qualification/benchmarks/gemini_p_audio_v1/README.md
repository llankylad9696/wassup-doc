# Gemini P audio benchmark v1

This benchmark supplies six short real-audio cases for the P09 Gemini audio qualification route. It covers both independent roles (`OBSERVER` and `REVIEWER`) across positive, negative, and uncertain outcomes. The approved manifest is intentionally absent: `manifest.unapproved.json` keeps `approvedBy` as `director` and leaves both approval timestamps as placeholders until director adjudication.

## Source boundary and derivation

The source narration and derivation records beside each WAV remain unchanged from W475. Each case binds the source path and hash, the exact FFmpeg derivation, output hash and bytes, format, and measurement commands. No generated or synthetic audio is used.

## Cases and evidence

| Cases | WAV | Expected observation |
| --- | --- | --- |
| `observer-positive`, `reviewer-positive` | `clean.wav` | `clear-speech`, `steady`, `clear`, `brief-pauses`, `none`; reviewer `PASS`. |
| `observer-negative` | `sfx.wav` (owned whoosh + tick, no speech) | `sound-effects`, speech `none`; rhythm/silence unscored; defects `none`/`clicks`/`noise` |
| `reviewer-negative` | `clean.wav` against a no-speech bed requirement | clean narration answers; verdict `FAIL` |
| `observer-uncertain`, `reviewer-uncertain` | `uncertain.wav` | `masked-speech`, `uncertain`, `barely-audible`, `near-silence`, `uncertain`; required finding `RENDER_ORACLE_LOUDNESS`; reviewer `UNCERTAIN`. |

The five question IDs are `audible-content`, `rhythm-timing`, `speech`, `silence`, and `audible-defects`. Answer values are closed enums and the optional per-answer `detail` is not scored. Finding codes are closed to the existing `RENDER_ORACLE_*` vocabulary.

## Offline check

Run:

```powershell
node build/tools/test_w475_p_audio_benchmark.mjs
```

The test copies the unapproved manifest to a temporary project-relative file, stamps a one-day test approval, validates it with `validateGeminiPAudioBenchmark`, and rechecks every WAV and derivation-record hash. The qualification dry run remains provider-free:

```powershell
node build/tools/qualify_gemini_p_audio.mjs --root . --manifest <temp approved manifest> --max-requests 8 --max-usd 0
```

It must return `DRY_VALID` with zero network calls. No live qualification is performed by this order.

## Revision 2026-10-10 23:00 (director)
Live run: gemini-3-flash-preview judged the hard-clipped sample (37k samples at 0 dBFS) as clean speech with no defects. Signal defects are measured deterministically (render oracle), so the clipped cases were replaced by semantic negatives; the model is qualified on content class, speech presence/audibility and requirement fit.
