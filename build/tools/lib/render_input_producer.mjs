// RENDER-INPUT PRODUCER — deterministic bridge from locked state to the Slice-C schema.
// This module is deliberately pure: the gated CLI owns filesystem and stage authority; this file
// only projects already-resolved authoritative inputs and refuses every missing ownership source.
import { buildRenderInput, validateRenderInput, checkRenderStatTraceability, RenderInputError } from "./render_input.mjs";
import { readItemStructure } from "./item_structure.mjs";
import { resolveItemTimestamps } from "./timestamp_resolver.mjs";

export class RenderInputProducerError extends Error {}

const own = (object, key) => Object.prototype.hasOwnProperty.call(object || {}, key);
const fail = (message) => { throw new RenderInputProducerError(message); };

function editorialIndex(scenes) {
  if (!Array.isArray(scenes)) fail("storyboardFinal.editorialScenes[] is missing — locked storyboard editorial decisions are required; the producer may not fill them");
  const globals = new Map(), items = new Map(), chapters = [];
  for (const scene of scenes) {
    if (scene?.kind === "global") globals.set(scene.slot, scene);
    else if (scene?.kind === "item") items.set(scene.itemNumber, scene);
    else if (scene?.kind === "chapter") chapters.push(scene);
  }
  return { globals, items, chapters };
}

function assetFor(manifest, storyboard, scriptBeatId, n) {
  const visualBeats = Array.isArray(storyboard?.beats) ? storyboard.beats : [];
  const visualBeat = visualBeats.find((beat) => beat?.scriptBeatId === scriptBeatId);
  if (!visualBeat?.id || !visualBeat?.media?.file) fail(`ITEMS[${n}].img: locked storyboard has no primary visual beat/file for script anchor beat "${scriptBeatId}"`);
  const assets = Array.isArray(manifest?.assets) ? manifest.assets : [];
  const found = assets.find((asset) => asset?.beatId === visualBeat.id);
  if (!found?.file) fail(`ITEMS[${n}].img: accepted media selection has no asset for locked visual beat "${visualBeat.id}" (script anchor "${scriptBeatId}") — expected mediaSelections.assets[].beatId/file`);
  if (String(found.file) !== String(visualBeat.media.file)) fail(`ITEMS[${n}].img: accepted media selection file disagrees with locked storyboard visual beat "${visualBeat.id}" — manifest=${JSON.stringify(found.file)} storyboard=${JSON.stringify(visualBeat.media.file)}`);
  return String(found.file).replaceAll("\\", "/");
}

function itemUpstream({ entitiesByBeat, item, n }) {
  const entity = entitiesByBeat.get(item.anchorBeatId);
  if (!entity) fail(`ITEMS[${n}]: authoritative entity manifest has no row for script anchor beat "${item.anchorBeatId}" — cue/timing and the ordinary-production name must come from lib/entity_manifest.mjs, never fallback prose`);
  if (typeof entity.subject !== "string" || !entity.subject.trim()) fail(`ITEMS[${n}].name: entity manifest row "${item.anchorBeatId}" has no subject`);
  if (typeof entity.cue !== "string" || !entity.cue.trim()) fail(`ITEMS[${n}].cue: entity manifest row "${item.anchorBeatId}" has no transcript-aligned cue`);
  if (!Number.isFinite(entity.startSec)) fail(`ITEMS[${n}].announce: entity manifest row "${item.anchorBeatId}" has no finite transcript-aligned startSec`);
  return entity;
}

