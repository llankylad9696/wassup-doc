Integrated W126, W124, W128, then W125 in W130. Changes remain uncommitted at HEAD `9ee86dc`; I did not edit the control packet. Its existing delta remains untouched.

W126 fixes the empty S10 inventory and adapts 470 media-plan rows into 235 allocations. W124 adds metadata-only media storage, capped small-asset persistence, and S30 cleanup. W128 adds hash-bound still-image treatment evidence for cutout and parallax. W125 registers 95 enforced rules, including W124’s rule. The selected voice ID `elevenlabs_csPujZH2YrfFvthjB8ed` (en-GB) was preserved.

Integration conflicts: I retained W130’s existing AGENTS.md wording while adding W125’s rules, refreshed registry quotes changed by W124/W128, and moved the shadow test out of `engine/tests` after the architecture check caught its `plan/` import. The shadow runner now purges media at S30.

Acceptance: 57 changed JS files passed `node --check`; shadow reached S30 with 235 allocations/assignments and purged 20 files; e2e passed; all 39 critical tests passed individually; all 128 affected tests and `test_rule_registry` passed.