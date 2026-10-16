import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { resolveLookProfile } from "./creative_director.mjs";

export const EVIDENCE_CARD_TIER = "evidence-card";
export const EVIDENCE_CARD_ASSIGNMENT = "evidence-card";
export const EVIDENCE_CARD_MANIFEST = "assets/history/_review/evidence_cards.json";

const compact = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const sha256 = (value) => crypto.createHash("sha256").update(Buffer.isBuffer(value) ? value : (typeof value === "string" ? value : JSON.stringify(value))).digest("hex");
const nonEmpty = (value) => compact(value).length > 0;

export function resolveEvidenceClassVocabulary(root = process.cwd()) {
  try {
    const profile = JSON.parse(fs.readFileSync(path.join(root, "build", "intelligence", "channel_profile.json"), "utf8"));
    const config = JSON.parse(fs.readFileSync(path.join(root, "build", "config", "domain_strategies.json"), "utf8"));
    const aliases = config.aliases || {};
    const requested = compact(profile.domain_strategy || profile.niche_id || config.defaultStrategy || "generic").toLowerCase();
    const strategy = config.strategies?.[aliases[requested] || requested];
    if (strategy?.evidenceClassVocabulary) return strategy.evidenceClassVocabulary;
  } catch { /* validation below uses the neutral evidence vocabulary */ }
  return { productionClassTerms: ["evidence", "claim", "proof", "document", "source", "citation"], sourceTerms: ["source", "record", "report", "document", "citation"] };
}

function sourceClaimText(source = {}) {
  if (nonEmpty(source.claimText)) return compact(source.claimText);
  if (nonEmpty(source.claim)) return compact(source.claim);
  if (Array.isArray(source.supports)) return source.supports.map(compact).filter(Boolean).join(" ");
  return compact(source.supports);
}

export function normalizeEvidenceSources(sources = []) {
  return (Array.isArray(sources) ? sources : []).map((source) => ({
    id: compact(source?.id || source?.sourceId),
    claimText: sourceClaimText(source),
    name: compact(source?.name || source?.title || source?.publisher),
    publisher: compact(source?.publisher || source?.creator || source?.organization || source?.name),
    date: compact(source?.date || source?.publishedAt || source?.accessedAt),
    url: compact(source?.url || source?.locator),
  })).filter((source) => source.id && source.claimText);
}

function evidenceBearing(record = {}) {
  if (record.evidenceBearing === true || record.claimBearing === true) return true;
  const productionClass = compact(record.productionClass).toLowerCase();
  const terms = record.evidenceClassVocabulary?.productionClassTerms || resolveEvidenceClassVocabulary(record.root).productionClassTerms;
  const vocabulary = terms.map(term => compact(term).toLowerCase()).filter(Boolean);
  return record.mediaType === "document" || Boolean(record.evidenceIntent) || vocabulary.some(term => productionClass.includes(term));
}

/**
 * Resolve the evidence-card rung without reading episode files or making a provider call.
 * A source must carry its own non-empty claim text; a source URL/title alone is attribution,
 * not evidence that can truthfully be shown on screen.
 */
export function evidenceCardEligibility(record = {}) {
  const sources = normalizeEvidenceSources(record.evidenceSources || record.sourceBindings || record.sources);
  const action = record.actionRequirement || {};
  const actionIsEvidence = record.actionIsEvidence === true || action.actionIsEvidence === true ||
    action.evidenceRole === "action";
  if (!evidenceBearing(record)) return { eligible: false, reason: "not-evidence-bearing", sources, actionIsEvidence };
  if (!sources.length) return { eligible: false, reason: "no-source-record", typedError: "S09_EVIDENCE_SOURCE_MISSING", sources, actionIsEvidence };
  if (actionIsEvidence) return { eligible: false, reason: "action-is-evidence", typedError: "ACTION_EVIDENCE_REQUIRES_TEMPORAL_MEDIA", sources, actionIsEvidence };
  return { eligible: true, reason: "sourced-claim", sources, actionIsEvidence };
}

