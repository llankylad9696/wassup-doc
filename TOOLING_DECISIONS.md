# TOOLING_DECISIONS — current capability/adoption decisions

Opened 2026-08-06; reconciled 2026-08-20 during the full-project hardening pass. This document records
what is actually production-wired, what is merely installed/staged, and what is deliberately
deferred/rejected. It must not convert a package install, old experiment or roadmap idea into a
runtime capability by wording alone.

## Non-negotiable adoption rules

Every production tool must satisfy four constraints:

1. **Deterministic capture.** Frame output is controlled by the project timeline, not a library's
   wall clock.
2. **Commercially safe rights.** Personal/research-only licences are not acceptable for monetised
   output.
3. **Unattended operation.** A normal episode cannot depend on a browser UI/manual export/login.
4. **One capability, one authority.** Redundant renderers, databases, orchestrators or QA gates are
   rejected until measured evidence proves the existing implementation cannot meet the requirement.

The additional V1 rule in `AFTER_AUTONOMY_V1.md` is equally binding: **no new architectural work
without evidence from a failing fixture or a real canary.** Therefore "install every deferred idea"
is not a valid completion criterion. Adoption-gated items are complete when their decision and
activation boundary are explicit and tested, not when unused infrastructure has been installed.

## Current measured status

| Tool / capability | Current state | Production decision |
|---|---|---|
| Existing deterministic Node/HyperFrames/FFmpeg composition | **production-wired** | Primary renderer/composition authority. |
| AssemblyAI transcription | **production-wired** | Canonical word-timing ASR for normal production. |
| Existing Gemini/Gemma + Alibaba/Qwen review lanes | **production-wired** | Continue under quota/authority/rubric controls. |
| OpenCode Go worker routing | **production-wired/tested** | Cheap bounded text/image-capable work only when live catalog proves capability. |
| BluesMinds / AgentRouter / OrcaRouter | **qualification infrastructure implemented; production route UNQUALIFIED** | Dynamic key-bound catalog + explicit model + schema/vision/benchmark evidence required before S15/S27 wiring. Credential presence is not qualification or funding proof. |
| TwelveLabs | **historical experiment, not current production route** | Do not spend more quota automatically. Historical ledger records 121.581683 minutes, but the current production tree contains no active TwelveLabs API client/endpoint dispatch. Old "production-wired" wording was stale. |
| `d3` | **staged / unconsumed** | Installed but zero demonstrated production imports in the current composition path. Not a capability claim. |
| `@remotion/transitions` | **staged / unconsumed** | Installed only. HyperFrames/GSAP/FFmpeg remain the active path. |
| `@remotion/three` | **staged / non-functional as a 3D lane** | Installed package alone does not constitute a 3D renderer; peers/production consumer are absent. |
| `@types/d3` | **staged package hygiene debt** | Runtime dependency despite no TypeScript consumer. Remove only through a lockfile-regenerated, tested dependency commit; do not hand-edit `package-lock.json`. |
| D3-geo / MapLibre+Protomaps / Cesium / Remotion renderer / R3F stack / Manim | **ADOPTION_GATED** | Install only after a real format/fixture proves the current renderer cannot express the required scene efficiently/deterministically. |
| Local FAISS/vector catalog, local VLM/reranker, CLAP, GPU face/depth stack | **HARDWARE + ADOPTION_GATED** | Current machine cannot support the useful local multimodal stack; do not install dead infrastructure. |
| Second orchestrator/database/semantic-QA authority | **REJECTED** | Existing journal/supervisor/ledger/S27 authority owns these functions. |

`build/audit/production_readiness_registry.json` is the machine-readable lifecycle inventory behind
these labels. An item does not become `PRODUCTION_PROVEN` because this document says so.

## TwelveLabs reconciliation

An older version of this file called TwelveLabs **production-wired** and said a budget ledger was
outstanding. That is no longer accurate.

`build/analysis/twelvelabs_usage.json` is a preserved historical usage record totaling
121.58168299999997 minutes across EP001/reference-video experiments. The current branch has no
active TwelveLabs API endpoint/client dispatch in the production path. Current competitor/reference
analysis uses local deterministic media inspection, and S27 has its own multimodal semantic review
contract. Therefore:

- the historical usage ledger is retained for provenance;
- `TWELVELABS_API_KEY` may remain a legacy credential placeholder, but its presence is not a live
  route;
- no episode may assume a 600-minute allowance or spend TwelveLabs quota automatically;
- no "budget ledger outstanding" blocker remains in V1;
- re-adoption requires the normal failing-fixture/measured-canary gate and a current provider
  contract, pricing/quota check, bounded usage ledger and independent review semantics.

This closes the stale tooling-status issue without deleting historical evidence.

## Staged package rule

Installed-but-unconsumed packages are not production capabilities. They may remain temporarily when
removing them would require a lockfile migration that cannot be verified in the current environment,
but the workstation integration/next measured dependency pass should remove them if `npm` confirms
there is no transitive/runtime consumer. Do not hand-edit lockfile dependency graphs merely to make
a documentation row look tidy.

In particular, `d3`, `@remotion/transitions`, `@remotion/three`, and `@types/d3` are not reasons to
create a second renderer or a TypeScript layer. Their existence is package state only.

## Rejected categories

The following remain rejected unless a future measured canary changes the premise:

- **Wall-clock animation libraries** such as Framer Motion/Recharts defaults: incompatible with
  deterministic frame seeking unless their internal animation is completely disabled and project
  time owns every frame.
- **Third-party edit/render services** such as Shotstack/JSON2Video/Plainly/Google Vids/IMG.LY:
  duplicate the edit-as-code engine and move enforcement outside project gates.
- **Alternative orchestrators** such as Temporal/Inngest/LangGraph for the same job: duplicate the
  persistent supervisor/stage journal/recovery authority.
- **Alternative local/browser encoders** such as FFmpeg.wasm/WebCodecs: duplicate native FFmpeg.
- **Commercially restricted media sources** such as BBC Sound Effects' research/personal licence.
- **Manual browser-only production tools** such as Google Earth Studio even when a licence could be
  made acceptable: they fail unattended-operation requirements.
- **Tools solving no demonstrated gap** (extra generative providers, duplicate transcription,
  duplicate databases, parallel QA authority): cost/complexity without measured production value.

## 3D / map asset policy if a future canary activates it

If a measured episode genuinely requires a 3D/map lane, prefer licence-clean deterministic inputs:
Poly Haven (CC0), NASA 3D/public-domain resources, Smithsonian/NIH assets only after per-asset rights
verification, and explicitly CC0/CC-BY Sketchfab assets with attribution captured at fetch time.
Any new renderer still has to feed the existing provenance, render-input, QA and delivery contracts;
it does not get a parallel completion path.

## Definition of "installed later"

Old roadmap language such as "deferred", "after EP002", or "install later" means one of three
things and must be interpreted explicitly:

- **real V1 defect discovered by current evidence** → fix now and add regression;
- **external/hardware prerequisite** → implement the safe boundary now, activate only when the
  prerequisite can be measured;
- **post-V1 optional architecture** → keep adoption-gated until a failing fixture/real canary
  justifies it.

That distinction is what prevents the project from becoming permanently unfinished because every
idea ever written down is treated as mandatory infrastructure.
