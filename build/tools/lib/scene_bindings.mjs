// SCENE BINDINGS (2026-08-06). Resolves the structured data a beat can offer to the scene router.
// Deliberately the ONLY place that knows the shape of episode-specific files, so lib/scene_router.mjs
// stays pure: the router scores whatever it is handed and never reads a file with an episode in it.
//
// THE RULE THIS FILE ENFORCES: a binding is present only when the data is REALLY there. An absent,
// blank, or unparseable value must come back undefined so the kind requiring it is ineligible.
// Never substitute a placeholder to make a scene fit -- a scene rendered from invented data is worse
// than the gradient text card it replaced, because it looks authoritative.
//
// WHAT THE SCRIPT STAGE DOES NOT YET PROVIDE (measured 2026-08-06 against scripts/<EPxxx>/):
//   beats.json  = {id, narration, approxDurationSec, visualAnchors, queryFamilies, sourceIds}
//   sources.json = flat citation list {id, url, title, accessedAt}
// Neither carries structured claims -- no dated events, places, quotes, regional values or process
// chains. So timeline / map-* / quote-card / share-donut / comparison-bars / supply-chain-flow /
// process-steps cannot bind for any episode authored under the current contract, no matter how good
// the router is. The optional `claims` block read below is the forward path (see
// SCRIPT_RESEARCH_CONTRACT.md); until a script emits it, those kinds stay correctly ineligible and
// the deficit is recorded rather than papered over.
import fs from "node:fs";
import path from "node:path";
import { readEpisodeItemStructure } from "./item_structure.mjs";

const str = (value) => (typeof value === "string" && value.trim() ? value.trim() : undefined);
const num = (value) => (Number.isFinite(Number(value)) && value !== null && value !== "" ? Number(value) : undefined);
const arr = (value, min = 1) => (Array.isArray(value) && value.length >= min ? value : undefined);

function readJson(file) {
  if (!fs.existsSync(file)) return null;
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch { return null; }   // unparseable == absent; the caller's kinds go ineligible, which is correct
}

/** Resolve a storyboard beat to its structural item, never from beat-id spelling. */
export function itemForBeat(beat, items, structure) {
  const scriptBeatId = typeof beat === "string" ? beat : beat?.scriptBeatId;
  const structural = structure?.byBeatId?.get(scriptBeatId);
  if (!structural) return undefined;
  return items.find((item) => item.n === structural.n);
}

/** Exact foreign-key resolution; storyboard ids are deliberately opaque. */
export function scriptBeatForStoryboardBeat(beat, context) {
  const scriptBeatId = str(beat?.scriptBeatId);
  const scriptBeat = scriptBeatId ? context?.beatsById?.get(scriptBeatId) : undefined;
  if (!scriptBeat) throw new Error(`scene bindings: storyboard beat ${JSON.stringify(beat?.id)} has missing or unknown scriptBeatId`);
  return scriptBeat;
}

// The announce window. data.mjs ITEMS carries a real `announce` timestamp, so this is measured
// against actual episode timing rather than inferred from a shot-number convention. The window is
// deliberately tight and slightly asymmetric: a rank reveal may sit a beat early (the card can lead
// the line) but must not trail it, because a late rank card reads as a correction.
const ANNOUNCE_LEAD_SEC = 1.5;
const ANNOUNCE_TRAIL_SEC = 3.0;
function isAnnounceBeat(beat, item) {
  if (!item || item.n >= 100) return false;             // bonus picks are not part of the countdown
  const announce = num(item.announce);
  const start = num(beat?.timelineStartSec ?? beat?.media?.timelineStartSec);
  if (announce === undefined || start === undefined) return false;
  return start >= announce - ANNOUNCE_LEAD_SEC && start <= announce + ANNOUNCE_TRAIL_SEC;
}

/**
 * Build the episode-wide context the per-beat extractor needs. Loaded once per run: ITEMS and the
 * ownership edge list are episode-global, and re-deriving them per beat would be 193x the work for
 * an identical answer.
 */
export function loadBindingContext({ root, episode, items }) {
  const scriptDir = path.join(root, "scripts", episode);
  const beatsDoc = readJson(path.join(scriptDir, "beats.json"));
  const sourcesDoc = readJson(path.join(scriptDir, "sources.json"));
  const geo = readJson(path.join(root, "build", "task_cache", "geocode.json")) || {};

  const beats = Array.isArray(beatsDoc) ? beatsDoc : (beatsDoc?.beats || []);
  let structure;
  try { structure = readEpisodeItemStructure({ root, beats, source: `scripts/${episode}/beats.json` }); }
  catch (error) { throw new Error(`scene bindings: ${error.message}`); }
  const citations = new Map();
  for (const source of sourcesDoc?.sources || []) {
    const id = str(source?.id);
    if (id) citations.set(id, { id, url: str(source.url), title: str(source.title) });
  }

  // Ownership edges are derived from ITEMS, which is the only place brand->parent actually lives.
  // Built once, and only counted as bindable when there are genuinely multiple parents: a "graph"
  // where every brand shares one owner is a list, and should route somewhere else.
  const edges = [];
  const parents = new Set();
  for (const item of items) {
    const brand = str(item.name);
    const parent = str(item.org);
    if (!brand || !parent) continue;
    edges.push({ from: brand, to: parent, detail: str(item.orgDetail) });
    parents.add(parent);
  }
  const nodes = [...new Set([...edges.map((e) => e.from), ...parents])];

  return { beats, beatsById: new Map(beats.map(beat => [beat.id, beat])), structure, citations, geo, ownership: { nodes, edges, parentCount: parents.size }, items };
}

