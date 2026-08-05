# Pending HARDCODED-tier fixes — chunk 5 (sweep findings lines 920-1100)

These files are gate-tier HARDCODED (`build/tools/lib/gate_integrity.mjs`). Do not edit their
source directly — any edit hard-exits every gated command until the user reapproves via
`npm run mode -- --reapprove-gates` (user-terminal-only). Proposed diffs below for user review.

## build/tools/prepare_concat.mjs (line 28) — provenance path ignores flat `<id>_rendered.mp4` naming

**Finding**: genuine. `candidates` at line 22 allows either `chaptersRoot/<id>/render.mp4` or the
flat `chaptersRoot/<id>_rendered.mp4`, but the provenance lookup at line 28 unconditionally uses
`path.join(chaptersRoot, chapter.id, "render_provenance.json")` — the per-subdirectory path. If a
chapter's chosen candidate is the flat file, provenance is never found there and the check throws
`render provenance missing` even for a legitimately verified render.

**Caveat**: cross-checked `render_chapter.mjs` — it only ever writes `render.mp4` +
`render_provenance.json` inside the per-chapter subdirectory (`chDir`); nothing in this repo
currently produces the flat `<id>_rendered.mp4` file. So this path is presently dead in practice,
but the bug is real if that naming convention is ever used (or produced by an external/manual
render drop-in), matching the sweep's description.

**Proposed fix** (derive provenance path from whichever candidate file was actually selected):

```diff
- const file=candidates[0],info=probe(file),duration=Number(info.format?.duration||0),video=info.streams?.find(s=>s.codec_type==="video");
+ const file=candidates[0],info=probe(file),duration=Number(info.format?.duration||0),video=info.streams?.find(s=>s.codec_type==="video");
+ const isFlat=path.basename(file)===`${chapter.id}_rendered.mp4`;
   ...
-  const provenanceFile=path.join(chaptersRoot,chapter.id,"render_provenance.json");if(!fs.existsSync(provenanceFile))throw new Error(`${chapter.id}: render provenance missing`);const provenance=JSON.parse(fs.readFileSync(provenanceFile,"utf8"));
+  const provenanceFile=isFlat?path.join(chaptersRoot,`${chapter.id}_rendered.render_provenance.json`):path.join(chaptersRoot,chapter.id,"render_provenance.json");if(!fs.existsSync(provenanceFile))throw new Error(`${chapter.id}: render provenance missing`);const provenance=JSON.parse(fs.readFileSync(provenanceFile,"utf8"));
```

Also requires a matching change in `render_chapter.mjs` if the flat convention is ever actually
produced, so it writes provenance next to the flat file using the same naming scheme. Since no
current producer emits the flat file, an equally valid alternative fix is to drop the flat-file
candidate from `prepare_concat.mjs` entirely (single naming convention) rather than half-supporting it.
