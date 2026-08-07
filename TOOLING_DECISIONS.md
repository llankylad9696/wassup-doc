# TOOLING_DECISIONS — what we adopted, what we rejected, and why

Date opened: 2026-08-06. Supersedes the scattered "considered, not wired" notes in `RESOURCES.md`
and the hardware-gated table in `MIGRATION_ROADMAP.md` for everything evaluated below.

**Read this before proposing a tool.** Every row was evaluated against four constraints that do not
bend:

1. **Deterministic capture.** HyperFrames renders by seeking a paused timeline and screenshotting.
   Anything with its own clock (CSS transitions, `requestAnimationFrame` loops, animation libraries
   that tween on wall time) produces a different frame on every run and makes
   `snapshot_regression.mjs` flap. Motion must be driven by the frame, not by time.
2. **Monetisation-safe licensing.** This is a commercial channel. "Free for personal, educational
   and research use" is a rejection, not a caveat.
3. **Unattended operation.** `run_episode.mjs` and the EC2 Spot workers run with no human and no
   Claude session. A tool that needs a browser UI, a manual export, or an interactive login cannot
   be a pipeline stage.
4. **One capability, one implementation.** A second tool that does what an existing one already does
   is a second thing to gate, credential, and keep in sync. The repo's most repeated failure mode is
   two definitions of the same concept drifting apart.

---

## Decisions — with verified status

> **Corrected 2026-08-07** (`build/audit/DOCTRINE_CONFLICTS.md` §C). This section was headed
> `## Adopted`, with no caveat, listing tools that are **not installed and not imported**. An
> agent reading it would reasonably believe a Remotion / 3D / map lane exists and build against
> it. "Decided we want this" is not "adopted."
>
> Status was measured, not asserted: installation from `package.json`, wiring from
> `grep -rn -E "remotion|@remotion|\bd3\b|three" build/ --include=*.mjs`, which returns **zero
> matches** across `build/tools/**`, `build/tools/lib/**` and `build/gen.mjs`.
>
> Status vocabulary: **production-wired** (imported and reachable from a production stage) ·
> **staged** (installed, not imported) · **decided** (chosen on the merits, not installed) ·
> **deferred** · **rejected**. A row may not be called adopted until Phase 7.20's capability
> registry can point at an implementation file, a test, and a gate.

| Tool | Status | Evidence | Role | Why it clears the bar |
|---|---|---|---|---|
| **TwelveLabs** | **production-wired** | referenced in `audit_all.mjs`, `audit_layout.mjs`, `audit_render_signature.mjs`, `lib/http.mjs`; analysis output in `build/analysis/` | tier-2 arbitration on contested media picks only | See the budget note below — adopted with a hard ceiling, not as a stage. **Budget ledger still outstanding.** |
| **`d3`** | **staged** | installed `^7.9.0`, zero imports | general chart geometry | — |
| **`@remotion/three`** | **staged, non-functional** | installed `^4.0.499`, zero imports, **and its peers `three` + `@react-three/fiber` are not installed** — it could not run today even if imported | 3D artifact/vehicle scenes | `<ThreeCanvas>` is frame-synced to Remotion's clock. |
| **`@remotion/transitions`** | **staged** | installed `^4.0.499`, zero imports | scene transitions | — |
| **`@types/d3`** | **staged, misplaced** | installed as a runtime `dependency`; there is no TypeScript in this repo | — | Move to `devDependencies` or drop (Phase 7.19). |
| **D3-geo** (`d3-geo`, `d3-scale`, `d3-shape`) | **decided, not installed** | absent from `package.json` | map-locator, map-choropleth, simple map-route | Pure projection and scale math with no clock, no network and no async load. Emits SVG paths we animate on our own timeline. Deterministic by construction. |
| **MapLibre GL JS + Protomaps** | **decided, not installed** | absent | maps needing a basemap raster | Free, no key for MapLibre; Protomaps key already in `.env`. Only where D3-geo cannot answer, because it reintroduces tile loading. |
| **CesiumJS** | **decided, not installed** | absent | globe-orbit, space-to-earth, terrain flythrough | Apache 2.0, full camera control over pitch/roll/yaw. |
| **Remotion renderer** (`@remotion/renderer`, `@remotion/bundler`) | **decided, not installed** | absent | second renderer for the map / globe / 3D lane | `delayRender()`/`continueRender()` natively solves the async-load determinism problem. This — not parity with HyperFrames — is the reason Remotion would exist here. |
| **React Three Fiber**, **`@react-three/drei`**, **`gltfjsx`**, **`gltf-transform`** | **decided, not installed** | all absent | 3D artifact scenes, GLTF loading, asset compression | Standard R3F toolchain; makes individual meshes addressable rather than an opaque blob. |
| **Manim** | **decided, not installed** | absent; no `manimEnabled` flag exists in any `build/style_profiles/*.json` | mathematical / process animation, per-channel opt-in | Free, deterministic, renders offline. The style-profile gate described here has not been built. |

