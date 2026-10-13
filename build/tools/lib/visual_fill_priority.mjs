import fs from "node:fs";
import path from "node:path";
import {TREATMENT_LADDER_VISUAL_CLASS} from "./treatment_ladder_vocabulary.mjs";
import {resolveDomainStrategy} from "./domain_strategy.mjs";
import {resolveVisualMixTargets} from "./media_role_policy.mjs";

const clean = value => String(value ?? "").trim();
const number = value => Number.isFinite(Number(value)) ? Number(value) : 0;

export const VISUAL_FILL_ORDER = Object.freeze([
  "real-footage",
  "reviewed-still",
  "catalog-treatment",
  "generated-illustration",
  "evidence-card",
]);

const FILL_RANK = new Map(VISUAL_FILL_ORDER.map((name, index) => [name, index]));
const OVERLAY_ID = /(?:^|[-_])(?:grain|vignette|warm-grain|grade|look|atmosphere|texture|overlay)(?:$|[-_])/i;
const GENERIC_MEDIA_TREATMENTS = new Set(["video", "still-motion", "designed-scene", "evidence-card", "generated-last"]);

function repeatableTreatmentId(value) {
  const id = clean(value);
  return id && !GENERIC_MEDIA_TREATMENTS.has(id.toLowerCase()) && !isAtmosphereLayer(id) ? id.toLowerCase() : "";
}

export function isAtmosphereLayer(treatmentId) {
  return OVERLAY_ID.test(clean(treatmentId));
}

export function classifyVisualFill(row = {}) {
  const declared = clean(row.fillRung);
  const tier = clean(row.selectedMediaType || row.mediaType || row.sourceType || row.tier).toLowerCase();
  const outcome = clean(row.outcome).toLowerCase();
  const treatmentId = clean(row.treatmentId || row.assignment?.treatmentId);
  if (tier === "evidence-card" || row.assignmentResolution === "evidence-card" || row.visualClass === "evidence-card") return "evidence-card";
  if (outcome === "generated-selected" || row.visualClass === TREATMENT_LADDER_VISUAL_CLASS.GENERATED) return "generated-illustration";
  if (["video", "footage"].includes(tier) || row.actualMedia?.kind === "video" || row.visualClass === TREATMENT_LADDER_VISUAL_CLASS.FOOTAGE) return "real-footage";
  if (treatmentId && !isAtmosphereLayer(treatmentId) && (outcome === "designed-selected" || row.visualClass === TREATMENT_LADDER_VISUAL_CLASS.DESIGNED || row.visualClass === TREATMENT_LADDER_VISUAL_CLASS.PHOTO_BACKED_DESIGN)) return "catalog-treatment";
  if (["image", "still", "photo", "document"].includes(tier) || row.visualClass === TREATMENT_LADDER_VISUAL_CLASS.STILL_MOTION || row.visualClass === TREATMENT_LADDER_VISUAL_CLASS.PHOTO_BACKED_DESIGN) return "reviewed-still";
  if (outcome === "designed-selected" || row.visualClass === TREATMENT_LADDER_VISUAL_CLASS.DESIGNED) return "catalog-treatment";
  if (FILL_RANK.has(declared)) return declared;
  return "catalog-treatment";
}

