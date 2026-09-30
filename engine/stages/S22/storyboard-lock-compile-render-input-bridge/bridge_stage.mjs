import { STAGE_STATUS, serializeDeterministic } from "../../../contracts/stage_contract.mjs";
import { blocked, digest, result } from "../../S08/media-provider-preflight/media_common.mjs";
import { BRIDGE_SCHEMA_VERSION, validateBridgeInput } from "./bridge_contract.mjs";

/** Serialize only locked decisions into deterministic, compatibility-safe render input. No creative decisions or I/O occur here. */
export function runBridge(input = {}) {
  const shape = validateBridgeInput(input);
  if (!shape.valid) return blocked("S22", input, "invalid_input", shape.errors);
  const storyboard = input.storyboard.storyboard ?? input.storyboard;
  const scenes = [...storyboard.scenes].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.sceneId.localeCompare(b.sceneId));
  const fps = input.fps ?? 30;
  const geometry = scenes.map((scene, index) => ({ sceneId: scene.sceneId, index, startMs: scene.startMs, endMs: scene.endMs, startFrame: Math.round(scene.startMs * fps / 1000), endFrame: Math.round(scene.endMs * fps / 1000), allocationIds: [...(scene.allocationIds ?? [])].sort() }));
  const badGeometry = geometry.filter((scene) => scene.endFrame <= scene.startFrame || scene.endMs <= scene.startMs);
  if (badGeometry.length > 0) return blocked("S22", input, "invalid_geometry", badGeometry.map((scene) => `${scene.sceneId}: non-positive frame interval`), { sceneIds: badGeometry.map((scene) => scene.sceneId) });
  const musicManifest = input.music.manifest ?? input.music.plan ?? { mode: "unknown" };
  const sfxManifest = input.sfx.manifest ?? input.sfx.plan ?? { mode: "unknown" };
  const compiled = { schemaVersion: BRIDGE_SCHEMA_VERSION, runIdentity: input.runIdentity, projectIdentity: input.projectIdentity, episodeIdentity: input.episodeIdentity, exactHead: input.actualHead.toLowerCase(), storyboardHash: input.storyboard.storyboardHash, censusHash: input.census.censusHash, musicManifestHash: input.music.musicManifestHash ?? null, sfxManifestHash: input.sfx.sfxManifestHash ?? null, fps, scenes: geometry, audio: { music: musicManifest, sfx: sfxManifest } };
  const geometryHash = digest({ fps, scenes: geometry });
  const lineageScenes = scenes.map((scene, index) => ({ ...geometry[index], ...(scene.treatmentId !== undefined ? { treatmentId: scene.treatmentId } : {}), ...(scene.treatmentParams !== undefined ? { treatmentParams: structuredClone(scene.treatmentParams) } : {}), ...(scene.treatmentLadder !== undefined ? { treatmentLadder: structuredClone(scene.treatmentLadder) } : {}), ...(scene.motionTreatment !== undefined ? { motionTreatment: scene.motionTreatment } : {}), ...(scene.topicPoolMatch !== undefined ? { topicPoolMatch: structuredClone(scene.topicPoolMatch) } : {}), ...(scene.generatedResidual !== undefined ? { generatedResidual: structuredClone(scene.generatedResidual) } : {}), ...(scene.catalogItem !== undefined ? { catalogItem: structuredClone(scene.catalogItem) } : {}), ...(scene.catalogBindings !== undefined ? { catalogBindings: structuredClone(scene.catalogBindings) } : {}), ...(scene.treatments?.length ? { treatments: structuredClone(scene.treatments) } : {}) }));
  const renderInput = { schemaVersion: BRIDGE_SCHEMA_VERSION, runIdentity: input.runIdentity, projectIdentity: input.projectIdentity, episodeIdentity: input.episodeIdentity, exactHead: input.actualHead.toLowerCase(), storyboardHash: input.storyboard.storyboardHash, censusHash: input.census.censusHash, musicManifestHash: input.music.musicManifestHash ?? null, sfxManifestHash: input.sfx.sfxManifestHash ?? null, transcriptIdentity: input.transcript.outputHash ?? input.transcript.transcriptHash ?? null, fps, geometryHash, scenes: lineageScenes, audio: { music: musicManifest, sfx: sfxManifest } };
  const renderInputHash = digest(renderInput);
  const snapReport = { schemaVersion: BRIDGE_SCHEMA_VERSION, geometryHash, renderInputHash, sceneCount: geometry.length, monotonic: geometry.every((scene, index) => index === 0 || scene.startFrame >= geometry[index - 1].endFrame), lockedStoryboardHash: input.storyboard.storyboardHash, verified: true };
  const dataModule = `export const renderInput = ${serializeDeterministic(renderInput)};\nexport default renderInput;\n`;
  return result("S22", input, { status: STAGE_STATUS.SUCCEEDED, final: storyboard, lock: input.storyboard.lock, compiled, geometry: { schemaVersion: BRIDGE_SCHEMA_VERSION, fps, scenes: geometry }, geometryHash, renderInput, renderInputHash, dataModule, snapReport, outputTargets: ["build/storyboard/final.json", "build/storyboard_lock.json", "build/storyboard_compiled.json", "build/media_geometry.json", "build/render_input.json", "build/data.mjs", "build/snap_report.json"], errors: [] });
}

export const executeBridge = runBridge;
