import crypto from "node:crypto";
import {resolveLookProfile} from "./creative_director.mjs";
import {isDesignedCandidateId} from "./designed_candidate.mjs";
import {gradeToCssFilter, resolveAtmosphereEffects, resolveLookLayerForBeat} from "./look_layer.mjs";
import {buildAssetClosure, renderGraphHash, validateRenderGraph} from "./render_graph.mjs";

const text = value => typeof value === "string" ? value.trim() : "";
const hash = value => crypto.createHash("sha256").update(canonical(value), "utf8").digest("hex");
function canonical(value) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("look layer values must be finite JSON numbers");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (!value || typeof value !== "object") throw new TypeError("look layer values must be JSON serializable");
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
}

function treatmentParameters(beat) {
  if (beat?.treatmentParams && typeof beat.treatmentParams === "object") return beat.treatmentParams;
  if (beat?.params && typeof beat.params === "object") return beat.params;
  if (Array.isArray(beat?.parameterOptions)) return Object.fromEntries(beat.parameterOptions.map(row => [row.name, row.value]));
  return {};
}

function realMediaBeat(beat) {
  if (!text(beat?.beatId) || !text(beat?.candidateId) || isDesignedCandidateId(beat.candidateId)) return false;
  if (beat.media === false || beat.isMedia === false) return false;
  const mediaType = text(beat.mediaType || beat.assetKind || beat.kind).toLowerCase();
  return !mediaType || ["image", "video", "still", "media", "visual"].includes(mediaType);
}

function chapterForBeat(beat, chapters) {
  if (text(beat.chapterId)) return beat.chapterId;
  const start = Number(beat.wordStartMs), end = Number(beat.wordEndMs);
  const chapter = chapters.find(row => Number.isFinite(start) && Number.isFinite(end) && start < Number(row.endMs) && end > Number(row.startMs));
  return text(chapter?.chapterId) || "unbound";
}

function atmosphereEnabled(look) {
  const texture = text(look?.textureOverlay).toLowerCase();
  return Number(look?.grain) > 0 || look?.vignette === true || Boolean(texture && !["none", "off", "disabled"].includes(texture));
}

/** Resolve one channel look for every selected real-media beat and report chapter consistency. */
export function applyLookLayerToBeats({context = {}, allocation, chapters = [], channelIdentity} = {}) {
  if (!allocation || !Array.isArray(allocation.beats)) throw new TypeError("P10 look layer requires the current selected allocation");
  if (!Array.isArray(chapters)) throw new TypeError("P10 look layer chapters must be an array");
  const identity = channelIdentity || context.channelIdentity || context.profile;
  if (!identity || typeof identity !== "object" || Array.isArray(identity)) throw new TypeError("P10 look layer requires the approved channel identity");
  const root = context.root || process.cwd();
  const channelId = text(identity.channelId) || null;
  const profileId = text(identity.profileId) || null;
  const look = context.lookProfile || resolveLookProfile(root, identity);
  const rows = allocation.beats.map(beat => {
    const beatId = text(beat?.beatId);
    if (!beatId) throw new TypeError("P10 look layer allocation contains a beat without beatId");
    if (!realMediaBeat(beat)) return {beatId, chapterId: chapterForBeat(beat, chapters), appliesToMedia: false, gradeCss: null, effects: [], provenance: {reason: "no-real-media-source"}};
    const parameters = treatmentParameters(beat);
    const normalizedBeat = {
      id: beatId,
      beatId,
      treatmentId: beat.treatmentId,
      productionClass: beat.productionClass,
      mediaType: beat.mediaType || beat.assetKind,
      sourceType: beat.sourceType,
      intent: beat.intent,
    };
    const resolved = resolveLookLayerForBeat({look, beat: normalizedBeat, treatmentParams: parameters});
    const atmosphere = atmosphereEnabled(look) ? resolveAtmosphereEffects({look, beat: normalizedBeat, treatmentParams: parameters}) : {effects: []};
    const effects = Array.isArray(atmosphere.effects) ? atmosphere.effects : [];
    const gradeCss = resolved.gradeTarget === "media" && resolved.gradeId ? gradeToCssFilter(resolved.gradeId) : null;
    const provenanceCore = {
      schemaVersion: "LookLayerProvenanceV1",
      channelId,
      profileId,
      source: resolved.source || "channel-look-profile",
      gradeId: resolved.gradeId || null,
      gradeCssHash: gradeCss ? hash(gradeCss) : null,
      effectsHash: hash(effects),
    };
    return {
      beatId,
      chapterId: chapterForBeat(beat, chapters),
      appliesToMedia: true,
      gradeCss,
      gradeId: resolved.gradeId || null,
      gradeTarget: "media",
      effects,
      provenance: {...provenanceCore, sha256: hash(provenanceCore)},
    };
  });
  const byBeatId = Object.fromEntries(rows.map(row => [row.beatId, row]));
  const chapterIds = [...new Set([...chapters.map(row => text(row.chapterId)).filter(Boolean), ...rows.map(row => row.chapterId)])].sort();
  const chapterConsistency = chapterIds.map(chapterId => {
    const mediaRows = rows.filter(row => row.chapterId === chapterId && row.appliesToMedia && row.gradeCss).sort((a, b) => {
      const left = allocation.beats.find(row => row.beatId === a.beatId), right = allocation.beats.find(row => row.beatId === b.beatId);
      return Number(left?.wordStartMs || 0) - Number(right?.wordStartMs || 0) || a.beatId.localeCompare(b.beatId);
    });
    let maxGradeDelta = 0;
    for (let index = 1; index < mediaRows.length; index += 1) {
      if (mediaRows[index - 1].gradeCss !== mediaRows[index].gradeCss) maxGradeDelta = 1;
    }
    return {chapterId, realMediaBeatIds: mediaRows.map(row => row.beatId), maxGradeDelta};
  });
  const core = {
    schemaVersion: "LookLayerBeatSetV1",
    channelId,
    profileId,
    beats: byBeatId,
    chapterConsistency,
    maxGradeDelta: Math.max(0, ...chapterConsistency.map(row => row.maxGradeDelta)),
  };
  return {...core, sha256: hash(core)};
}

