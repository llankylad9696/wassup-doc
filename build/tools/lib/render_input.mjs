// RENDER INPUT — the typed, renderer-neutral artifact that replaces the hand-authored build/data.mjs
// as source of truth (Phase 3.0 slice C).
//
// WHAT THIS IS. One episode's complete, already-decided render state: the authored editorial package
// carried down from the LOCKED storyboard, the resolved transcript-bound timing, the accepted media
// bindings, and the measured geometry those bindings produced. Downstream, exactly one consumer is
// allowed to reshape it — the compatibility serializer (slice E), which projects it into the six
// legacy build/data.mjs exports and decides nothing.
//
// WHAT THIS IS NOT. It is NOT the canonical IR. ClaimGraph / BeatGraph / MediaIntentGraph /
// EditGraph / RenderPlan are the intended long-term direction and are explicitly out of scope for
// Phase 3.0 (AFTER_AUTONOMY_V1.md's deferred-scope gate). This artifact is deliberately narrow: it
// carries exactly what current downstream compatibility requires and must not be grown toward an IR
// on the way past. Every field below exists because a named consumer reads it today.
//
// WHY IT EXECUTES THE OWNERSHIP CONTRACT. Every field name, transport shape and required/optional
// split is READ from build/config/legacy_data_contract.json. Nothing legacy is enumerated here, for
// the same reason lib/editorial_scenes.mjs enumerates nothing: a prose list drifts from code, a
// contract the validator executes cannot. The two validators also share one reading of a card's copy
// and placement rules (makeCardCheckers), so the authoring gate and this gate cannot diverge.
//
// THE FOUR CATEGORY RULES, ENFORCED HERE AND NOT RESTATED ANYWHERE ELSE:
//   EXISTING_UPSTREAM         must arrive from its authoritative upstream artifact. Absent and
//                             required => FAIL. Never re-authored, never defaulted.
//   CREATIVE_AUTHORED         must already exist in the locked storyboard's editorial layer. Absent
//                             => FAIL. This module never writes prose, never picks a chapter, never
//                             invents placement. "Deterministic summarization is still invention if
//                             no approved rule selected the words." (Sol, 2026-08-09.)
//   DETERMINISTIC_DERIVATION  computed mechanically by the producer from named authoritative
//                             dependencies. Validated for shape and internal consistency here.
//   LEGACY_COMPATIBILITY_ONLY emitted as the fixed legacy shape the contract declares (emitFixed),
//                             or omitted. Never given invented content.
//
// IDENTITY. renderInputIdentity() binds ONLY material inputs — the episode, the ownership policy in
// force, the sha256 of every authoritative source artifact, and the decided payload itself. It
// deliberately excludes timestamps, run ids, producing agent, absolute paths, journal state and cost,
// so a rerun that changed nothing material produces a byte-identical identity and an unchanged
// data.mjs. That is the repo's standing derived-state rule, not a new framework: identity is computed
// with the same hashJson primitive lib/selection_identity.mjs uses.
import fs from "node:fs";
import path from "node:path";
import {renameWithRetry} from "./files.mjs";
import { hashJson } from "./batch_hash.mjs";
import {validate as validateJsonSchema} from "./schema_check.mjs";
import {
  ContractError, loadEditorialContract, makeCardCheckers, hasSubstance,
  corpusDigits, untraceableStatTokens,
} from "./editorial_scenes.mjs";

export const RENDER_INPUT_SCHEMA_VERSION = 1;
export const RENDER_INPUT_KIND = "render-input";

// Transport types a legacy row may declare. A row whose renderShape is missing or unknown is a
// contract error, not a value this module guesses at.
export const RENDER_SHAPES = new Set(["number", "text", "boolean", "path", "list", "stat"]);

// Timing equality tolerance, shared with the editorial placement checks. Chapter boundaries are
// derived from resolved transcript-bound announce times, so exact float equality is the wrong test.
export const CONTINUITY_SEC = 0.05;