function itemNameIndex({ authority, episode, structure }) {
  if (authority == null) return null;
  if (authority?.kind !== "build1-qualification-fixture-manifest" || authority?.canonicalEpisode !== episode || !Array.isArray(authority?.rows)) {
    fail("ITEMS.name: qualification item-name authority is malformed, foreign, or outside the exact canonical episode");
  }
  const expected = new Set(structure.items.map(item => item.n));
  const names = new Map();
  for (const row of authority.rows) {
    const n = Number(row?.n), name = typeof row?.name === "string" ? row.name.trim() : "";
    if (!Number.isInteger(n) || !expected.has(n) || !name) fail("ITEMS.name: qualification item-name authority contains an unknown item or empty display name");
    if (names.has(n)) fail(`ITEMS[${n}].name: qualification item-name authority contains a duplicate item`);
    names.set(n, name);
  }
  if (names.size !== expected.size || [...expected].some(n => !names.has(n))) {
    fail("ITEMS.name: qualification item-name authority does not cover the exact structural item set");
  }
  return names;
}

function creativeField({ row, scene, n, key }) {
  if (!scene?.copy || !own(scene.copy, key))
    fail(`ITEMS[${n}].${key}: missing locked storyboard editorialScenes[] item decision — contract classifies this field CREATIVE_AUTHORED (${row.source}) and the producer has no authority to choose it`);
  return scene.copy[key];
}

// ITEMS[].end is a structural boundary, not an editorial placement.  The canonical script/entity
// pair owns section starts: entities preserve authored beat order and provide transcript-aligned
// startSec values.  A final ranked item may be followed by a non-item section (recap/outro), so it
// must seed its end from that following section boundary; duration is only the true final-section
// boundary.  resolveItemTimestamps() then remains the sole owner of item announce resolution and
// replaces every nonfinal item end with the next resolved announce.
function finalItemEndSeed({ structure, scriptBeats, entitiesByBeat, duration }) {
  const finalItem = structure.items.at(-1);
  const finalBeatId = finalItem?.beatIds?.at(-1);
  const finalBeatIndex = scriptBeats.findIndex((beat) => beat?.id === finalBeatId);
  if (finalBeatIndex < 0)
    fail(`ITEMS[${finalItem?.n ?? "?"}].end: final structural item has no canonical script beat boundary`);
  for (const beat of scriptBeats.slice(finalBeatIndex + 1)) {
    const boundary = entitiesByBeat.get(beat?.id);
    if (!boundary)
      fail(`FIELD OWNERSHIP BLOCKER: final item following-section boundary (script beat "${beat?.id ?? "?"}" has no canonical entity owner)`);
    if (!Number.isFinite(boundary.startSec))
      fail(`FIELD OWNERSHIP BLOCKER: final item following-section boundary (entity "${beat.id}" has no finite transcript-aligned startSec)`);
    return boundary.startSec;
  }
  return duration;
}

function specialFrom({ slots, globals }) {
  const out = {};
  for (const [slot, spec] of Object.entries(slots)) {
    const scene = globals.get(slot);
    if (!scene) {
      if (spec.required) fail(`SPECIAL.${slot}: missing locked storyboard editorialScenes[] global slot — contract marks it required and the producer may not write its copy or placement`);
      continue;
    }
    if (spec.list) out[slot] = scene.entries;
    else out[slot] = { copy: scene.copy, placement: scene.placement };
  }
  return out;
}

/**
 * Produce one typed render input from resolved, authoritative source objects. `sources` is the
 * already-digested REQUIRED_SOURCE_KINDS map supplied by the thin CLI; no runtime metadata enters.
 */
