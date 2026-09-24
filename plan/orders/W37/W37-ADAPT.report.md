{
  "work_order": "W37-ADAPT",
  "completion_status": "partial_blocked",
  "resolver": "Implemented per-section contract values with provenance; precedence is project/episode override > channel override > confidence-weighted competitor EDIT_DNA > weighted style-profile mix > niche strategy > bounded audience modifiers > global default.",
  "fixtures": [
    {"channel": "senior explainer", "hook_cuts_per_min": "9.7–12", "transition": "dissolve/push; 0.72 per min", "ambience_db": -40.8, "vo_margin_db": 17.4, "wpm": "110–131"},
    {"channel": "true crime", "hook_cuts_per_min": "22.4–30", "transition": "whip; 2 per min", "ambience_db": -33, "vo_margin_db": 13, "wpm": "128–150"},
    {"channel": "sleep documentary", "hook_cuts_per_min": "2–4", "transition": "dissolve only; 0.25 per min", "ambience_db": -27, "vo_margin_db": 10, "wpm": "92–118"},
    {"channel": "engineering megaprojects", "hook_cuts_per_min": "15.68–26.88", "transition": "push; 1 per min", "ambience_db": -32, "vo_margin_db": 13, "wpm": "132–158"}
  ],
  "enforcement": ["treatment planner family budgets", "storyboard lock and advisor", "media-plan shot targets", "shared section boundaries and competitor study", "transition selection", "SFX/ambience/music planning", "audio QA/mix", "TTS settings"],
  "test_results": {"test_adaptive_contract": "PASS", "full_regression_suite": "not run"},
  "protected_files_changed": ["build/tools/mix_final_audio.mjs (HARDCODED; re-pin required through delegated route)"],
  "remaining_w36": ["S06 retention-policy/checker values", "S07 FORMAT_DNA and briefing precedence", "spatial cadence and review-budget consumers", "global action-window/download face gates", "Grocery evidence/query and scene-grammar owners", "legacy storyboard_intelligence transition policy"],
  "w38_findings_additions": "Not written; work stopped at authority-binding hold.",
  "changed_paths": ["build/tools/lib/adaptive_contract.mjs", "build/tools/lib/section_boundaries.mjs", "docs/ADAPTIVE_CONTRACT.md", "build/tools/test_adaptive_contract.mjs", "build/config/domain_strategies.json", "build/config/transition_policy.json", "build/style_profiles/*.json (17 profiles)", "build/tools/author_media_plan_generic_impl.mjs", "build/tools/author_music_plan.mjs", "build/tools/lib/ambience_planner.mjs", "build/tools/lib/audio_qa.mjs", "build/tools/lib/creative_director.mjs", "build/tools/lib/sfx_autoplace.mjs", "build/tools/lib/treatment_planner.mjs", "build/tools/mix_final_audio.mjs", "build/tools/storyboard.mjs", "build/tools/storyboard_advisor.mjs", "build/tools/study_competitor.mjs", "build/tools/tts_ai33.mjs"],
  "authority": {"requested_model": "gpt-6-luna xhigh", "returned_model": "unavailable", "protocol": "local Codex execution", "mode": "opus-fallback requested but not independently attested", "request_response_ids": "unavailable", "usage": "unavailable", "evidence_hashes": "unavailable"},
  "blocker": "Live HEAD is 52f502015d4c2c006f005f92a475bc5daaed52b2; packet current_revision_sha is b8af893ab530b924cd1adc313c448a20bfd8d668; W37 exact_head is 96767c12a26b0dcc08363c461dafcec42e7ebc4f. The packet must remain untouched per instruction.",
  "next_permitted_action": "Refresh and attest the exact-head authority binding through its authorized owner, then resume W37 validation and W38 findings updates.",
  "state_note": "Startup resume/cursor refresh changed EP002 cursor, stage status, and journal state. No manual restoration was attempted."
}