/** Validate and freeze the P-mode input consumed by graph-native chapter composition. */
export function buildPModeRenderInput(value,{schemaPath=path.join(process.cwd(),"build/schemas/PChapterInputV1.schema.json")}={}){
  const errors=[];
  let schema;try{schema=JSON.parse(fs.readFileSync(schemaPath,"utf8"));}catch(error){throw new RenderInputError(`PChapterInputV1 schema unavailable: ${error.message}`);}
  errors.push(...validateJsonSchema(value,schema));
  if(value?.presentationEndMs<=value?.presentationStartMs)errors.push("presentation interval must be positive");
  if(value?.spokenEndMs<value?.spokenStartMs)errors.push("spoken interval is reversed");
  for(const asset of value?.assets||[]){
    const ext=path.extname(asset.path||"").toLowerCase();
    if(asset.assetKind==="image"&&[".mp4",".mov",".mkv",".webm",".json"].includes(ext))errors.push(`asset ${asset.assetId} cannot be dispatched as image from ${ext}`);
    if(asset.assetKind==="video"&&! [".mp4",".mov",".mkv",".webm"].includes(ext))errors.push(`video asset ${asset.assetId} has a non-video extension`);
    if(!["video","image","data","designed","audio"].includes(asset.assetKind))errors.push(`asset ${asset.assetId} has unknown assetKind`);
  }
  if(errors.length)throw new RenderInputError(`P-mode render input refused: ${errors.join("; ")}`);
  return structuredClone(value);
}

/**
 * The authoritative artifacts a render input is an answer to. Each is a real upstream artifact this
 * phase already depends on; the producer (slice D) resolves the paths and supplies the digests.
 *
 * This list is the module's own schema, not a second copy of the field-ownership matrix: it names
 * WHICH artifacts must be pinned, while legacy_data_contract.json still owns which field comes from
 * which of them. Binding all of them — not merely the ones a given episode happened to read — is
 * what makes "same material inputs => same identity" checkable rather than asserted.
 */
export const REQUIRED_SOURCE_KINDS = [
  "legacyDataContract",   // the ownership policy itself: loosening a row must invalidate the output
  "storyboardFinal",      // locked storyboard: durationSec, beats, editorialScenes[]
  "storyboardCompiled",   // compiled media rows: the locked media path order
  "transcript",           // canonical transcript: what announce times are snapped to
  "scriptPackage",        // scripts/<EP> beats/entities/sources: names, cues, org, claims
  "mediaSelections",      // accepted selections / history manifest: which asset serves which beat
  "mediaGeometry",        // measured geometry + luminance: needsPlate and fit decisions
];

const SHA256_RE = /^[0-9a-f]{64}$/;
const EPISODE_RE = /^EP\d{3}$/;

/** A render input that cannot be trusted. Callers die() on it; they never collect it as content. */
export class RenderInputError extends Error {}

/**
 * Recursive key-sorted projection. Arrays keep their order, because for every ordered field in this
 * artifact (locked media paths, chapters, items, recap rows) the ORDER IS PART OF THE VALUE —
 * compile_storyboard.mjs:44-46 compares locked media element by element, and chapter order is the
 * concat order. Object key order, by contrast, is an artifact of how the producer happened to build
 * the object and must never move the identity.
 */
export function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] === undefined) continue;
      out[key] = canonicalize(value[key]);
    }
    return out;
  }
  return value;
}

/**
 * Read the field-ownership contract as the RENDER side needs it. Reuses loadEditorialContract for
 * the authored half so the global-slot catalog and the authorable-item set have exactly one reader,
 * then adds the derived/upstream rows the editorial gate has no reason to look at.
 */
export function loadRenderContract(root, contractRel) {
  const editorial = loadEditorialContract(root, contractRel);
  const { rel, contract } = editorial;
  const exports_ = contract.exports || {};

  const groups = {
    chapters: exports_.CHAPTERS?.fields || {},
    // The authorable rows come back from loadEditorialContract with their constraintRef POINTERS
    // already resolved to real envelopes. Overlaying them here means the render side enforces the
    // identical resolved bound the authoring gate did, rather than resolving it a second time.
    items: { ...(exports_.ITEMS?.fields || {}), ...Object.fromEntries(editorial.authorableItems) },
    recap: exports_.RECAP?.fields || {},
  };
  for (const [name, fields] of Object.entries(groups)) {
    if (!Object.keys(fields).length) throw new ContractError(`${rel} declares no fields for the ${name} export — the render-input validator refuses to validate against an empty contract`);
    for (const [key, row] of Object.entries(fields)) {
      if (!RENDER_SHAPES.has(row?.renderShape))
        throw new ContractError(`${rel} ${name}.${key} declares no valid renderShape (${[...RENDER_SHAPES].join("|")}) — this validator refuses to guess a transport type it was not told`);
      if (typeof row.renderRequired !== "boolean")
        throw new ContractError(`${rel} ${name}.${key} declares no renderRequired boolean — whether the producer may omit a field is a contract decision, not a validator default`);
    }
  }
  for (const key of ["DURATION", "LOCKED_MEDIA_PATHS"]) {
    const row = exports_[key];
    if (!RENDER_SHAPES.has(row?.renderShape) || typeof row?.renderRequired !== "boolean")
      throw new ContractError(`${rel} ${key} declares no renderShape/renderRequired — the top-level exports are validated by the same contract as the row fields`);
  }

  return { ...editorial, top: { DURATION: exports_.DURATION, LOCKED_MEDIA_PATHS: exports_.LOCKED_MEDIA_PATHS }, groups };
}

