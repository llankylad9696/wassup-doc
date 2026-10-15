# W609 + W610 director report (2026-10-15, built by director; lanes cancelled when Codex Sol accounts ran out)

Commits: dfba5ab (W609/W610 + llm_client 429 NaN cooldown fix), 2e52c01 (W605 map incl. p05-gemini-tiebreak), 4c0b345 (W611 guard).

## Measurements (offline, EP001 run-v1-8444dda7..., P04 discovery 2026-10-15 23:23, checks/units of the previous P05 pass)
- W610 bands over 4165 P04 candidates: strong 452, medium 574, weak (P04 warning) 3139. Options: strong 7711, medium 10119, weak 15234.
  Requirements with >= 1 strong option: 227 of 463 -> their first wave judges only strong catalogue matches.
- W609 on 234 ELIGIBLE pairs (IDEAL 6, SUBSTITUTE 27, GENERIC 201): keep 162; GENERIC + P04 warning rejected 58; judge hard
  flag rejected 13 (accepted while flagged wrong-place/wrong-subject/must-avoid/ai-or-fabricated); 3.8 Flash tie-break 1.
- W566C 80 pairs: Gemini-high first pass 77/80 with 1 false accept (PhW2BjFQCZM, the only accept with a P04 warning). With W609:
  that accept -> tie-break REJECT (live, plan/orders/W609/live_tiebreak.json) => 0 false accepts; false rejects unchanged (2).
- Live 3.8 Flash tie-break: PhW2BjFQCZM REJECT; correct substitutes CONFIRMED when quota allowed; 3.8 Flash daily quota ran out
  after ~12 calls today -> "tiebreak-unavailable" (rejects, not cached, retried on a later P05 pass).
- Deviation from the order: item 3 (GENERIC banned on named beats) NOT applied - all 463 EP001 beats are namedEntityRequired, so it
  would drop 141+ accepts; replaced by metadata corroboration (DECISIONS "W609 as built").
