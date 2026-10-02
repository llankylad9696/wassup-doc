import { STAGE_STATUS, serializeDeterministic } from "../../../contracts/stage_contract.mjs";
import { blocked, digest, result } from "../../S08/media-provider-preflight/media_common.mjs";
import { COMPOSITION_SCHEMA_VERSION, validateCompositionInput } from "./composition_contract.mjs";
import { runChapterStream } from "./chapter_stream.mjs";
import { runSliceAndAudit } from "../../S24/slice-and-audit/slice_audit_stage.mjs";

function modeName(value) {
  if (typeof value === "string") return value;
  return value?.name ?? value?.mode ?? value?.profile;
}

/**
 * Build a deterministic HyperFrames composition description from S22 decisions.
 * This stage never renders, reads media, or invents creative strategy; it only
 * serializes the already-resolved render input into chapter sources and a plan.
 */
export function runCompositionGeneration(input = {}) {
  const shape = validateCompositionInput(input);
  if (!shape.valid) return blocked("S23", input, "invalid_input", shape.errors);
  const bridge = input.bridge ?? input.renderInputSource;
  const renderInput = bridge.renderInput;
  const scenes = [...renderInput.scenes]
    .sort((a, b) => (a.startFrame - b.startFrame) || (a.endFrame - b.endFrame) || String(a.sceneId).localeCompare(String(b.sceneId)))
    .map((scene, index) => {
      const frameCount = scene.endFrame - scene.startFrame;
      if (!Number.isFinite(scene.startFrame) || !Number.isFinite(scene.endFrame) || frameCount <= 0) return { ...scene, index, frameCount };
      return {
        sceneId: String(scene.sceneId),
        index,
        startFrame: scene.startFrame,
        endFrame: scene.endFrame,
        frameCount,
        allocationIds: [...(scene.allocationIds ?? [])].map(String).sort(),
        ...(scene.treatmentId !== undefined ? { treatmentId: scene.treatmentId } : {}),
        ...(scene.treatmentParams !== undefined ? { treatmentParams: structuredClone(scene.treatmentParams) } : {}),
        ...(scene.treatmentLadder !== undefined ? { treatmentLadder: structuredClone(scene.treatmentLadder) } : {}),
        ...(scene.motionTreatment !== undefined ? { motionTreatment: scene.motionTreatment } : {}),
        ...(scene.topicPoolMatch !== undefined ? { topicPoolMatch: structuredClone(scene.topicPoolMatch) } : {}),
        ...(scene.generatedResidual !== undefined ? { generatedResidual: structuredClone(scene.generatedResidual) } : {}),
        ...(scene.catalogItem !== undefined ? { catalogItem: structuredClone(scene.catalogItem) } : {}),
        ...(scene.catalogBindings !== undefined ? { catalogBindings: structuredClone(scene.catalogBindings) } : {}),
        ...(scene.treatments?.length ? { treatments: structuredClone(scene.treatments) } : {})
      };
    });
  const invalid = scenes.filter((scene) => !scene.sceneId || !Number.isInteger(scene.startFrame) || !Number.isInteger(scene.endFrame) || scene.frameCount <= 0 || !Array.isArray(scene.allocationIds));
  if (invalid.length > 0) {
    return blocked("S23", input, "invalid_render_geometry", invalid.map((scene) => `${scene.sceneId ?? "unknown"}: positive integer frame interval and allocationIds are required`));
  }
  const composition = {
    schemaVersion: COMPOSITION_SCHEMA_VERSION,
    type: "hyperframes-composition",
    runIdentity: input.runIdentity,
    projectIdentity: input.projectIdentity,
    episodeIdentity: input.episodeIdentity,
    exactHead: input.actualHead.toLowerCase(),
    episodeMode: modeName(input.episodeMode),
    renderInputHash: bridge.renderInputHash,
    geometryHash: bridge.geometryHash,
    scenes
  };
  const chapters = scenes.map((scene) => {
    const chapter = {
      chapterId: `${input.episodeIdentity}:${scene.sceneId}`,
      sceneId: scene.sceneId,
      startFrame: scene.startFrame,
      endFrame: scene.endFrame,
      frameCount: scene.frameCount,
      allocationIds: scene.allocationIds,
      ...(scene.treatments ? { treatments: structuredClone(scene.treatments) } : {}),
      ...(scene.treatmentLadder ? { treatmentLadder: structuredClone(scene.treatmentLadder) } : {}),
      compositionType: "hyperframes",
      sourceHash: digest({ composition: composition.renderInputHash, scene })
    };
    return chapter;
  });
  const renderPlan = {
    schemaVersion: COMPOSITION_SCHEMA_VERSION,
    runIdentity: input.runIdentity,
    projectIdentity: input.projectIdentity,
    episodeIdentity: input.episodeIdentity,
    exactHead: input.actualHead.toLowerCase(),
    renderInputHash: bridge.renderInputHash,
    geometryHash: bridge.geometryHash,
    compositionHash: digest(composition),
    chapterSetHash: digest(chapters),
    chapterCount: chapters.length,
    chapters
  };
  const compositionSource = `export const composition = ${serializeDeterministic(composition)};\nexport default composition;\n`;
  return result("S23", input, {
    status: STAGE_STATUS.SUCCEEDED,
    composition,
    compositionSource,
    chapters,
    renderPlan,
    renderPlanHash: digest(renderPlan),
    chapterSetHash: renderPlan.chapterSetHash,
    outputTargets: ["build/render_plan.json", "videos/EP###/chapters", "build/composition.mjs"],
    errors: []
  });
}

export const executeCompositionGeneration = runCompositionGeneration;

/** Execute the S23 chapter producer with S24 chapter audits as soon as each output seals. */
export async function runCompositionGenerationStream(input = {}, streamOptions = {}) {
  const composition = runCompositionGeneration(input);
  if (composition.status !== STAGE_STATUS.SUCCEEDED) return { composition, stream: null, audit: null };
  const auditInput = { ...input, stageId: "S24", composition };
  const streamed = await runChapterStream({
    ...streamOptions,
    chapters: composition.chapters,
    planIdentity: composition.renderPlanHash,
    finalizeAudit: async () => runSliceAndAudit(auditInput),
  });
  return { composition, stream: streamed, audit: streamed.final };
}