/**
 * The behaviour fingerprint of the ownership policy in force — computed from the rules themselves,
 * never a hand-maintained constant (the convention lib/relevance_derivation.mjs established and
 * lib/selection_identity.mjs follows). Editing a `_doc` line invalidates nothing; loosening a row
 * from CREATIVE_AUTHORED to DETERMINISTIC_DERIVATION invalidates every render input that policy
 * produced, which is exactly the change that must not pass silently.
 */
export function ownershipPolicyVersion(contract) {
  const exports_ = contract.contract?.exports || {};
  const rowShape = (row) => row && typeof row === "object" ? {
    category: row.category ?? null,
    source: row.source ?? null,
    inEditorialScenes: row.inEditorialScenes === true,
    editorialShape: row.editorialShape ?? null,
    renderShape: row.renderShape ?? null,
    renderRequired: row.renderRequired === true,
    emitFixed: row.emitFixed ?? null,
    valueMustTraceTo: row.valueMustTraceTo ?? null,
    required: row.required ?? null,
    copy: row.copy ?? null,
    arrayCopy: row.arrayCopy ?? null,
    rowCopy: row.rowCopy ?? null,
    placement: row.placement ?? null,
    list: row.list === true,
  } : null;
  const project = (value) => {
    if (!value || typeof value !== "object") return null;
    const out = rowShape(value);
    if (value.fields) out.fields = Object.fromEntries(Object.entries(value.fields).map(([k, v]) => [k, rowShape(v)]));
    if (value.slots) out.slots = Object.fromEntries(Object.entries(value.slots).map(([k, v]) => [k, rowShape(v)]));
    if (value.recapWindow) out.recapWindow = rowShape(value.recapWindow);
    return out;
  };
  return hashJson(canonicalize({
    schema: RENDER_INPUT_SCHEMA_VERSION,
    contractSchemaVersion: contract.contract?.schemaVersion ?? null,
    exports: Object.fromEntries(Object.entries(exports_).map(([k, v]) => [k, project(v)])),
  })).slice(0, 24);
}

/**
 * The MATERIAL payload — the whitelist that decides identity.
 *
 * A whitelist rather than a blacklist, deliberately: a producer that later starts stamping a run id,
 * a cost figure or a wall-clock time into the document cannot leak it into identity by accident,
 * because anything not named here is simply not hashed. That is the only construction under which
 * "runtime noise mutates, identity unchanged" is a property rather than a hope.
 */
export function materialPayload(doc) {
  return canonicalize({
    schemaVersion: doc.schemaVersion,
    kind: doc.kind,
    episode: doc.episode,
    ownershipPolicy: doc.ownershipPolicy,
    // Sorted by kind: which artifacts were read is material, the order the producer digested them is not.
    sources: Object.fromEntries(Object.entries(doc.sources || {}).map(([kind, s]) => [kind, s?.sha256 ?? null])),
    duration: doc.duration,
    lockedMediaPaths: doc.lockedMediaPaths,
    chapters: doc.chapters,
    items: doc.items,
    recap: doc.recap,
    special: doc.special,
    ...(Array.isArray(doc.treatments) && doc.treatments.length ? { treatments: doc.treatments } : {}),
  });
}

/** Same material inputs => same identity. Runtime noise is structurally excluded, see materialPayload. */
export const renderInputIdentity = (doc) => hashJson(materialPayload(doc));

const isText = (v) => typeof v === "string" && v.trim().length > 0;
const isNum = (v) => typeof v === "number" && Number.isFinite(v);

/**
 * Validate one field against its contract row. `authored` selects the stricter reading applied to
 * CREATIVE_AUTHORED copy: a derived name may legitimately be two characters ("Bimbo"), but a card's
 * authored line that short is a non-answer, and slice A's presence-is-not-correctness floor is the
 * one that must apply — the same floor, from the same module, so the two cannot drift.
 */
