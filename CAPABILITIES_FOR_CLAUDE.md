# CLAUDE: READ THIS - Wassup Doc production capabilities

This is the authoritative capability map Claude reads before research, script writing, metadata, or storyboard work.

## Editorial ownership

Claude always owns the final script and YouTube metadata. Claude should shape each story around verifiable, visually sourceable moments rather than handing downstream agents abstract prose. Codex and Claude share all other production duties through the same files and gates.

## Retrieval-first historical media suite

The system searches real media before generation. The provider planner chooses routes by beat function and runs every configured relevant route; it does not treat a missing key, blocked network, or provider error as an empty result.

- Wikimedia Commons: authenticated historical images, diagrams, maps, documents, and some video. The client sends OAuth Bearer authentication plus a descriptive User-Agent and keeps source/license/author metadata.
- Library of Congress: photos, film/video, maps, audio, newspapers, and item resources. Strong for Americana and U.S. history.
- Europeana: European museums, archives, and libraries. Searches only reusable records with actual media.
- Smithsonian Open Access: objects and open media through its api.data.gov-backed API.
- Internet Archive: archival film, newsreels, audio, and documents with fail-closed license checks.
- Openverse: openly licensed stills/audio as a broad secondary route.
- NARA: its contract, client, and live response-shape probe are installed but disabled until the separate NARA Catalog Team key arrives. A disabled pending route is excluded from current audits and is never recorded as a completed search.
- DPLA: required Americana and local-library aggregation route once its key is entered in the local `.env`.
- Trove: its v3 contract, executable client, and live response-shape probe are installed but disabled until its key arrives. Enabling it makes authentication and a real v3 `category[]` fixture mandatory before sourcing.
- Pexels/Pixabay: contemporary generic action b-roll, never a substitute for an identifiable historic event.
- Freesound and the owned library: ambience, foley, impacts, period texture, and transitions with license records.

Every candidate enters a common review sheet. Selection requires a multidimensional scorecard, a substantive reason, comparative rejections, visible-content verification, source/license/attribution, and for video an observed action interval plus camera-motion status.

## Maps, documents, and evidence

Maps are first-class scenes, not decorative backgrounds. The storyboard may use sourced period maps, modern outline maps with cited data, controlled route reveals, location pulses, date progression, and scale comparisons. Documents/newspapers use contextual evidence framing, readable crops, source labels, and highlighted passages without altering their meaning.

## Generated media - last-resort or intentional designed media

GPT Image 2 runs at high quality with a 4K 16:9 master target through two declared routes. Codex normally uses the in-house generator; Claude or Codex can use GPT Image 2 through AI33. The agent that owns storyboard/media fulfillment writes the historically constrained prompt packet and records its route.

Generated images are for unavailable illustrative moments, deliberate reconstruction-style visuals, backgrounds, textures, or designed transitions - never fake archival evidence. Before generation, the packet records at least two real retrieval/designed-scene misses with evidence files. After generation, the image records its prompt, route, resolution, intended beat, historical constraints, and disclosure class. Registration and independent visual QA must pass before the image may enter a locked storyboard.

Historical reconstruction prompts name the exact era/location and constrain architecture, clothing, insignia, materials, tools, vehicles, lighting technology, grooming, weather, and social context. They request candid documentary realism, natural asymmetry, plausible optics/exposure, physically coherent hands/faces/objects, lived-in wear, and restrained color. They reject glossy concept art, fantasy grading, plastic skin, perfect symmetry, decorative clutter, garbled text, and anachronisms. A human critic rejects anything that still looks conspicuously synthetic.

Every generated reconstruction is marked `sourceType: ai-reconstruction`. HyperFrames adds a persistent, readable `Recreated with AI` label in the bottom-right safe area for the entire beat; the model is never trusted to draw this text. Semantic-frame QA verifies the label and period plausibility before render completion.

Generated-image motion is selected per beat and audience:

- 2.5D parallax only with real, verified foreground and background layers.
- Contextual evidence for real documents/photographs presented as proof.
- Layered blur for a single flattened still that needs premium full-frame motion.
- Collage build for three to five genuinely distinct, relevant images whose accumulation carries meaning.
- Document push and map route for evidence/geography beats with real target data.
- Texture overlays are optional modifiers and never the motion treatment by themselves.

No still may remain completely static for more than three seconds. The treatment is selected at storyboard lock and cannot be silently substituted during generation.

## Narration and dialogue

AI33 ElevenLabs v3 is the default documentary narration route. The channel has one locked voice profile: voice ID, model route, speed, language, normalization, chunk limits, transcript behavior, and pronunciation policy. The user chooses the voice once; subsequent episodes use the same profile unless a documented channel-level change is approved.

Generated narration remains blocked after synthesis until `narration:review` records a separate full listen-through, transcript match, pronunciation check, artifact check, and quality scorecard. The producer stage cannot approve its own output.

