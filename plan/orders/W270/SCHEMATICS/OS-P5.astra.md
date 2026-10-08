# OS-P5 — GPU chapters, P12 supplier and safe close
max_output_tokens: 12000; reserve at least 4200 for the final plain-Markdown lane report (the dispatch header controls report format).

Files:
build/tools/p11_render_chapters.mjs
build/tools/p12_delivery.mjs
build/tools/p13_finalize.mjs
build/tools/lib/p_render_adapters.mjs
build/tools/lib/p_chapter_audit.mjs
build/tools/lib/p_delivery_adapters.mjs
build/tools/lib/p_delivery_packaging.mjs
build/tools/lib/p12_delivery_supplier.mjs
build/tools/lib/episode_media_retention.mjs
build/tools/test_p11_render_route.mjs
build/tools/test_p12_p13_pipeline.mjs
build/tools/test_p12_supplier_contract.mjs
build/tools/test_p13_purge_census.mjs

Objective: exact chapter bytes and audits, current final-media/watchthrough/package, actual safe purge.
Forbidden: P1 shared gates/runtime/chapter-input validator; P4 graph producer; old S stage receipt creation; external upload, paid generator, direct user/channel input edits.
Preserve: --gpu on every HyperFrames render, PChapterAuditV1, ChapterRenderManifestV1, guarded concat, independent actual-media reviews, callable auditFinalMedia, validateConcatAssetClosure, validateUploadMaster, P12DeliveryPackageV1 seventeen roles, final SHA, P13 containment.
Exact behavior:
- P11 reads P10 PChapterInputIndexV1 plus each PChapterInputV1 child via readPArtifact, validates exact census and renderGraphHash. renderPChapterSet invokes --gpu, probes actual video/audio, hashes bytes; auditPChapterOutput uses actual fields; manifest entries have id,path,sha256,expectedSeconds,measuredSeconds and chapter input hash. No legacy chapter HTML lookup.
- Export collectP12DeliveryPackageInputs and writeP12DeliveryPackageArtifacts from new p12_delivery_supplier.mjs. Register both in createP12ProductionServices. Collector joins P01 script, P02 alignment, P08 selected allocation/assets/census, P09 music/sfx/assets, P10 index/graph/closure, P11 audit/manifest and exact assembled final hash by unique IDs. Missing/ambiguous joins refuse. Reuse buildCaptionPackage, buildYouTubeChapters, buildEndScreenPlan, buildDeliveryRightsPacket, writeCreditsDocuments and buildYouTubeMetadata. Rights clipUseRecords derive only from checked selected source IDs and current rights evidence. Never invent license or source.
- Field mapping: alignment=P02 narration-alignment; scriptText=P01 script-context retained text; chapterManifest=P11 chapter-render-manifest.chapters; renderedChapters=P11 manifest chapters joined by id to P10 index children and probed media; finalDurationSec=sum of measured chapter seconds cross-checked with final probe; clipUseRecords=P08 census/allocation/overlays joined to P06 checks and source-materializations by candidateId plus requirementId; musicManifest/sfxManifest=P09 music/sfx; mixAttestation=P12 measured audio evidence; manifestBindings=the exact P02/P08/P09/P10/P11 output manifest hashes; profile=P00 approved profile; patterns=validated current-niche measured research; metadataDraft=qualified youtube-metadata-draft output; thumbnailManifest=user files after three-prompt handoff. Missing join is a typed failure, never an empty/default row.
- Genuine research: require validated current-niche packaging_patterns.json with at least three measured source-bound patterns and source file hashes; an example or filename fails. Metadata draft via existing qualified youtube-metadata-draft route only after research. Thumbnails: write three distinct NanoBanana prompt variants to a Markdown artifact; await user-generated distinct image files and bind each file hash, concept/pattern/sourceVideo IDs, authenticated review and selected variant. Prompt file alone never satisfies thumbnails role. No paid thumbnail route.
- Standards: create deterministic beatId→id projection from P01, P02 and P10 only on unique joins; obtain required hook/loop/rehook/voice/ending and factual/source evidence from retained approved authoring records or a separately authenticated qualified review. auditEpisodeStandards must run unchanged and reject UNBOUND fields.
- Export prepareP12FinalWatchthrough({context,assembly,scriptPackage,alignment,allocation,chapterIndex,reviewer}) in supplier. Project semanticSheet/storyboard/scriptBeats with exact beat IDs and source hashes, extract samples from current final (hash before and after), obtain fresh sample-level authenticated observation and distinct reviewer; require every sample's verdict, narrationVisualMatch, textOverflow, note >=40 chars, observedNarration >=8 chars, authoredBy.model and reviewInputSha256. Verify sheet/review before auditFinalMedia.
- P12 order: chapter QA → guarded assembly → current independent final review → prepare and verify final watchthrough → existing auditFinalMedia/concat asset closure/upload validation → complete seventeen-role package → delivery verification. Status derives only from completed step receipts; resume by matching hashes. No global graph read. Artifact roles exactly metadata, chapters, thumbnails, standards, captionsSrt, captionsVtt, endScreen, cards, youtubeMetadata, rightsJson, rightsMarkdown, creditsMarkdown, creditsDocx, pinnedCommentDraft, finalWatchthrough, finalWatchthroughReview, uploadMaster.
- P12 Luna review requests carry responseJsonSchema with additionalProperties:false, bounded findings and exact expected sample IDs/media hashes. The text-only Luna receipt records observedMediaHashes=[] if it received only metadata; actual-media PASS comes solely from the qualified observer that received exact JPEG/WAV bytes.
- P13 builds hash-bound purge inventory of candidate downloads, previews, strips, P09 audition WAVs, selected/generated assets, stems, slices, chapter renders and other intermediates. Scan reparse points and resolved containment before deletion; keep delivered final and small JSON. Record each removed path/hash and verify absence; interrupted purge resumes safely.
Tests: "P11 GPU chapter index and audit round trip"; "P12 supplier refuses missing measured research"; "NanoBanana prompts cannot satisfy three thumbnail files"; "P12 standards reject unbound semantic fields"; "P12 watchthrough observes current final samples before audit"; "P12 seventeen roles bind final SHA"; "changed final or thumbnail invalidates reuse"; "P13 removes audition WAVs and chapters but retains final and owned roots"; "P13 refuses junction escape".
Stop if genuine research, user thumbnail files, qualified observer or actual media absent: return typed missing evidence/defer, never fixture PASS.
Acceptance:
node --test build/tools/test_p11_render_route.mjs
node --test build/tools/test_p12_p13_pipeline.mjs
node --test build/tools/test_p12_supplier_contract.mjs
node --test build/tools/test_p13_purge_census.mjs