function checkFieldValue({ errs, label, key, row, value, minCopy }) {
  const authored = row.category === "CREATIVE_AUTHORED";
  switch (row.renderShape) {
    case "number":
      if (!isNum(value)) { errs.push(`${label}.${key} must be a finite number (${row.renderShape}, ${row.category})`); break; }
      // TECHNICAL VALIDITY ONLY. An authored value survives to the renderer exactly as authored; a
      // value the channel's own format data says cannot be executed is refused here rather than
      // quietly altered downstream. No envelope is invented where the contract declares none.
      if (row.constraintRange) {
        const [min, max] = row.constraintRange;
        if (value < min || value > max)
          errs.push(`${label}.${key} ${value} is outside the ${min}-${max} envelope declared by ${row.constraintRef} — refused here so the renderer never silently shortens an authored value`);
      }
      break;
    case "boolean":
      if (typeof value !== "boolean") errs.push(`${label}.${key} must be a boolean (${row.category})`);
      break;
    case "text":
      if (authored ? !hasSubstance(value, minCopy) : !isText(value))
        errs.push(`${label}.${key} is missing or placeholder ${authored ? "copy" : "text"} ("${value ?? ""}") — ${row.source || row.category}`);
      break;
    case "path":
      if (!isText(value)) { errs.push(`${label}.${key} must be a non-empty media path (${row.category})`); break; }
      if (value.includes("\\")) errs.push(`${label}.${key} "${value}" uses backslashes — render-input paths are forward-slash relative so the artifact is identical on every platform`);
      if (path.isAbsolute(value)) errs.push(`${label}.${key} "${value}" is an absolute path — an absolute path is machine state, not material identity`);
      break;
    case "list":
      if (!Array.isArray(value)) errs.push(`${label}.${key} must be an array (${row.category})`);
      break;
    case "stat":
      if (!value || typeof value !== "object" || Array.isArray(value)) { errs.push(`${label}.${key} must be an object { value, label, suffix? }`); break; }
      // SPLIT OWNERSHIP, carried through from the authoring gate unchanged: WHETHER to surface a
      // number and how to name it is editorial; the NUMBER itself is a sourced fact.
      // audit_crossref.mjs:80-90 hard-fails a stat value absent from the script or transcript.
      if (value.value === undefined || value.value === null || value.value === "")
        errs.push(`${label}.${key}.value is missing — it must be SELECTED from ${(row.valueMustTraceTo || []).join(" or ") || "the approved evidence"}, never composed`);
      if (!hasSubstance(value.label, minCopy)) errs.push(`${label}.${key}.label is missing or placeholder copy`);
      break;
    default:
      errs.push(`${label}.${key} declares unknown renderShape "${row.renderShape}"`);
  }
}

function checkRow({ errs, label, fields, row: value, minCopy }) {
  for (const [key, spec] of Object.entries(fields)) {
    const present = value !== null && typeof value === "object" && value[key] !== undefined && value[key] !== null;
    if (spec.emitFixed !== undefined) {
      // A LEGACY_COMPATIBILITY_ONLY row with a declared fixed shape: the contract decides its value,
      // not the producer and not the serializer. Anything else is invented content in a field the
      // contract says carries none.
      if (present && JSON.stringify(canonicalize(value[key])) !== JSON.stringify(canonicalize(spec.emitFixed)))
        errs.push(`${label}.${key} must be the fixed legacy shape ${JSON.stringify(spec.emitFixed)} declared by the contract — ${spec.note || "nothing depends on its value, so nothing may invent one"}`);
      continue;
    }
    if (!present) {
      if (spec.renderRequired)
        errs.push(`${label}.${key} is missing — the contract marks it renderRequired (${spec.category}${spec.source ? `, owned by ${spec.source}` : ""}). ${spec.category === "CREATIVE_AUTHORED" ? "It is authored in the locked storyboard's editorialScenes[]; nothing downstream has authority to write it." : "It must be resolved from its authoritative source; a default here would be invention."}`);
      continue;
    }
    checkFieldValue({ errs, label, key, row: spec, value: value[key], minCopy });
  }
  for (const key of Object.keys(value || {}))
    if (!fields[key]) errs.push(`${label}.${key} is not a field the ownership contract declares [${Object.keys(fields).join(", ")}] — the contract decides what this artifact carries`);
}

/**
 * Validate a render input completely. Returns violation strings; the caller fails on any of them.
 * `policy` is the storyboard's editorialScenes policy block — the SAME policy object the lock gate
 * used — so the chapter-id pattern and copy floor cannot be a second, quietly different set here.
 */
