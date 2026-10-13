---
name: voice-user-choice
description: The narration voice is ALWAYS chosen by the user (they give the AI33 voice id); Claude/lanes never pick or shortlist-and-choose a voice
metadata:
  node_type: memory
  type: feedback
  originSessionId: 662d14c6-480b-4d73-95c2-1a6fd9da82d0
  modified: 2026-09-24T20:55:22.262Z
---

User 2026-09-24: "I think I should choose the voice always by giving you the id from ai33 you shouldn't choose the voice."

**Why:** voice is the channel's identity; the user owns that decision.

**How to apply:** narration stays locked until the user supplies an AI33 voice id for the channel; ask for the id (don't propose "picks"); never let a lane or the engine auto-select a voice. Record the id in the channel profile/narration config exactly as given.

**Length tolerance + insert workflow (user 2026-09-25):** "use as much credits as you deem necessary… being close to script targets in terms of being slightly under or over is fine and should never disqualify a rendered voice over but if it is well off it needs fixing which could be fixed by generating a small section that can easily slot in to already generated script intelligently to save credits instead of re running the full script." → Never re-read a whole script for length; generate only the insert/replacement paragraph(s) with the same voice and speed and splice at sentence/paragraph boundaries using the word-timing transcript. A full-length read runs faster than a short calibration sample (Video 1: 158 wpm full vs 139.9 sample) — calibrate word targets on full reads.