function canonicalSpec(spec) {
  if (Array.isArray(spec)) return spec.map(canonicalSpec);
  if (spec && typeof spec === "object") {
    return Object.fromEntries(Object.keys(spec).sort().map((key) => [key, canonicalSpec(spec[key])]));
  }
  return spec;
}

export function evidenceCardSpecHash(spec) {
  const { specSha256: _ignored, ...material } = spec || {};
  return sha256(canonicalSpec(material));
}

/** Build the render-time designed asset. All visible claim/source copy comes from S06 evidence. */
export function createEvidenceCardSpec({
  episode,
  beatId,
  scriptBeatId = beatId,
  allocationId,
  timelineStartSec,
  timelineEndSec,
  sources = [],
  claimText = "",
  logo = null,
  still = null,
} = {}) {
  const normalized = normalizeEvidenceSources(sources);
  const claims = compact(claimText) || normalized.map((source) => source.claimText).join(" ");
  if (!/^EP\d{3}$/i.test(String(episode || ""))) throw new Error("evidence-card spec requires an EP### episode");
  if (!nonEmpty(beatId) || !nonEmpty(allocationId)) throw new Error("evidence-card spec requires beatId and allocationId");
  if (!nonEmpty(claims) || !normalized.length) throw new Error("evidence-card spec requires non-empty sourced claim text and at least one source");
  const primary = normalized[0];
  const optionalAsset = (asset) => {
    if (!asset) return undefined;
    const file = compact(asset.file || asset.path);
    if (!file) return undefined;
    // Supporting logos/stills are optional; one without a rights record is dropped, never shown.
    if (!asset.rights || typeof asset.rights !== "object") return undefined;
    return { file, fileSha256: compact(asset.fileSha256), kind: compact(asset.kind || "image"), rights: asset.rights || null };
  };
  const material = {
    schemaVersion: 1,
    kind: "evidence-card",
    episode: String(episode).toUpperCase(),
    beatId: compact(beatId),
    scriptBeatId: compact(scriptBeatId),
    allocationId: compact(allocationId),
    timelineStartSec: Number(timelineStartSec),
    timelineEndSec: Number(timelineEndSec),
    claimText: claims,
    source: {
      id: primary.id,
      name: primary.name || primary.id,
      publisher: primary.publisher || primary.name || primary.id,
      date: primary.date || null,
      url: primary.url || null,
    },
    sources: normalized,
    optionalAssets: {
      logo: optionalAsset(logo) || null,
      still: optionalAsset(still) || null,
    },
    rights: {
      basis: "project-designed",
      sources: normalized.map((source) => source.url || source.id),
    },
    assignmentResolution: EVIDENCE_CARD_ASSIGNMENT,
  };
  return { ...material, specSha256: evidenceCardSpecHash(material) };
}

export function validateEvidenceCardSpec(spec, { episode, root = process.cwd(), checkAssets = false } = {}) {
  const errors = [];
  const eligibility = evidenceCardEligibility({
    evidenceBearing: true,
    productionClass: "evidence-card",
    evidenceSources: spec?.sources,
  });
  if (!spec || spec.kind !== "evidence-card") errors.push("spec.kind must be evidence-card");
  if (episode && String(spec?.episode || "").toUpperCase() !== String(episode).toUpperCase()) errors.push("spec episode mismatch");
  if (!nonEmpty(spec?.claimText)) errors.push("spec claimText is required");
  if (!eligibility.sources.length) errors.push("spec sources must contain non-empty claim text");
  if (!spec?.rights || spec.rights.basis !== "project-designed" || !Array.isArray(spec.rights.sources) || !spec.rights.sources.length) errors.push("spec rights must be project-designed and bind source ids/urls");
  if (!/^[a-f0-9]{64}$/i.test(String(spec?.specSha256 || "")) || evidenceCardSpecHash(spec) !== spec.specSha256) errors.push("specSha256 does not match canonical spec bytes");
  if (checkAssets) {
    for (const asset of [spec?.optionalAssets?.logo, spec?.optionalAssets?.still].filter(Boolean)) {
      const file = path.resolve(root, String(asset.file || ""));
      if (file === path.resolve(root) || !file.startsWith(`${path.resolve(root)}${path.sep}`)) errors.push(`optional asset path is outside the project: ${asset.file}`);
      if (!fs.existsSync(file)) errors.push(`optional asset is missing: ${asset.file}`);
      if (!/^[a-f0-9]{64}$/i.test(String(asset.fileSha256 || ""))) errors.push(`optional asset is not hash-bound: ${asset.file}`);
      else if (fs.existsSync(file) && sha256(fs.readFileSync(file)) !== String(asset.fileSha256).toLowerCase()) errors.push(`optional asset hash does not match its bytes: ${asset.file}`);
      if (!asset.rights || typeof asset.rights !== "object" || !String(asset.rights.basis || "").trim()) errors.push(`optional asset rights are missing: ${asset.file}`);
    }
  }
  return errors;
}