export function validateRenderInput({ doc, contract, policy, itemStructureMode = "required" }) {
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) throw new RenderInputError("render input is not an object");
  if (!policy || typeof policy !== "object") throw new ContractError("validateRenderInput requires the storyboard editorialScenes policy block — the chapter-id pattern and copy floor must be the ones the lock gate applied, never a second copy");
  const errs = [];
  const minCopy = Number(policy.copyMinChars ?? 2);
  const chapterIdRe = new RegExp(String(policy.chapterIdPattern || "^ch[0-9]+_[a-z0-9_]+$"));
  const { slots, groups, top } = contract;

  if (doc.schemaVersion !== RENDER_INPUT_SCHEMA_VERSION) errs.push(`schemaVersion must be ${RENDER_INPUT_SCHEMA_VERSION}, got ${JSON.stringify(doc.schemaVersion)}`);
  if (doc.kind !== RENDER_INPUT_KIND) errs.push(`kind must be "${RENDER_INPUT_KIND}"`);
  if (!EPISODE_RE.test(String(doc.episode || "")))
    errs.push(`episode "${doc.episode ?? ""}" is not a resolved episode identity — one episode's render input must never validate as another's`);
  if (doc.ownershipPolicy !== ownershipPolicyVersion(contract))
    errs.push(`ownershipPolicy "${doc.ownershipPolicy ?? ""}" does not match the field-ownership contract in force (${ownershipPolicyVersion(contract)}) — this render input was produced under different ownership rules and must be regenerated, not reused`);

  // PROVENANCE. Every authoritative artifact pinned by content, so a moved input invalidates the
  // output. A missing digest is a fail, never a skipped check.
  for (const kind of REQUIRED_SOURCE_KINDS) {
    const src = doc.sources?.[kind];
    if (!src || typeof src !== "object") { errs.push(`sources.${kind} is missing — a render input that cannot say which ${kind} it was built from cannot be invalidated when that input moves`); continue; }
    if (!isText(src.file)) errs.push(`sources.${kind}.file must name the artifact it digested`);
    else if (src.file.includes("\\") || path.isAbsolute(src.file)) errs.push(`sources.${kind}.file "${src.file}" must be a forward-slash repository-relative path`);
    if (!SHA256_RE.test(String(src.sha256 || ""))) errs.push(`sources.${kind}.sha256 is not a sha256 digest`);
  }
  for (const kind of Object.keys(doc.sources || {}))
    if (!REQUIRED_SOURCE_KINDS.includes(kind)) errs.push(`sources.${kind} is not a declared source kind [${REQUIRED_SOURCE_KINDS.join(", ")}]`);

  // DURATION.
  const duration = doc.duration;
  if (!isNum(duration) || duration <= 0) errs.push(`duration must be a positive number of seconds (${top.DURATION.source})`);

  // LOCKED MEDIA PATHS. Order is part of the value — compile_storyboard.mjs compares element by element.
  if (!Array.isArray(doc.lockedMediaPaths) || !doc.lockedMediaPaths.length) errs.push(`lockedMediaPaths must be a non-empty array in exact locked-storyboard order (${top.LOCKED_MEDIA_PATHS.source})`);
  else doc.lockedMediaPaths.forEach((p, i) => {
    if (!isText(p)) errs.push(`lockedMediaPaths[${i}] must be a non-empty path`);
    else if (p.includes("\\") || path.isAbsolute(p)) errs.push(`lockedMediaPaths[${i}] "${p}" must be a forward-slash repository-relative path`);
  });

  // TREATMENTS. This optional S22 sidecar is carried only when the locked storyboard/compiler
  // supplied typed treatment metadata; legacy data.mjs remains the six-export compatibility view.
  if (doc.treatments !== undefined) {
    if (!Array.isArray(doc.treatments)) errs.push("treatments must be an array when supplied");
    else doc.treatments.forEach((row, i) => {
      const label = `treatments[${i}]`;
      if (!row || typeof row !== "object" || Array.isArray(row)) { errs.push(`${label} must be an object`); return; }
      for (const key of ["allocationId", "treatmentId", "assetClass", "rightsPolicyId", "qaProfileId", "treatmentRationale", "treatmentParamsHash"]) {
        if (row[key] !== undefined && row[key] !== null && typeof row[key] !== "string") errs.push(`${label}.${key} must be a string when supplied`);
      }
      if (row.treatmentParamsHash !== undefined && row.treatmentParamsHash !== null && !/^[a-f0-9]{64}$/i.test(row.treatmentParamsHash)) errs.push(`${label}.treatmentParamsHash must be a sha256 digest`);
      if (row.treatmentParams !== undefined && (!row.treatmentParams || typeof row.treatmentParams !== "object" || Array.isArray(row.treatmentParams))) errs.push(`${label}.treatmentParams must be an object`);
      if (row.treatmentLadder !== undefined) {
        if (!Array.isArray(row.treatmentLadder)) errs.push(`${label}.treatmentLadder must be an array`);
        else row.treatmentLadder.forEach((decision, j) => {
          const dlabel = `${label}.treatmentLadder[${j}]`;
          if (!decision || typeof decision !== "object" || Array.isArray(decision)) { errs.push(`${dlabel} must be an object`); return; }
          if (typeof decision.treatmentId !== "string" || !decision.treatmentId.trim()) errs.push(`${dlabel}.treatmentId must be a non-empty string`);
          if (!["selected", "ineligible", "failed"].includes(decision.status)) errs.push(`${dlabel}.status must be selected|ineligible|failed`);
          if (typeof decision.reason !== "string" || !decision.reason.trim()) errs.push(`${dlabel}.reason must be a non-empty string`);
          if (decision.params !== undefined && (!decision.params || typeof decision.params !== "object" || Array.isArray(decision.params))) errs.push(`${dlabel}.params must be an object when supplied`);
        });
      }
      if (row.precompute !== undefined && (!row.precompute || typeof row.precompute !== "object" || Array.isArray(row.precompute))) errs.push(`${label}.precompute must be an object when supplied`);
    });
  }

  // ITEMS.
  const itemNumbers = [];
  if (!Array.isArray(doc.items) || (!doc.items.length && itemStructureMode !== "optional")) errs.push("items must be a non-empty array unless the active profile allows itemless episodes");
  else doc.items.forEach((item, i) => {
    const label = `items[${i}]`;
    if (!item || typeof item !== "object" || Array.isArray(item)) { errs.push(`${label} must be an object`); return; }
    checkRow({ errs, label, fields: groups.items, row: item, minCopy });
    if (Number.isInteger(item.n)) {
      if (itemNumbers.includes(item.n)) errs.push(`${label}: duplicate item number ${item.n}`);
      itemNumbers.push(item.n);
    } else if (item.n !== undefined) errs.push(`${label}.n must be an integer countdown rank`);
    if (isNum(item.announce) && isNum(item.end) && item.end <= item.announce)
      errs.push(`${label}: end ${item.end}s is not after announce ${item.announce}s — an item window must be positive`);
    if (isNum(item.end) && isNum(duration) && item.end > duration + CONTINUITY_SEC)
      errs.push(`${label}: end ${item.end}s is past the episode duration ${duration}s`);
    // A field the contract declares must FIT INSIDE this item's own window. Keyed off the contract
    // flag, not off a field name, so the tool carries no legacy field list of its own.
    for (const [key, spec] of Object.entries(groups.items)) {
      const bound = spec.constraintWithinItemWindow;
      if (!bound || !isNum(item[key]) || !isNum(item.announce) || !isNum(item.end)) continue;
      const usable = item.end - item.announce - Number(bound.reserveSec || 0);
      if (item[key] > usable)
        errs.push(`${label}.${key} ${item[key]}s does not fit this item's ${(item.end - item.announce).toFixed(2)}s window with the ${bound.reserveSec}s reserve (usable ${usable.toFixed(2)}s) — ${bound.note || "it must be refused upstream rather than shortened at render"}`);
    }
    if (i > 0) {
      const prev = doc.items[i - 1];
      if (isNum(prev?.announce) && isNum(item.announce) && item.announce < prev.announce)
        errs.push(`${label}: announce ${item.announce}s precedes items[${i - 1}]'s ${prev.announce}s — items are carried in timeline order, and slice/concat read that order`);
    }
  });

  // CHAPTERS. Timing is derived, membership is authored, and both are checked: a gap or overlap
  // between chapters is dropped or duplicated footage at concat, not a cosmetic problem.
  const claimed = new Map();
  if (!Array.isArray(doc.chapters) || !doc.chapters.length) errs.push("chapters must be a non-empty array — chapter ids and grouping are authored in editorialScenes[] and carried here");
  else {
    const seenIds = new Set();
    doc.chapters.forEach((ch, i) => {
      const label = `chapters[${i}]`;
      if (!ch || typeof ch !== "object" || Array.isArray(ch)) { errs.push(`${label} must be an object`); return; }
      checkRow({ errs, label, fields: groups.chapters, row: ch, minCopy });
      if (isText(ch.id)) {
        if (!chapterIdRe.test(ch.id)) errs.push(`${label}.id "${ch.id}" must match ${chapterIdRe.source} — the chapter id is also the render slice basename read by slice_episode.mjs and prepare_concat.mjs`);
        if (seenIds.has(ch.id)) errs.push(`${label}.id "${ch.id}" is duplicated`);
        seenIds.add(ch.id);
      }
      if (Array.isArray(ch.membership)) for (const n of ch.membership) {
        if (!Number.isInteger(n)) { errs.push(`${label}.membership entry "${n}" is not an integer item number`); continue; }
        if (claimed.has(n)) errs.push(`${label}: item ${n} is already claimed by "${claimed.get(n)}" — chapter membership is a partition of the items, not an overlap`);
        else claimed.set(n, ch.id);
      }
      if (isNum(ch.start) && isNum(ch.end) && ch.end <= ch.start) errs.push(`${label}: end ${ch.end}s is not after start ${ch.start}s`);
      if (i === 0 && isNum(ch.start) && Math.abs(ch.start) > CONTINUITY_SEC) errs.push(`${label}: the first chapter must start at 0s, not ${ch.start}s — everything before it would never be sliced`);
      if (i > 0) {
        const prev = doc.chapters[i - 1];
        if (isNum(prev?.end) && isNum(ch.start) && Math.abs(ch.start - prev.end) > CONTINUITY_SEC)
          errs.push(`${label}: starts at ${ch.start}s but chapters[${i - 1}] ends at ${prev.end}s — chapters must be contiguous or the gap is footage no slice ever renders`);
      }
    });
    const last = doc.chapters[doc.chapters.length - 1];
    if (isNum(last?.end) && isNum(duration) && Math.abs(last.end - duration) > CONTINUITY_SEC)
      errs.push(`chapters end at ${last.end}s but the episode is ${duration}s — the final chapter must reach the end of the episode`);
  }
  for (const n of itemNumbers) if (!claimed.has(n)) errs.push(`item ${n} belongs to no chapter — chapter membership must cover every item exactly once`);
  for (const [n, id] of claimed) if (!itemNumbers.includes(n)) errs.push(`chapter "${id}" claims item ${n}, which is not an item in this episode`);

  // SPECIAL — the authored global/editorial-card package, checked with the SAME copy/placement
  // reading the lock gate used.
  const { checkCopy, checkPlacement } = makeCardCheckers({
    errs,
    copyOk: (v) => typeof v === "number" ? Number.isFinite(v) : hasSubstance(v, minCopy),
    durationSec: duration,
    continuity: CONTINUITY_SEC,
  });
  const special = doc.special;
  if (!special || typeof special !== "object" || Array.isArray(special)) errs.push("special must be an object of authored global slots");
  else {
    for (const [slot, spec] of Object.entries(slots)) {
      const payload = special[slot];
      if (payload === undefined || payload === null) {
        if (spec.required === true) errs.push(`special.${slot} is missing — gen.mjs dereferences the required slots unguarded, so its absence is a render crash. It is authored in the locked storyboard's editorialScenes[]; this producer has no authority to write it.`);
        continue;
      }
      const label = `special.${slot}`;
      if (spec.list) {
        if (!Array.isArray(payload) || !payload.length) { errs.push(`${label}: a list slot carries a non-empty array of {copy, placement}`); continue; }
        payload.forEach((en, ei) => {
          checkCopy(en?.copy, spec, `${label}[${ei}]`);
          checkPlacement(en?.placement, spec.placement || [], `${label}[${ei}]`);
        });
      } else {
        checkCopy(payload?.copy, spec, label);
        checkPlacement(payload?.placement, spec.placement || [], label);
      }
    }
    for (const slot of Object.keys(special))
      if (!slots[slot]) errs.push(`special.${slot} is not a slot the contract declares [${Object.keys(slots).join(", ")}]`);
  }

  // RECAP. Every row derived from an item, staggered across the AUTHORED recap window.
  const recapWindow = special?.recapWindow?.placement;
  if (!Array.isArray(doc.recap)) errs.push("recap must be an array");
  else doc.recap.forEach((row, i) => {
    const label = `recap[${i}]`;
    if (!row || typeof row !== "object" || Array.isArray(row)) { errs.push(`${label} must be an object`); return; }
    checkRow({ errs, label, fields: groups.recap, row, minCopy });
    if (isNum(row.t) && isNum(recapWindow?.start) && isNum(recapWindow?.end) && (row.t < recapWindow.start - CONTINUITY_SEC || row.t > recapWindow.end + CONTINUITY_SEC))
      errs.push(`${label}.t ${row.t}s falls outside the authored recap window ${recapWindow.start}-${recapWindow.end}s — the window is authored, the stagger inside it is derived`);
    if (i > 0 && isNum(doc.recap[i - 1]?.t) && isNum(row.t) && row.t < doc.recap[i - 1].t)
      errs.push(`${label}.t ${row.t}s precedes recap[${i - 1}]'s ${doc.recap[i - 1].t}s — the recap grid reveals in order`);
  });

  return errs;
}

