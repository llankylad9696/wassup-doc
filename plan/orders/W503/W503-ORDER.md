# W503 Repair mojibake (UTF-8 read as Windows-1252) at script ingestion, engine-wide

Kind: complex

START FROM: HEAD (61aebf3 or later). Facts: the EP001 authored inputs in the channel
(../channels/titanic-works/scripts/EP001/sources.json, beats.json, script_package.v2.json) contain 78 mojibake sequences
such as "â€œ" (for a left double quote) from an earlier authoring tool. P01 only flags them
(build/tools/lib/p_retained_adapters.mjs: `const mojibake=...` code MOJIBAKE action REVIEW_RETAINED_TEXT) and the garbled
text flows into P03 claims, query building and model prompts.
Do:
1. Add build/tools/lib/text_repair.mjs exporting repairMojibake(text): when a string contains cp1252-decoded UTF-8
   sequences (lead bytes rendered as Ã, Â, â followed by cp1252 continuation characters such as € ™ œ  ž etc.), re-encode
   those runs to bytes using the Windows-1252 table (0x80-0x9F map to € ‚ ƒ „ … † ‡ ˆ ‰ Š ‹ Œ Ž ‘ ’ “ ” • – — ˜ ™ š › œ ž Ÿ;
   others are Latin-1) and decode as UTF-8; apply only when the round trip yields valid UTF-8 and removes the markers;
   otherwise return the text unchanged. Also repairJsonStrings(value) that walks objects/arrays and repairs every string.
2. Apply it where the P stages ingest authored script inputs (find where scripts/<EP>/beats.json, sources.json,
   script_package.v2.json and script.md/narration.txt are read for P00/P01 - p_retained_adapters.mjs and the P00/P01
   producers) so every downstream artifact carries repaired text; keep P01's MOJIBAKE flag for anything that could not be
   repaired. The repair must be deterministic so stage reuse identities stay stable.
3. Register text_repair.mjs in build/tools/lib/gate_integrity.mjs if new lib files must be registered (check how sibling
   lib files are tiered). Tests: build/tools/test_w503_text_repair.mjs (node:test): "â€œbathtub ringâ€" -> “bathtub
   ring”, "Ã©" -> "é", plain ASCII/valid UTF-8 unchanged (including real "â" in a French word), nested JSON repaired;
   register the test like the other test_w49x files.
Files you may change: build/tools/lib/text_repair.mjs (new), build/tools/lib/p_retained_adapters.mjs, the P00/P01 producer
files that read those inputs, build/tools/test_w503_text_repair.mjs (new), build/tools/lib/gate_integrity.mjs (registration).
Acceptance (run all, report each): node --check on changed files; node build/tools/test_w503_text_repair.mjs;
node build/tools/test_w358_p00_p03_real.mjs; node build/tools/test_p02_p03_roundtrip.mjs;
node build/tools/test_architecture_regressions.mjs. Commit naming W503 (if the sandbox blocks git, leave the diff and say so).