/** Bind look data to visual source nodes only; text, credits, captions and audio never enter this graph layer. */
export function applyLookLayerToRenderGraph({renderGraph, lookLayer, assetManifest} = {}) {
  if (renderGraph?.schemaVersion !== "RenderGraphV2" || !Array.isArray(renderGraph.nodes)) throw new TypeError("look layer requires a closed RenderGraphV2");
  if (!Array.isArray(assetManifest?.assets)) throw new TypeError("look layer requires the current P10 asset manifest");
  if (lookLayer?.schemaVersion !== "LookLayerBeatSetV1" || !lookLayer.beats || typeof lookLayer.beats !== "object") throw new TypeError("look layer beat set is malformed");
  const assets = new Map(assetManifest.assets.map(row => [row.assetId, row]));
  const nodes = renderGraph.nodes.map(node => {
    if (node.kind !== "visual") return node;
    const entry = lookLayer.beats[node.beatId];
    if (!entry?.appliesToMedia) return node;
    const asset = assets.get(node.assetId);
    const kind = text(asset?.assetKind || asset?.kind).toLowerCase();
    if (!["image", "video"].includes(kind)) return node;
    const look = {
      gradeCss: entry.gradeCss,
      gradeId: entry.gradeId,
      gradeTarget: "media",
      effects: entry.effects,
      provenance: entry.provenance,
    };
    const treatmentParameters = {...node.treatmentParameters, lookLayer: look};
    return {...node, treatmentParameters, treatmentParametersHash: renderGraphHash(treatmentParameters)};
  });
  const graph = {...renderGraph, nodes};
  delete graph.graphHash;
  graph.graphHash = renderGraphHash(graph);
  const checked = validateRenderGraph(graph);
  if (!checked.ok) throw new TypeError(`look-layer render graph rejected: ${checked.errors.join("; ")}`);
  return {renderGraph: graph, assetClosure: buildAssetClosure(graph)};
}

/** Append the allow-listed look filter to a real media element's style string. */
export function applyLookGradeToMediaStyle(node, baseStyle = "") {
  if (node?.kind !== "visual") return String(baseStyle || "");
  const look = node.treatmentParameters?.lookLayer;
  if (look?.gradeTarget !== "media" || !look.gradeCss) return String(baseStyle || "");
  const allowed = new Set([
    gradeToCssFilter("neutral-documentary"),
    gradeToCssFilter("warm-paper"),
    gradeToCssFilter("deep-blue-teal"),
    gradeToCssFilter("monochrome-archival-warm-modern"),
  ]);
  if (!allowed.has(look.gradeCss)) throw new TypeError("look-layer media CSS filter is not an approved grade");
  const style = text(baseStyle).replace(/;+$/u, "");
  return `${style}${style ? ";" : ""}filter:${look.gradeCss};`;
}