### 3D asset sources — licence-clean tier only

| Source | Licence | Use |
|---|---|---|
| **Poly Haven** | CC0 | HDRI skyboxes, textures, props. The HDRIs matter most — they are what make a scanned model read as lit rather than pasted. |
| **Smithsonian 3D** (`3d.si.edu`) | mostly CC0 | Laser-scanned real artifacts. Verify per-asset; not every item is CC0. |
| **NASA 3D Resources** | public domain | Spacecraft, satellites, rovers, aircraft. |
| **NIH 3D** (`3d.nih.gov`) | public domain / open | Cells, viruses, proteins, anatomy. |
| **Sketchfab**, filtered to CC0 / CC-BY | varies | Huge catalogue and a real search API. CC-BY attribution must be captured into the rights ledger at fetch time, exactly like every other credited asset. |

Khronos `glTF-Sample-Assets` is adopted for one narrow purpose: a pinned sample model as the
snapshot-regression fixture for the 3D lane. It is test scaffolding, not documentary content.

---

## Rejected, with the reason

Recording the reason is the point. Without it these get re-proposed every few months.

### Determinism failures

| Tool | Why not |
|---|---|
| **Framer Motion** | Animates on its own clock. Remotion's own guidance is to drive everything from `useCurrentFrame()`; a time-based library inside a frame-seeked renderer is an anti-pattern that breaks seeking. |
| **Recharts** | Animates by default on internal timers. Same failure. Use `d3-scale`/`d3-shape` for the math and render our own SVG — we already control the motion layer. |

### Redundant with something we already have

| Tool | Displaced by |
|---|---|
| **Motion Canvas / Revideo** | A third renderer and a third determinism surface for capability HyperFrames + Remotion already cover. |
| **Shotstack, JSON2Video, Plainly, Google Vids, IMG.LY** | We *are* the edit-as-code system. Sending our timeline to someone else's renderer gives up every gate in this repo. |
| **FFmpeg.wasm** | Native FFmpeg with Quick Sync encode. WASM is for browsers that lack a binary; we have one. |
| **Inngest / Temporal** | `stage_journal.mjs` + `stage_runner.mjs` already do journaled, resumable orchestration with our provenance model baked in. |
| **Next.js, Tailwind, TypeScript app shell** | This is a Node CLI that emits HTML compositions. There is no app to serve. Adding a web framework is overhead with no deliverable attached. |
| **WebCodecs** | An alternative encode path. We already encode on the GPU. |
| **Whisper / Deepgram** | AssemblyAI is wired, gives word-level timing, and is the transcription ground truth. WhisperX stays a documented outage-resilience path in `MIGRATION_ROADMAP.md`. |
| **`gltf-pipeline`** | `gltf-transform` does the same job with a better API. One implementation per capability. |
| **Voyage AI, Together FLUX.2, Kling** | No unmet gap; adding a generative provider means a contract, credentials, and a `verify_*` gate for capability we already have. |