export function registerEvidenceCardSpecs({ root = process.cwd(), episode, specs = [], out = EVIDENCE_CARD_MANIFEST } = {}) {
  const rows = (Array.isArray(specs) ? specs : []).map((spec) => {
    const errors = validateEvidenceCardSpec(spec, { episode, root, checkAssets: true });
    if (errors.length) throw new Error(`evidence-card ${spec?.beatId || "unknown"} is invalid: ${errors.join("; ")}`);
    return {
      name: spec.beatId,
      episode: spec.episode,
      beatId: spec.beatId,
      allocationId: spec.allocationId,
      specSha256: spec.specSha256,
      spec,
      rights: spec.rights,
      sourceBindings: spec.sources.map((source) => source.id),
    };
  });
  const manifest = { schemaVersion: 1, kind: "evidence-card-registry", episode: String(episode).toUpperCase(), assets: rows };
  const file = path.resolve(root, out);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  return { file: out.replaceAll("\\", "/"), sha256: sha256(fs.readFileSync(file)), manifest };
}

export function evidenceCardManifestEntry(manifest, name) {
  return (Array.isArray(manifest?.assets) ? manifest.assets : []).find((entry) => entry?.name === name || entry?.beatId === name) || null;
}

/**
 * Render-safe body markup for the deterministic HyperFrames evidence-card scene.
 * This helper deliberately accepts only the already validated spec: it never fetches a URL,
 * resolves a provider asset, or invents attribution/copy.  The scene wrapper/timeline lives in
 * build/gen.mjs; keeping this body pure makes the renderer smoke-testable without a browser.
 */
export function renderEvidenceCardHtml(spec, { id = "evidence-card", lookProfile = null } = {}) {
  const errors = validateEvidenceCardSpec(spec);
  if (errors.length) throw new Error(`cannot render invalid evidence-card: ${errors.join("; ")}`);
  const esc = (value) => String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
  const source = spec.source || spec.sources?.[0] || {};
  // The look is a render option, never spec data: the spec hash covers only the sourced claim card (F17).
  const look = lookProfile;
  const palette = look?.palette || {};
  const typography = look?.typography || {};
  const canvas = look?.canvas || { width: 1920, height: 1080 };
  const display = esc(typography.display || "Space Grotesk");
  const body = esc(typography.body || display);
  const ink = esc(palette.ink || "#071A33");
  const paper = esc(palette.paper || "#E8F6FF");
  const signal = esc(palette.signal || "#31D6C4");
  const sourceLine = [source.name, source.publisher, source.date].filter(nonEmpty).join(" · ");
  const still = spec.optionalAssets?.still?.file;
  const assetTag = still
    ? `<img id="${esc(id)}_still" alt="" src="${esc(String(still).replaceAll("\\", "/"))}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:.42;" />`
    : "";
  const logo = spec.optionalAssets?.logo?.file
    ? `<img id="${esc(id)}_logo" alt="" src="${esc(String(spec.optionalAssets.logo.file).replaceAll("\\", "/"))}" style="position:absolute;right:150px;bottom:122px;width:240px;height:90px;object-fit:contain;opacity:.88;" />`
    : "";
  return `<div id="${esc(id)}_plate" data-canvas-width="${Number(canvas.width)}" data-canvas-height="${Number(canvas.height)}" style="position:absolute;inset:0;background:linear-gradient(135deg,${ink},${paper});"></div>
    <div id="${esc(id)}_rule" style="position:absolute;left:120px;top:150px;width:10px;height:650px;background:${signal};"></div>
    ${assetTag}${still ? `<div id="${esc(id)}_photo-tint" style="position:absolute;inset:0;background:linear-gradient(120deg,rgba(7,19,31,.76),rgba(7,19,31,.55));"></div>` : ""}${logo}
    <div id="${esc(id)}_claim" style="position:absolute;left:190px;right:150px;top:185px;font-family:'${display}';font-weight:800;font-size:58px;line-height:1.12;color:${esc(palette.text || "#fff")};">${esc(spec.claimText)}</div>
    <div id="${esc(id)}_source" data-brand-component-id="source-card" data-brand-component-version="1" style="position:absolute;left:190px;bottom:155px;max-width:1580px;box-sizing:border-box;padding:10px 18px;background:${ink};font-family:'${body}';font-weight:500;font-size:32px;line-height:1.25;color:${esc(palette.muted || "#d7e0ea")};">Source: ${esc(sourceLine)}</div>`;
}

