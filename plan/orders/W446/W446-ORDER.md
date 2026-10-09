# W446 order - render oracle, chapter audio mastering, narration round-trip diff, storyboard variety (director, 2026-10-09)

Why: plan/research/EXTERNAL_REPOS_20261009.md section A ranks four cheap, deterministic, testable checks as the items
that help finish EP001 now (items 1-4; user-approved for dispatch 2026-10-09, handoff UPDATE 176). Inspection of HEAD
0a9057f found these concrete gaps behind them:

1. Render oracle (item 1). P11 checks only duration/fps/codec/canvas/mix hash of each rendered chapter
   (lib/p_chapter_audit.mjs:37-57); black frames, frozen frames, loudness and true peak are measured only once, on the
   assembled final, late in P12 after the paid/slow reviews (audit_final_media.mjs:52-61). Near-silence (dead air) is
   never measured: measureRenderedAudio returns no silence field (lib/audio_qa.mjs:25-36) so the silence-gap rule in
   validateAudioMetrics (:114-115) never fires.
2. Audio mix targets (item 2). P11 mixes each chapter with relative gains only (lib/p_chapter_audio.mjs:44-56,
   amix normalize=0, no loudness normalisation) and checks only clipping (:71). P12 concatenates chapters with stream
   copy and byte-identical chapter-owned audio (lib/p_delivery_adapters.mjs:463-466; mix_final_audio.mjs --chapter-owned),
   while the final audit requires -14 +/-1 LUFS and <= -1 dBTP (audit_final_media.mjs:59 -> lib/audio_qa.mjs:81-84).
   Nothing in the P path ever sets the loudness, so EP001 can only pass by luck. The music fade-out is also applied at a
   chapter-relative time on a cue-local stream (lib/p_chapter_audio.mjs:49-50), so beds end with a hard cut (click).
   Nothing measures that narration sits above the music bed.
3. Round-trip narration QA (item 3). P02 already diffs the AssemblyAI transcript of the retained AI33 narration against
   every script beat in order (p02_narration_alignment.mjs:89-117), but a mismatch throws one generic message for the
   first failing beat only, with no word, time or list of the lines to re-read.
4. Storyboard variety (item 4). The treatment registry declares variationCaps (maxConsecutive, minSpacingSec,
   maxPerSection, maxEpisodeShare, maxPerEpisode) on 46 treatments, but no code enforces them (only their shape is
   validated, lib/treatment_registry.mjs:226-228). P07 never rejects back-to-back repeats of the same shot, a single
   camera move for a whole chapter, a signature treatment repeated in one chapter, or a fair-use excerpt too short for
   its credit to be read.

Director decision:
- P11 runs a render oracle on every rendered chapter (black runs, freeze runs, near-silence >= 2.5 s below -60 dBFS,
  integrated loudness -14 +/-1 LUFS, true peak <= -1 dBTP, clipping) and blocks the chapter before P12; P12 runs the
  same oracle on the assembled final right after concat, before any review. Thresholds come from the frozen delivery
  profile and lib/audio_qa.mjs AUDIO_QA_TARGETS (no new numbers except the near-silence limit).
- P11 masters every chapter mix: music beds get a 20 Hz high-pass and a -3 dB shelf at 120 Hz, every cue fades in and
  out by at least 30 ms (fade-out timing bug fixed), narration must measure >= 10 dB above the music stem (one
  measured music trim, then block), and the chapter is two-pass loudness-normalised (linear) to -14 LUFS / -1.5 dBTP so
  the byte-identical concat meets the final -14 LUFS / -1 dBTP gate. The P00-frozen user-approved PAudioPolicyV1 gains
  are unchanged; mastering is one global gain.
- P02 keeps its strict diff but reports every mismatched beat (script word, heard word, time, line text) in the error
  and in a run-local NarrationQaReportV1 file, so the operator re-reads exactly those paragraphs. P02 still never
  regenerates narration (PRODUCTION_EXECUTION_BLUEPRINT.md, Retained-input boundary).
- P07 enforces nine storyboard variety rules from engine data (registry variationCaps, families, still-motion camera
  variants, signature opportunity kind, fair-use rights basis), tells Opus the rules in the allocation prompt, gives
  Opus exactly one repair round with the listed violations, then blocks. A violation counts only when the unit has a
  real alternative among its enumerated options (no false blockers).

Scope and exact design: plan/orders/W270/SCHEMATICS/W446.astra.md (written by the Claude architect on HEAD 0a9057f).
The Files: list is disjoint from W447 (board files, package.json, gate_integrity.mjs, rule_registry.json). The four
rule-registry entries are director steps after merge. Not in W446: text-hold timing for designed text (needs P10-bound
text), overlay hero/transition caps, draft-first rendering, the font-loaded assertion and the W444 excerpt-visibility
check (Follow-ups in the schematic).