### Licensing

| Tool | Why not |
|---|---|
| **BBC Sound Effects archive** | 33,000 clips, genuinely excellent, and the RemArc licence is personal/educational/research only. Unusable in a monetised video. Freesound CC0 stays the SFX lane. |
| **Google Earth Studio** | Free for news, research and education. A monetised channel is commercial use. It is also a browser UI with no API, so it fails the unattended-operation test independently. **Flagged for verification** — if the terms permit commercial use with attribution, the licence objection drops but the no-API objection does not. |
| **Mapbox GL JS / React Map GL** | Paid. MapLibre is the same API surface, free, and already adopted. |
| **Google Maps 3D / `flyCameraAround`** | Paid, and requires a billing-enabled key in an unattended worker. |
| **Free3D, TurboSquid free tiers, BlenderKit** | Per-model licensing is inconsistent. Building per-asset licence triage costs more than the models are worth when Poly Haven and Smithsonian are CC0. |
| **BioDigital** | Free tier is proprietary and commercially restricted. |
| **RapidCompact** | Paid cloud service for what `gltf-transform` does locally for nothing. |

### Wrong tool for the stated job

| Tool | Why not |
|---|---|
| **Google Earth Engine** | Despite the name, it is a raster analysis platform for satellite science. There is no cinematic camera API in it. It does not do flyovers. |
| **GeoSpy** | AI geolocation of photographs. A privacy hazard, and nothing in our pipeline needs to infer where an unlabelled photo was taken. |
| **SunCalc, InVID/WeVerify** | Verification aids for a human investigator, not pipeline components. The equivalent rigour is already enforced by the claims/citation contract in `SCRIPT_RESEARCH_CONTRACT.md`. |
| **Veo 3.1** | Generative video collides with the visible "Recreated with AI" disclosure doctrine and the standing ban on ungated generation providers. Revisit only as a properly contracted, gated provider. |
| **Wan 2.7** | Needs a 5090-class GPU. This machine has an MX570A with 2GB VRAM. |

---

## TwelveLabs — adopted, but the free tier is a lifetime budget

**600 minutes total, cumulative across indexing, analysis and segmentation, and it does not reset
when indexes or videos are deleted.** It is a one-time pool per key, not a monthly allowance.

That rules out any design where indexing is a pipeline stage. A single episode's candidate pool
(20–50 clips across ~193 allocations) would exhaust the entire lifetime budget several times over.

Adopted shape:

- **Tier-2 escalation only.** Invoked when the deterministic reviewer is genuinely undecided on a
  high-visibility beat — the failure recorded in `LESSONS.md` 2026-07-19, where clips passed every
  metadata check and were completely off-topic on inspection.
- **Hard per-episode ceiling** (~8 minutes), enforced in code, not by convention.
- **Lifetime ledger** tracking cumulative spend against the 600-minute pool, because the API will
  not tell us what a deleted index already cost.
- **Named ask on exhaustion** via `credentials_status.mjs` — the system asks for a new key by
  variable name and refuses to proceed silently.
- **Not** used for the source-audio lane. A 40-minute interview costs 40 minutes of a 600-minute
  lifetime; AssemblyAI transcription finds the same quotable moment for a rounding error.

**API key, not MCP.** Unattended `run_episode` runs and EC2 Spot workers have no Claude session to
carry an MCP connection, provider contracts need a credential to gate on, and provenance has to
record which credential produced a verdict.

---

## Standing note on the deferred GPU stack

`MIGRATION_ROADMAP.md` lists eight components deferred until a ≥8GB VRAM GPU lands. TwelveLabs is a
cloud replacement for four of them — shot segmentation, multimodal retrieval, reranking, and
per-shot description — plus post-render semantic QA. The 600-minute ceiling means it cannot
*replace* them at scale, but it does mean the roadmap's framing ("blocked on hardware") is no longer
accurate for that half of the table. Revisit that file rather than treating it as current.
