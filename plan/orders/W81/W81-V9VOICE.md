# Work order W81-V9VOICE — voice + splice the director's v9 script edits, prove every channel standard on real timings, and make S06 honour a director structure declaration

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna xhigh. Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra.

## Authorization
Continuity satisfied — proceed; HEAD may advance while you work (bound to the work_orders entry, not a commit). Authorized (work_orders id "W81-V9VOICE" in .codex/control-packet.json; Video 1 amendment .codex/overhaul-prep/OPUS_AUTHORITY_AMENDMENT_20260925_VIDEO1_bcc376c.json — AI33 spend for voice, the user later said to use as many credits as necessary; architectural permission record OPUS_AUTHORITY_AMENDMENT_20260925_ARCHITECTURE_99ba175.json). Network: AI33 v3 TTS only (with_transcript=true). No uploads, no git commits (director commits), do not edit the control packet, never print secrets, do not touch the real channel job (the director restages it). Voice: ONLY AI33 voice id `elevenlabs_csPujZH2YrfFvthjB8ed`, en-GB, same model/speed as research/channels/engineering-megaprojects/identity/narration.json. HARD RULE: numbers as words.

## Continuation note (2026-09-26 02:45)
A previous W81 session died on an Agent.Space 504 after doing most of the work: .tmp/voice/v9_job/ already holds narration.mp3, narration.splice.json, narration.transcript.json, beats.json, build_timed_standards.mjs and the voiced inserts. Verify those (do not re-voice what is already correct — AI33 credits), finish the standards report, the S06 structure-binding engine change, tests and the report.

## User rules (verbatim)
"the end product end final script needs to 100% always meet the channel standards in terms of what we learnt from competitors, making sure it makes sense, has the same retention methods and what is working well for competitors in the specific niche and everything stays optimal. I don't want the fact that we add and remove sections affect the final video so always make sure those targets are met and the final script reads exactly how we want it to."

## Inputs (director-authored — do not reword)
research/channels/engineering-megaprojects/video1/script/v9/{final_v9_engine.md, inserts.json (4 inserts), cuts.json (1 hook cut), structure.json (hook phrases, promise phrase, first mechanism payoff anchor, 25 re-hook anchors, 4 open-loop pairs)}. Base narration: .tmp/voice/ep001_narration_v5.{mp3,transcript.json} (the current job audio, 19:25). Splicer: plan/tools/voice_splice.mjs (supports inserts, removal ranges). Standards: research/channels/engineering-megaprojects/channel_standards.json; evaluator build/tools/lib/channel_standards.mjs.

## Task
1. Voice the four inserts (AI33, with transcript), cut the hook sentence, splice → .tmp/voice/v9_job/{narration.mp3, narration.transcript.json, script.md (= final_v9_engine.md), splice.json}. Match loudness at joins (≤ 1 LU), pauses matched to the surrounding read, no clicks (check ±50 ms).
2. On the REAL spliced word timings, build the beats + channelStandards metadata exactly from structure.json and run evaluateScriptStandards: every hard gate AND every variation band must pass (rehook max gap ≤ 75 s, first mechanism payoff 60–150 s, open loops 3–5 all closed, hook stake ≤ 30 words, promise overlap in band, etc.). Write .tmp/voice/v9_job/standards_report.json. If anything fails, STOP and report exactly which gate and the timing — do not rewrite the director's text.
3. Engine upgrade: S06 authoring binds a director structure declaration when the channel profile or job declares one (e.g. `research.structureFile` → research/channels/<research slug>/video1/script/v9/structure.json, or a job-level `structure.json`): hook/promise/payoff/re-hook/open-loop metadata come from its anchors (matched to beats by text), and S06 fails closed if an anchor cannot be bound or the authored beats contradict it. Tests (fixture-only), register files, affected set. List protected files changed.

## Final message (<250 words)
Credits spent, new duration, join QA, standards report (every gate + band), engine change + tests, protected files changed.