/**
 * Registry adapter for the legacy `evidence_card.mjs#renderEvidenceCardHtml` specifier. gen.mjs and the treatment
 * fixture both load the evidence card through this one adapter, so the qualified fixture renders exactly what
 * production renders (before F17 the adapter lived only inside gen.mjs and the fixture could not load the treatment).
 */
export function adaptEvidenceCardTreatment({ treatment, namespace, exportName }, { episode, root = process.cwd() } = {}) {
  if (treatment?.id !== "evidence-card" || exportName !== "renderEvidenceCardHtml" || typeof namespace?.[exportName] !== "function") return null;
  const cssAttr = value => String(value ?? "").replaceAll("\\", "\\\\").replaceAll('"', '\\"');
  const htmlAttr = value => String(value ?? "").replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return {
    TREATMENT_ID: treatment.id,
    PARAMS_SCHEMA: treatment.paramsSchema,
    validateParams(params) {
      const errors = validateEvidenceCardSpec(params, { episode, root });
      return { valid: errors.length === 0, errors };
    },
    render({ params, look, beat, canvas }) {
      const beatId = String(beat?.id || "beat");
      const duration = Math.max(0.1, Number(beat?.durationSec) || 0.1);
      const enterDuration = Math.min(0.48, duration * 0.35);
      const exitDuration = Math.min(0.32, duration * 0.3);
      const selector = `.tr-evidence-card[data-beat="${cssAttr(beatId)}"]`;
      const body = namespace[exportName](params, { id: `evidence-${beatId.replace(/[^a-zA-Z0-9_-]/g, "-")}`, lookProfile: look || null });
      const assets = [["still", params?.optionalAssets?.still], ["logo", params?.optionalAssets?.logo]].filter(([, asset]) => asset).map(([role, asset]) => ({
        role,
        file: String(asset.file || "").replaceAll("\\", "/"),
        ...(asset.fileSha256 ? { sha256: String(asset.fileSha256) } : {}),
      }));
      const source = params?.source || params?.sources?.[0] || {};
      const sourceText = [source.name, source.publisher, source.date].map(value => String(value || "").trim()).filter(Boolean);
      return {
        html: `<div class="tr-evidence-card" data-treatment="evidence-card" data-beat="${htmlAttr(beatId)}" style="position:absolute;inset:0;width:${Number(canvas?.width) || 1920}px;height:${Number(canvas?.height) || 1080}px;overflow:hidden">${body}</div>`,
        css: `${selector}{position:absolute;inset:0;overflow:hidden}`,
        timeline: `tl.fromTo(${JSON.stringify(selector)},{opacity:0,scale:.96,y:18},{opacity:1,scale:1,y:0,duration:${enterDuration.toFixed(4)},ease:'power3.out'},t0);tl.to(${JSON.stringify(selector)},{opacity:0,duration:${exitDuration.toFixed(4)},ease:'power2.in'},t0+${Math.max(0, duration - exitDuration).toFixed(4)});`,
        assets,
        qa: { expectText: [...new Set([String(params.claimText || "").trim(), ...sourceText].filter(Boolean))], expectElements: ["evidence-card", "claim", "source"] },
      };
    },
  };
}