/**
 * The factual half of the stat split, checked against the real corpus: a stat's NUMBER must appear
 * in the script claims or the transcript. Separate from validateRenderInput because only a caller
 * holding the script package can supply the corpus — and because it fails closed, an empty corpus
 * clears nothing rather than clearing everything.
 */
export function checkRenderStatTraceability({ doc, contract, corpus }) {
  const errs = [];
  const statKeys = Object.entries(contract.groups.items).filter(([, r]) => r.renderShape === "stat").map(([k]) => k);
  if (!statKeys.length) return errs;
  const digits = corpusDigits(corpus);
  (doc.items || []).forEach((item, i) => {
    for (const key of statKeys) {
      const stat = item?.[key];
      if (!stat || typeof stat !== "object" || stat.value === undefined || stat.value === null || stat.value === "") continue;
      const missing = untraceableStatTokens(stat.value, digits);
      if (missing === null) { errs.push(`items[${i}] (item ${item.n}): ${key}.value "${stat.value}" contains no number to trace`); continue; }
      if (missing.length)
        errs.push(`items[${i}] (item ${item.n}): ${key}.value "${stat.value}" is not traceable — ${missing.join(", ")} appears in neither the script claims nor the transcript. audit_crossref.mjs hard-fails an untraceable stat, so it must be SELECTED from the evidence, never composed.`);
    }
  });
  return errs;
}

