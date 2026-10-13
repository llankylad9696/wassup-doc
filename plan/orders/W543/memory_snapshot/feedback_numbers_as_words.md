---
name: numbers-as-words
description: "HARD RULE — narration scripts never contain digits or symbols; every number, date, amount, unit, percentage and abbreviation is written out as spoken words so TTS can't misread it"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 662d14c6-480b-4d73-95c2-1a6fd9da82d0
  modified: 2026-09-24T21:59:20.841Z
---

User 2026-09-24: "for all numbers don't type out the numbers ever that is a hard rule type out the wording so it is always correct and can't be misread by TTS. Do this for all instances that are like this."

**Why:** TTS misreads digits/symbols (e.g. "$48,890,995", "726.4", "1,038.5 ft", "2027–28", "U.S.", "%"); written-out words are unambiguous and match what the viewer should hear.

**How to apply:** in every narration/VO text (scripts, SOT lead-ins, anything sent to TTS): "forty-eight million, eight hundred ninety thousand, nine hundred ninety-five dollars", "seven hundred twenty-six point four feet", "nineteen thirty-one", "twenty twenty-seven to twenty twenty-eight", "thirty percent", "the United States" / "U S" as intended, units spelled ("acre-feet", "cubic yards"), no "&", "/", "~", "±". Choose the spoken form deliberately (years vs quantities). On-screen text (stat callouts, charts, captions of numbers) may keep numerals. The engine must also enforce it: a narration normalizer/validator fails any digit or symbol reaching TTS (order W48).