export function loadVisualFillPolicy(root = process.cwd()) {
  const file = path.join(root, "build", "config", "media_review_policy.json");
  let policy;
  try { policy = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { throw new Error(`visual fill priority policy unavailable or invalid: ${error.message}`); }
  const fillPolicy = policy?.visualFillPriority;
  if (fillPolicy?.schemaVersion !== 1 || !Array.isArray(fillPolicy.order) || JSON.stringify(fillPolicy.order) !== JSON.stringify(VISUAL_FILL_ORDER)) throw new Error("visual fill priority policy order is missing or inconsistent");
  if (!(Number(fillPolicy.maxEvidenceCardShare) >= 0 && Number(fillPolicy.maxEvidenceCardShare) <= 0.05) || !Number.isInteger(fillPolicy.maxConsecutiveHeavy) || fillPolicy.maxConsecutiveHeavy < 1 || fillPolicy.noConsecutiveSameTreatment !== true || fillPolicy.preferVideoAtSameRung !== true)
    throw new Error("visual fill priority policy must cap evidence cards at five percent and require clip preference, heavy pacing, and treatment rotation");
  return policy;
}

export function loadSourcingMixBands(root=process.cwd(), options={}) {
  const strategy = resolveDomainStrategy(root, options);
  const bands = strategy.sourcing?.recommendedMixBandsPct ?? null;
  if (bands !== null && (typeof bands !== "object" || Array.isArray(bands))) throw new Error(`domain_strategy: ${strategy.id} has malformed sourcing mix bands`);
  return {strategyId:strategy.id,bands,provenance:{source:"domain-strategy-resolver",selectedBy:strategy.source,...strategy.provenance}};
}

export function validateSourcingMixBands(allocations=[],bands=null,{strategyId=null,provenance=null}={}) {
  const names=["creditedRealSubjectFootage","archivalActualSubjectAndEra","mapsDiagramsDocumentsAndMotionGraphics","genericStockContext","aiImagery"];
  const seconds=Object.fromEntries(names.map(name=>[name,0]));let total=0,unclassified=0;
  for(const row of allocations||[]){
    if(row?.lane&&row.lane!=="visual-primary")continue;
    const duration=Math.max(0,number(row?.timelineEndSec)-number(row?.timelineStartSec));if(!duration)continue;total+=duration;
    const tier=clean(row.tier||row.fallbackTier).toLowerCase(),provider=clean(row.sourceProvider).toLowerCase(),fill=classifyVisualFill(row);
    let category=row.sourceMixClass||null;
    if(!category){
      if(tier==="youtube-transformative"||provider==="youtube")category="creditedRealSubjectFootage";
      else if(tier==="historical-api"||["nara","loc","commons-agency","internet-archive","wikimedia"].includes(provider))category="archivalActualSubjectAndEra";
      else if(tier==="stock-api"||["pexels","pixabay","unsplash","openverse"].includes(provider))category="genericStockContext";
      else if(tier==="generated-last"||fill==="generated-illustration")category="aiImagery";
      else if(["designed-scene","evidence-card"].includes(tier)||fill==="catalog-treatment")category="mapsDiagramsDocumentsAndMotionGraphics";
    }
    if(seconds[category]===undefined)unclassified+=duration;else seconds[category]+=duration;
  }
  const shares=Object.fromEntries(names.map(name=>[name,total?seconds[name]/total*100:0]));
  const warnings=[];
  if(bands){
    for(const name of names){const band=bands[name];if(!band||!Number.isFinite(Number(band.min))||!Number.isFinite(Number(band.max)))continue;
      if(shares[name]+0.01<Number(band.min))warnings.push(`${name} is ${shares[name].toFixed(1)}%, below its advisory ${band.min}-${band.max}% band`);
      else if(shares[name]-0.01>Number(band.max))warnings.push(`${name} is ${shares[name].toFixed(1)}%, above its advisory ${band.min}-${band.max}% band`);
    }
  }
  if(unclassified>0)warnings.push(`${unclassified.toFixed(1)}s of visual runtime has no source-mix classification`);
  return {strategyId,totalSeconds:total,seconds,shares,bands,provenance,warnings,status:warnings.length?"warning":"within-targets"};
}

export function chooseVisualFill(candidates = [], {history = [], maxConsecutiveHeavy = null} = {}) {
  const resolvedMaxHeavy = Number(maxConsecutiveHeavy ?? loadVisualFillPolicy().visualFillPriority.maxConsecutiveHeavy);
  if (!Number.isInteger(resolvedMaxHeavy) || resolvedMaxHeavy < 1) throw new Error("visual fill requires the resolved maxConsecutiveHeavy policy");
  const eligible = (Array.isArray(candidates) ? candidates : []).filter(row => row && row.eligible !== false && !isAtmosphereLayer(row.treatmentId));
  const ranked = eligible.map((row, index) => ({row, index, fill: classifyVisualFill(row)}))
    .sort((a, b) => FILL_RANK.get(a.fill) - FILL_RANK.get(b.fill) ||
      Number(b.row.mediaType === "video" || b.row.actualMedia?.kind === "video") - Number(a.row.mediaType === "video" || a.row.actualMedia?.kind === "video") ||
      number(b.row.contentMatchScore) - number(a.row.contentMatchScore) || a.index - b.index);
  const prior = Array.isArray(history) ? history : [];
  const lastTreatment = repeatableTreatmentId(prior.at(-1)?.treatmentId || prior.at(-1)?.selected?.treatmentId);
  const consecutiveHeavy = prior.slice().reverse().findIndex(row => row?.heavy !== true && !row?.selected?.heavy);
  const heavyRun = consecutiveHeavy < 0 ? prior.length : consecutiveHeavy;
  const maxHeavy = resolvedMaxHeavy;
  const allowed = ranked.filter(({row}) => {
    const id = repeatableTreatmentId(row.treatmentId);
    if (id && id === lastTreatment) return false;
    return row.heavy !== true || heavyRun < maxHeavy;
  });
  const selected = allowed[0] || null;
  return selected ? {...selected.row, fillRung: selected.fill, noveltyRotation: true} : null;
}

function share(count, total) { return total ? count / total : 0; }
/** S18 shared census check for legacy plans and pool-first terminal selections. */
export function validateVisualFillPriority({allocations = [], policy = {}, alternativesByAllocation = {}, profile = {}, sourcingMixBands = null} = {}) {
  const rows = [...(Array.isArray(allocations) ? allocations : [])]
    .filter(row => row?.lane === "visual-primary" || !row?.lane)
    .sort((a, b) => number(a.timelineStartSec) - number(b.timelineStartSec) || clean(a.allocationId).localeCompare(clean(b.allocationId)));
  const targets = resolveVisualMixTargets(policy, profile);
  const maxCardShare = targets.maxEvidenceCardShare;
  const maxConsecutiveHeavy = number(policy.visualFillPriority?.maxConsecutiveHeavy);
  if (!Number.isFinite(maxConsecutiveHeavy) || maxConsecutiveHeavy < 1) throw new Error("resolved media review policy is missing maxConsecutiveHeavy");
  const counts = {"real-footage": 0, "reviewed-still": 0, "catalog-treatment": 0, "generated-illustration": 0, "evidence-card": 0};
  const violations = [];
  const warnings = [];
  let cardRun = 0;
  let heavyRun = 0;
  let priorTreatment = "";
  for (const row of rows) {
    const fill = classifyVisualFill(row);
    if (FILL_RANK.has(clean(row.fillRung)) && clean(row.fillRung) !== fill) violations.push(`${row.allocationId || row.beatId}: declared fillRung ${row.fillRung} conflicts with selected media/outcome ${fill}`);
    counts[fill] = (counts[fill] || 0) + 1;
    const id = repeatableTreatmentId(row.treatmentId || row.evidenceCardSpec?.treatmentId);
    if (fill === "evidence-card") {
      cardRun += 1;
      if (cardRun > 1) violations.push(`${row.allocationId || row.beatId}: evidence cards cannot be consecutive`);
    } else cardRun = 0;
    if (id && id === priorTreatment) violations.push(`${row.allocationId || row.beatId}: fill treatment ${id} repeats on adjacent beats`);
    priorTreatment = id;
    if (row.heavy === true) heavyRun += 1;
    else if (fill === "catalog-treatment" && row.heavy !== false) heavyRun += 1;
    else heavyRun = 0;
    if (heavyRun > maxConsecutiveHeavy) violations.push(`${row.allocationId || row.beatId}: maxConsecutiveHeavy ${maxConsecutiveHeavy} exceeded`);
    const currentRank = FILL_RANK.get(fill);
    for (const alternative of alternativesByAllocation[row.allocationId] || []) {
      const better = classifyVisualFill(alternative);
      if (FILL_RANK.get(better) < currentRank && alternative.reviewed !== false && alternative.eligible !== false) {
        violations.push(`${row.allocationId || row.beatId}: selected ${fill} while higher-priority ${better} was reviewed and available`);
        break;
      }
    }
  }
  const total = rows.length;
  const shares = Object.fromEntries(Object.entries(counts).map(([key, count]) => [key, share(count, total)]));
  const realShare = shares["real-footage"] + shares["reviewed-still"];
  const enforceLocked = Boolean(targets.capabilityFloors);
  const reportMix = (key, actual, target, below) => {
    if (below ? actual + 1e-9 < target : actual - 1e-9 > target) {
      if (enforceLocked) violations.push(`VISUAL_MIX_TARGET_MISSED ${key} actual ${actual} target ${target}`);
      else warnings.push({minimumRealVisualShare:"real footage and reviewed stills are below the configured target mix",minimumMovingFootageShare:"moving footage is below the configured target share",maximumDesignedShare:"catalog treatments exceed the configured target mix",maximumGeneratedShare:"generated illustrations exceed the configured target mix"}[key]);
    }
  };
  reportMix("minimumRealVisualShare",realShare,targets.minimumRealVisualShare,true);
  const sourcingContract = sourcingMixBands || loadSourcingMixBands();
  if (!Object.hasOwn(sourcingContract, "strategyId") || !sourcingContract.provenance?.source)
    throw new Error("S18 visual validator requires the resolved domain sourcing contract with provenance");
  const designedBand = sourcingContract.bands?.mapsDiagramsDocumentsAndMotionGraphics;
  const maximumDesignedShare = enforceLocked ? targets.maximumDesignedShare : Number.isFinite(Number(designedBand?.max))
    ? Number(designedBand.max) / 100
    : targets.maximumDesignedShare;
  reportMix("maximumDesignedShare",shares["catalog-treatment"],maximumDesignedShare,false);
  reportMix("maximumGeneratedShare",shares["generated-illustration"],targets.maximumGeneratedShare,false);
  reportMix("minimumMovingFootageShare",shares["real-footage"],targets.minimumMovingFootageShare,true);
  const maximumCards = Math.floor(total * maxCardShare + 1e-9);
  if (counts["evidence-card"] > maximumCards) violations.push(`plain evidence cards ${counts["evidence-card"]} exceed episode cap ${maximumCards}/${total} (${maxCardShare})`);
  return {status: violations.length ? "blocked" : warnings.length ? "warning" : "within-targets", counts, shares, maximumCards, targets, targetProvenance:targets.provenance,
    sourcingBandProvenance:sourcingContract.provenance||null, violations, warnings};
}