/**
 * Assemble the typed document in a FIXED key order, so two runs that decided the same thing write
 * the same bytes. Assembly only: every value must already have been resolved by the producer, and
 * this function supplies no default for any of them.
 */
export function buildRenderInput({ episode, contract, sources, duration, lockedMediaPaths, chapters, items, recap, special, treatments = [] }) {
  const doc = {
    schemaVersion: RENDER_INPUT_SCHEMA_VERSION,
    kind: RENDER_INPUT_KIND,
    episode: String(episode || "").toUpperCase(),
    ownershipPolicy: ownershipPolicyVersion(contract),
    sources: Object.fromEntries(Object.keys(sources || {}).sort().map((k) => [k, sources[k]])),
    duration,
    lockedMediaPaths,
    chapters,
    items,
    recap,
    special,
  };
  if (Array.isArray(treatments) && treatments.length) doc.treatments = treatments;
  return doc;
}

/**
 * Serialize atomically, identity-stamped. The identity is written as a sibling FIELD rather than
 * folded into the material payload — a document cannot hash itself — and materialPayload's whitelist
 * means adding it here can never feed back into the value it describes.
 */
export function writeRenderInput(file, doc) {
  const identity = renderInputIdentity(doc);
  const body = `${JSON.stringify({ ...doc, renderInputIdentity: identity }, null, 2)}\n`;
  const tmp = `${file}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(tmp, body);
  renameWithRetry(tmp, file, {removeSourceOnFailure: true});
  return identity;
}

/**
 * Read a render input back and refuse it if its stamped identity no longer describes its contents —
 * an edited artifact is not a produced one, and everything downstream of here treats it as decided.
 */
export function readRenderInput(file) {
  if (!fs.existsSync(file)) throw new RenderInputError(`render input ${file} does not exist`);
  let doc;
  try { doc = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (e) { throw new RenderInputError(`render input ${file} is unreadable: ${e.message}`); }
  const { renderInputIdentity: stamped, ...rest } = doc;
  const actual = renderInputIdentity(rest);
  if (stamped !== actual)
    throw new RenderInputError(`render input ${file} was modified after production (stamped ${stamped ?? "none"}, actual ${actual}) — regenerate it rather than editing it by hand; hand-editing this artifact is the build/data.mjs bridge Phase 3.0 removed`);
  return rest;
}
