# Work order W59-V1CLIPS — Video 1: third-party SOT and b-roll from YouTube and other sources, decided and credited

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna xhigh (Fast). Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra. Runs after W57-V1SOT and W58-FAIRUSE.

## Authorization
Continuity satisfied — proceed; HEAD may advance while you work (bound to the work_orders entry, not a commit). Authorized (work_orders id "W59-V1CLIPS" in .codex/control-packet.json; user Video 1 amendment .codex/overhaul-prep/OPUS_AUTHORITY_AMENDMENT_20260925_VIDEO1_bcc376c.json: read-only provider access for media sourcing within published limits, AI33 spend for voice as necessary). No uploads, no git writes, never bypass a challenge/CAPTCHA, honor 429s with backoff, do not edit the control packet, never print secrets. Voice only AI33 `elevenlabs_csPujZH2YrfFvthjB8ed` en-GB. Numbers as words in narration (HARD RULE). Delete fetched media after cutting; keep only final short clips + hashes.

## User direction (2026-09-25, verbatim)
"there are also moments that we may want to fetch things from youtube and other sources you should determine wether we should/can use the clip just make adequate attribution is present in the metadata when we post and potentially on the actual video with a small annotation that will help with appeal because even though some things may not have free copyright they may be free use if we use them correctly and intelligently"

## Inputs
W57 outputs (.tmp/voice/v6_job/, availability/sot_rights.md, final_v6_spoken.txt, extended plan/tools/voice_splice.mjs), W58 outputs (build/tools/lib/clip_use_decision.mjs, sot.json schema, credit/dispute wiring), availability/{coverage_map.md, timeline_projection.md}, video1 claims.json, competitors' transcripts/visual_analysis (what they show at these moments).

## Task
0. **Re-decide W57's two dropped clips** (availability/sot_rights.md): W57 dropped the NARA 1937 "Boulder Dam" announcer line and the DOI August 21 2026 webinar line only because public-domain status could not be proven. Under the user's rule the question is now clip_use_decision: a ≤ 12 s factual line from a federal agency's own film or an Interior official's public webinar remark, which our narration introduces and comments on, is a fair-use-assessed candidate even if PD is unproven (federal authorship still strengthens it). Verify the exact audio (fetch only the ≤ 60 s window from the official/best source — NARA/usbr.gov/Internet Archive first, YouTube only with 429 backoff), check no third-party music/footage in the window, record the decision, and if "use" integrate as W57 designed (lead-ins, P6 cut, P32 placement).
1. Search beyond public domain: YouTube (news reports, official agency channels, interviews, 1930s newsreels re-uploaded, Reclamation/Nevada/Arizona officials, Lake Mead low-water coverage 2021–2026), news sites with embedded video, C-SPAN, state agencies. Target: up to 3 more SOT moments (≤ 12 s, a real person/official/newsreel saying something that advances the story — not decoration) and b-roll clips (≤ 6–9 s per policy) for the weak-coverage paragraphs in coverage_map.md.
2. For every candidate run clip_use_decision (W58) and record the result; use only "use" / "use-muted"; network news: respect sot_policy maxNetworkNewsRiskSeconds. Prefer sources where the narration genuinely comments on what the clip shows.
3. Integrate approved SOT with the W57 splice path (lead-ins in the user's voice, cut replaced words) into v7 of .tmp/voice/v6_job → .tmp/voice/v7_job/ (same layout, sot.json extended). Approved b-roll: write .tmp/voice/v7_job/clips.json (per clip: file, source, in/out, target paragraph + narration time, decision record, credit line) + the clip files.
4. QA as W57 (loudness at joins, no clicks, transcript alignment ≥ 95 %, spoken_text passes). Whole-timeline runtime vs brief.

## Final message (<300 words)
Per candidate: source, decision + reason, used/dropped; v7 duration; credits spent; open risks.
