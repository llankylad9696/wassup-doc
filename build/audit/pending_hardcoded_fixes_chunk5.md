# Resolved HARDCODED-tier finding — chunk 5 (sweep findings lines 920-1100)

Status: **RESOLVED on the full-project-hardening branch.**

## build/tools/prepare_concat.mjs — canonical render/provenance contract

The sweep correctly found that `prepare_concat.mjs` claimed to accept two chapter-render naming
conventions while only one provenance convention existed. The flat `chaptersRoot/<id>_rendered.mp4`
path was dead: `render_chapter.mjs` never produced it and there was no matching authoritative
provenance artifact for it.

The fix deliberately removes that half-supported convention rather than adding a second render
contract. The only accepted S25/S28 chapter output is now:

- `videos/<EP>/chapters/<chapterId>/render.mp4`
- `videos/<EP>/chapters/<chapterId>/render_provenance.json`

A flat `<chapterId>_rendered.mp4` file is still detected during concat discovery, but it is classified
as an **unplanned output** and fails closed; it can never become a concat input. This keeps the
renderer, provenance verifier, concat manifest, restart semantics, and downstream delivery on one
identity.

Regression: `build/tools/test_render_output_contract.mjs` locks the canonical producer/consumer
contract and prevents the legacy flat fallback from returning.

This document is retained as historical audit evidence only. It contains no outstanding fix.