/**
 * Resolve every binding key the scene kinds can consume, for one beat.
 *
 * @param {object} options
 * @param {object} options.beat        storyboard beat
 * @param {object} options.context     result of loadBindingContext()
 * @param {object} [options.brandAssets] map of brand name -> resolved logo asset (logo-dev/brandfetch)
 * @returns {object} bindings, with absent values left undefined
 */
export function bindingsForBeat({ beat, context, brandAssets = {} }) {
  const scriptBeat = scriptBeatForStoryboardBeat(beat, context);
  const item = itemForBeat(beat, context.items, context.structure);
  // Forward-compatible: the script contract will emit `claims` per beat. Absent today, so every
  // kind that depends on it stays ineligible and says so.
  const claims = scriptBeat?.claims || {};

  const citation = (() => {
    const ids = arr(scriptBeat?.sourceIds);
    if (!ids) return undefined;
    const hit = ids.map((id) => context.citations.get(id)).find(Boolean);
    return hit ? (hit.title || hit.url) : undefined;
  })();

  const brands = (() => {
    const named = arr(claims.brands) || (item ? [str(item.name), str(item.org)].filter(Boolean) : undefined);
    if (!named || named.length < 3) return undefined;
    return named;
  })();

  return {
    // -- quantitative -------------------------------------------------------------------------
    // `rank` binds ONLY on the item's announce beat. Availability is not appropriateness: every beat
    // inside item 9's segment can see item 9's rank, but re-showing "Number 9" 54s into the segment
    // is a repeat of a reveal the viewer already had. Measured on the first full episode before this gate existed --
    // 27 of 31 designed beats routed to rank-card, including item09_shot012 at announce+53.9s.
    rank: isAnnounceBeat(beat, item) ? num(item.n) : undefined,
    name: str(item?.name),
    subtitle: str(item?.sub),
    value: num(claims.stat?.value ?? item?.stat?.value),
    label: str(claims.stat?.label ?? item?.stat?.label),
    source: citation,
    series: arr(claims.series, 2),
    parts: arr(claims.parts, 2),
    sumsToWhole: claims.parts ? claims.partsSumToWhole === true : undefined,

    // -- relational ---------------------------------------------------------------------------
    // Only bindable when more than one parent exists; a single-owner "graph" is a list.
    nodes: context.ownership.parentCount > 1 ? arr(context.ownership.nodes, 3) : undefined,
    edges: context.ownership.parentCount > 1 ? arr(context.ownership.edges, 2) : undefined,
    stages: arr(claims.processChain, 3),

    // -- sequential ---------------------------------------------------------------------------
    events: arr(claims.datedEvents, 3),
    steps: arr(claims.processSteps, 3),

    // -- geographic ---------------------------------------------------------------------------
    place: str(claims.place),
    coords: context.geo[str(claims.place)] || undefined,
    from: context.geo[str(claims.from)] || undefined,
    to: context.geo[str(claims.to)] || undefined,
    regions: arr(claims.regionalData, 3),
    points: arr(claims.geoPoints, 1),

    // -- identity -----------------------------------------------------------------------------
    brands,
    assets: brands?.every((b) => brandAssets[b]) ? brands.map((b) => brandAssets[b]) : undefined,
    image: str(beat?.media?.file),
    region: claims.labelRegion,
    calloutText: str(claims.callout ?? item?.store),

    // -- editorial ----------------------------------------------------------------------------
    quote: str(claims.quote),
    attribution: str(claims.attribution),
    cardHeadline: str(beat?.media?.cardHeadline),
    cardClaim: str(beat?.media?.cardClaim),
    evidenceCard: beat?.media?.sourceType === "evidence-card" ? beat.media.evidenceCardSpec : undefined,
    evidenceClaimText: beat?.media?.sourceType === "evidence-card" ? str(beat.media.evidenceCardSpec?.claimText || beat.media.cardClaim) : undefined,
    evidenceSourceName: beat?.media?.sourceType === "evidence-card" ? str(beat.media.evidenceSource?.name || beat.media.evidenceCardSpec?.source?.name) : undefined,
  };
}