The TTS tool chunks only at sentence/paragraph boundaries, creates asynchronous jobs, polls to completion, validates returned audio, preserves transcripts, and writes a manifest. It never silently changes voices or falls back to local TTS.

Multi-speaker v3 dialogue is available for clearly labeled quotations, letters, hearings, or dramatized exchanges. It is optional, editorially justified, disclosed when synthetic, and never impersonates an archival recording.

## Music and sound

Music direction is decided from the locked storyboard, audience, niche, narration density, and emotional arc. The owned library remains available, and AI33 Suno is a first-class route whenever a bespoke adaptive score will improve immersion; it is not restricted to fallback use.

Each section can change tempo, instrumentation, intensity, motif treatment, and transition behavior while continuity groups keep the episode coherent. Generated cues are instrumental, produce multiple alternatives, and cannot be applied until independent comparative listening verifies narrative fit, emotional arc, continuity, transitions, editability, quality, and narration compatibility. Intentional silence is planned as a real cue rather than an unexplained timeline gap.

Suno uses `music` -> `music:review` -> `music:apply`; candidate, critic, and apply run IDs must all differ. Generated SFX remains last-resort after owned/Freesound/archive misses and requires `sfx:review` audition evidence before use.

AI33 sound generation can fill a specific missing foley/ambience cue only after owned/Freesound/archive routes miss. Sound design supports the story with restrained room tone, film/projector texture, distant environments, map/document transitions, tonal impacts, and chapter punctuation. It does not blanket every cut with generic whooshes. Music and SFX remain separate decisions.

## Motion graphics and broadcast design

The documentary is not a b-roll slideshow. Storyboards deliberately allocate branded full-screen takeovers, maps, timelines, chapter cards, quote cards, date/location lower-thirds, comparisons, charts, evidence tables, and object/diagram explainers. Floors and ceilings in `documentary_profile.json` maintain enough designed moments for retention without overwhelming a mature audience.

HyperFrames `general-video` owns the 20-50 minute chapter system. Scenes are deterministic and seek-safe. Visual pacing follows narration, argument, and evidence - not arbitrary timer-based effects.

## Storyboard loop

For every beat: choose the best visual function, search the relevant provider suite, audit candidates, reject unsuitable material, apply the best verified selection, and run sequence/coverage audits. If the first-choice media type fails after a real search, descend the declared fallback ladder and repeat. The storyboard cannot lock while a required beat is empty, generic, unlicensed, unverifiable, duplicated, wrongly paced, or represented by metadata without a real asset.

The concrete cross-agent procedure is `STORYBOARD_WORKFLOW.md`. A hashed media census is mandatory before the first draft. Lock requires three distinct scene-graph hashes and three exact-revision reviews; changing only prose or IDs is refused. The validator proves full-frame timeline coverage, usable source intervals, no loops, callback-only reuse, adaptive cut pacing, visual mix, structure, and runtime-scaled designed-moment floors/ceilings.

The fallback ladder is function-aware. An unavailable event film might fall back to an authentic still plus contextual evidence treatment, then a map/document takeover, then a clearly disclosed generated reconstruction. It does not fall straight from a failed stock query to generic filler.

## Failure handling and cross-agent continuity

Preflight proves configured providers are reachable before sourcing. Tools write machine-readable manifests and concise failure classifications. `PIPELINE_STATE.md`, review records, `LESSONS.md`, and the final run summary are the complete Claude/Codex handoff. When a new failure occurs, diagnose the source artifact, implement the real fix, add a regression check, and record the lesson so the same class is caught before future renders.

## Final production chain

`production/CHAPTERS.json` binds contiguous 1920x1080 HyperFrames chapter compositions to the locked
scene graph. The user-owned `npm.cmd run run:episode -- EPxxx` command performs structural audit,
strict HyperFrames checks, content-addressed chapter rendering, and one-frame-per-beat semantic
extraction. Claude or Codex then views every frame in a separately identified
`independent-semantic-critic` run and records `reviewerAgent`, `reviewerRunId`, exact frame hashes,
a substantive observed-content note, and `aiDisclosureVisible: true` wherever required. Rerunning the command
reuses only unchanged evidence, verifies all verdicts, and performs guarded stream-compatible
concat. Every upstream edit invalidates dependent evidence automatically.

## Mandatory skill invocation

The workflow does not rely on memory. `build/config/skill_routing.json` binds each production stage to installed skills and required reference sections. Script/story work invokes the value-first story spine; storyboarding invokes house style, video composition, beat direction, and media-use; authoring invokes HyperFrames core, animation, and keyframes; motion-graphics scenes invoke the dedicated motion-graphics and text-animation catalogs. Generated images invoke media provenance rules plus the declared GPT Image 2 route: the in-house image-generation skill for Codex or the AI33 client for Claude/Codex. Every stage artifact records what was invoked, and missing evidence blocks validation.