export function produceRenderInput({ episode, contract, policy, sources, storyboardFinal, storyboardCompiled, scriptBeats, entities, mediaSelections, transcriptWords, corpus = "", itemNameAuthority = null }) {
  if (!storyboardFinal || !Number.isFinite(storyboardFinal.durationSec)) fail("DURATION: storyboardFinal.durationSec is missing or non-finite");
  if (!Array.isArray(storyboardCompiled?.mediaRows)) fail("LOCKED_MEDIA_PATHS: storyboardCompiled.mediaRows[] is missing — compiled locked order is authoritative");
  const lockedMediaPaths = storyboardCompiled.mediaRows.map((row, i) => {
    if (!row?.file) fail(`LOCKED_MEDIA_PATHS[${i}]: storyboardCompiled.mediaRows[${i}].file is missing`);
    return String(row.file).replaceAll("\\", "/");
  });
  const structure = readItemStructure({ beats: scriptBeats, source: `scripts/${episode}/beats.json` });
  const editorial = editorialIndex(storyboardFinal.editorialScenes);
  const entitiesByBeat = new Map((entities || []).map((entity) => [entity.section, entity]));
  const qualifiedItemNames = itemNameIndex({ authority: itemNameAuthority, episode, structure });
  const itemRows = [];

  for (const item of structure.items) {
    const n = item.n, scene = editorial.items.get(n), entity = itemUpstream({ entitiesByBeat, item, n });
    const base = { n, cue: entity.cue, announce: entity.startSec, name: qualifiedItemNames?.get(n) || entity.subject, img: assetFor(mediaSelections, storyboardFinal, item.anchorBeatId, n) };
    if (contract.groups.items.itemGroup) base.itemGroup = item.itemGroup;
    if (contract.groups.items.displayRank) base.displayRank = item.displayRank;
    for (const [key, row] of Object.entries(contract.groups.items)) {
      if (own(base, key)) continue;
      if (row.category === "CREATIVE_AUTHORED") {
        if (row.renderRequired || own(scene?.copy, key)) base[key] = creativeField({ row, scene, n, key });
      }
      else if (key === "end" && row.category === "DETERMINISTIC_DERIVATION") continue;
      else if (row.category === "LEGACY_COMPATIBILITY_ONLY" && row.emitFixed !== undefined) base[key] = row.emitFixed;
      else if (row.renderRequired) fail(`ITEMS[${n}].${key}: no deterministic resolver is declared for required ${row.category} field (${row.source || "no source"})`);
    }
    itemRows.push(base);
  }
  const finalEnd = finalItemEndSeed({ structure, scriptBeats, entitiesByBeat, duration: storyboardFinal.durationSec });
  const timedItems = resolveItemTimestamps({ items: itemRows.map((item, index) => ({ ...item, end: index + 1 === itemRows.length ? finalEnd : null })), words: transcriptWords });
  for (const item of timedItems) delete item.matchedWords;

  const chapters = editorial.chapters.map((chapter, i) => {
    const membership = chapter.memberItemNumbers;
    if (!Array.isArray(membership)) fail(`CHAPTERS[${i}].membership: chapter "${chapter.id ?? "?"}" lacks authored memberItemNumbers[]`);
    const first = membership.length ? timedItems.find((item) => item.n === membership[0]) : null;
    if (membership.length && !first) fail(`CHAPTERS[${i}].start: chapter "${chapter.id}" first member ${membership[0]} is not a structural item`);
    return { id: chapter.id, membership, start: i === 0 ? 0 : first ? first.announce : 0, end: 0 };
  });
  if (!chapters.length) fail("CHAPTERS: locked storyboard editorialScenes[] declares no chapter decisions");
  for (let i = 0; i < chapters.length; i++) chapters[i].end = i + 1 < chapters.length ? chapters[i + 1].start : storyboardFinal.durationSec;

  const special = specialFrom({ slots: contract.slots, globals: editorial.globals });
  const recapWindow = special.recapWindow?.placement;
  if (!recapWindow || !Number.isFinite(recapWindow.start) || !Number.isFinite(recapWindow.end)) fail("RECAP.t: locked storyboard recapWindow placement is missing — the stagger has no authored window");
  const span = recapWindow.end - recapWindow.start;
  const recap = timedItems.map((item, index) => ({ img: item.img, name: item.name, t: recapWindow.start + (span * index / timedItems.length) }));
  const doc = buildRenderInput({ episode, contract, sources, duration: storyboardFinal.durationSec, lockedMediaPaths, chapters, items: timedItems, recap, special });
  const errors = [...validateRenderInput({ doc, contract, policy }), ...checkRenderStatTraceability({ doc, contract, corpus })];
  if (errors.length) fail(`render_input production refused ${errors.length} violation(s):\n${errors.map((error) => `  - ${error}`).join("\n")}`);
  return doc;
}
