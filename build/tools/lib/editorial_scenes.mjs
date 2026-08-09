// EDITORIAL SCENES — the locked storyboard's global/editorial-card package (Phase 3.0 slice A).
//
// WHAT THIS OWNS. build/data.mjs was hand-authored: its own historical header says it supplied
// "channel layout, copy, chapter timing, and cue anchors". Most of that is derivable, but four
// groups were genuine editorial decisions with no upstream owner anywhere in the repository —
// SPECIAL's global card slots, chapter ids and item grouping, per-item card copy, and the recap
// window. PRODUCTION_MASTER.md:699 already assigns "every card, type, zone, timing" to storyboard
// creative direction; nothing in the storyboard schema actually carried it, so it was written by
// hand into build/data.mjs instead. That is the autonomy bridge Phase 3.0 removes, and
// editorialScenes[] is where the data goes instead.
//
// WHY THIS IS A LIBRARY AND NOT INLINE IN storyboard.mjs. Two callers need the same reading of the
// same contract: the authoring gate (storyboard.mjs, at lock) and the deterministic render-input
// producer (Phase 3.0 slice D, which must fail closed on an editorial value the author did not
// supply). Two copies of that reading drifting apart is this repo's single most repeated failure
// (see lib/episode_mode.mjs's header), so there is one copy and both import it.
//
// WHY IT EXECUTES A CONTRACT INSTEAD OF NAMING FIELDS. Every slot name, required/optional split,
// copy key, placement key and item-field shape is READ from build/config/legacy_data_contract.json.
// Nothing is enumerated here. A prose list drifts from code; a contract the validator executes
// cannot. The rule the contract exists to enforce is the one rule that matters here: only rows
// flagged inEditorialScenes:true may be authored. Admitting a DETERMINISTIC_DERIVATION value
// (announce, img, hold, needsPlate, RECAP[].t ...) into an authored object turns derivable metadata
// into prose, which is exactly the failure being removed. Sol's formulation, worth keeping:
// "deterministic summarization is still invention if no approved rule selected the words."
//
// NOT IN SCOPE, DELIBERATELY. Per-beat designed-scene copy (beat.media.cardHeadline /
// beat.media.cardClaim, propagated at llm_draft_storyboard.mjs:60-61 and rendered at
// gen.mjs:1355-1365) already has an owner in the storyboard beats. It must not be migrated here.
import fs from "node:fs";
import path from "node:path";

export const EDITORIAL_SHAPES = new Set(["text", "number", "boolean", "stat"]);

// PRESENCE-IS-NOT-CORRECTNESS floor, shared. A copy/rationale field that merely exists is trivially
// satisfiable ("x", "ok", "-") and proves nothing, so a value must clear a length floor AND not be
// known-generic filler. The 15-char default is deliberately low: it structurally blocks one-word
// non-answers, it does not judge prose quality, which no automated check can do reliably.
// Lives here rather than in each caller because storyboard.mjs (the lock gate) and
// author_storyboard_draft.mjs (the authoring stage) must apply the SAME floor to the same payload --
// two copies quietly diverging would mean the authoring stage accepts what the gate later refuses.
export const GENERIC_FILLER = new Set(["ok", "okay", "good", "fine", "x", "-", "n/a", "na", "yes", "no",
  "looks good", "correct", "valid", "done", "fits", "works", "test", "placeholder", "tbd", "todo"]);
export function hasSubstance(s, minLen = 15) {
  if (typeof s !== "string") return false;
  const t = s.trim();
  if (t.length < minLen) return false;
  return !GENERIC_FILLER.has(t.toLowerCase());
}

// A configuration problem is not a content violation: it means the gate cannot evaluate its input
// at all. Those are raised as ContractError and the caller must die() rather than collect them
// alongside authoring errors, so a broken contract can never read as "0 violations".
export class ContractError extends Error {}

/**
 * Resolve a `constraintRef` of the form "relative/file.json#a.b.c" to a numeric [min, max] envelope.
 *
 * WHY A POINTER AND NOT A NUMBER. An envelope restated inside this contract is a second copy that
 * drifts from the channel's own format data, and the drift would be invisible: the validator would
 * keep enforcing a bound the channel no longer holds. It also keeps the constraint CHANNEL-SCOPED —
 * re-skinning a channel edits its own production/ data, never this universal validator.
 */
export function resolveConstraintRange(root, rel, field, ref) {
  const [fileRel, pointer] = String(ref).split("#");
  if (!fileRel || !pointer) throw new ContractError(`${rel} ${field}.constraintRef "${ref}" is not of the form path/to.json#a.b.c`);
  const file = path.join(root, ...fileRel.split("/"));
  if (!fs.existsSync(file)) throw new ContractError(`${rel} ${field}.constraintRef names ${fileRel}, which does not exist — a constraint that cannot be read must fail, never be skipped`);
  let node;
  try { node = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (e) { throw new ContractError(`${rel} ${field}.constraintRef target ${fileRel} is unreadable: ${e.message}`); }
  for (const key of pointer.split(".")) {
    node = node?.[key];
    if (node === undefined) throw new ContractError(`${rel} ${field}.constraintRef "${ref}" resolves to nothing at "${key}"`);
  }
  if (!Array.isArray(node) || node.length !== 2 || !node.every((n) => typeof n === "number" && Number.isFinite(n)) || node[0] > node[1])
    throw new ContractError(`${rel} ${field}.constraintRef "${ref}" must resolve to a numeric [min, max] envelope, got ${JSON.stringify(node)}`);
  return node;
}

/**
 * Read the field-ownership contract and reduce it to exactly what an editorial-scene author or the
 * downstream producer may act on. Throws ContractError when the contract cannot be trusted.
 */
export function loadEditorialContract(root, contractRel) {
  const rel = String(contractRel || "");
  if (!rel) throw new ContractError("editorialScenes.contractFile is not declared");
  const file = path.join(root, ...rel.split("/"));
  if (!fs.existsSync(file)) throw new ContractError(`${rel} is missing — the field-ownership contract is what decides which fields may be authored`);
  let contract;
  try { contract = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (e) { throw new ContractError(`${rel} unreadable: ${e.message}`); }

  const special = contract.exports?.SPECIAL || {};
  const slots = { ...(special.slots || {}) };
  // recapWindow sits beside SPECIAL.slots rather than inside it, because gen.mjs:2012 derives the
  // window today from two other authored slots instead of reading a declared one. It is authored
  // exactly like a placement-only global slot, so it joins the catalog rather than getting its own
  // branch — and RECAP[].t then has a stated owner instead of an implied one.
  if (special.recapWindow?.inEditorialScenes) slots.recapWindow = special.recapWindow;
  if (!Object.keys(slots).length) throw new ContractError(`${rel} declares no exports.SPECIAL slots — there is nothing to validate against`);

  const itemRows = contract.exports?.ITEMS?.fields || {};
  const authorableItems = new Map(Object.entries(itemRows).filter(([, r]) => r?.inEditorialScenes === true));
  if (!authorableItems.size) throw new ContractError(`${rel} flags no ITEMS field inEditorialScenes:true — the item-card contract is empty`);
  for (const [k, r] of authorableItems) {
    if (!EDITORIAL_SHAPES.has(r.editorialShape))
      throw new ContractError(`${rel} ITEMS.${k} is authorable but declares no valid editorialShape (${[...EDITORIAL_SHAPES].join("|")}) — this validator refuses to guess a shape it was not told`);
    // A resolved envelope, never a restated one: the numbers live in the channel's own format data
    // and are read through the pointer, so a channel that changes its card envelope changes it in
    // exactly one place. A constraint CONSTRAINS an authored value and never selects one.
    if (r.constraintRef) authorableItems.set(k, { ...r, constraintRange: resolveConstraintRange(root, rel, `ITEMS.${k}`, r.constraintRef) });
  }

  return { rel, contract, slots, itemRows, authorableItems };
}

/**
 * Build the AUTHORING SCAFFOLD: the machine-readable statement of what an editorial author must
 * supply, derived entirely from the contract.
 *
 * THIS IS PROMPT / WORKLIST INPUT, NOT A STORYBOARD ARTIFACT. It is deliberately a different shape
 * from editorialScenes[] so it can never be mistaken for authored creative state, and it is never
 * written into a storyboard document. Three states stay separate:
 *     authoring scaffold  ->  authored payload  ->  locked valid storyboard
 * An earlier design had the authoring tool emit a structurally-invalid editorialScenes[] and let
 * the strict validator's errors act as the worklist. That was rejected (user, 2026-08-09): it
 * blurs draft state and locked-valid state, and it teaches the lock gate to treat "missing required
 * prose" as a normal intermediate condition. The lock gate must only ever see complete work.
 *
 * WHAT IT DOES NOT DECIDE. Chapter grouping is CREATIVE_AUTHORED (pacing judgment;
 * production/FORMAT_DNA.json declares only fractional ranges, never membership), so the scaffold
 * publishes the item numbers that EXIST and stops there. It states the decision, names its owner,
 * and supplies nothing. `itemNumbers` are a fact about the episode and are passed in by the caller
 * from real plan/census data; this function never invents one.
 */
export function buildEditorialScaffold({ contract, itemNumbers = [] }) {
  const { slots, itemRows, authorableItems } = contract;
  const numbers = [...new Set(itemNumbers)].filter((n) => Number.isInteger(n)).sort((a, b) => b - a);
  return {
    schemaVersion: 1,
    kind: "editorial-authoring-scaffold",
    _doc: [
      "AUTHORING REQUIREMENTS, not authored content and not a storyboard artifact.",
      "Every requirement below is derived from the contract named in generatedFrom -- no slot name,",
      "field name or required/optional status is duplicated by hand in any tool.",
      "Fill these decisions in an editorialScenes[] payload; the locked storyboard must be COMPLETE,",
      "so an incomplete response is a failed authoring run, never a draft to be locked as-is.",
    ],
    generatedFrom: contract.rel,
    globalSlots: Object.entries(slots).map(([slot, spec]) => ({
      slot,
      required: spec.required === true,
      list: spec.list === true,
      copy: spec.copy || [],
      arrayCopy: spec.arrayCopy || [],
      rowCopy: spec.rowCopy || null,
      placement: spec.placement || [],
      note: spec.note || undefined,
    })),
    itemScenes: {
      // A fact about the episode, supplied by the caller from plan/census data.
      itemNumbers: numbers,
      authorableFields: [...authorableItems].map(([key, row]) => ({
        key,
        shape: row.editorialShape,
        // Declared by the contract, so a field every item must decide reads as a requirement in the
        // worklist rather than as one more optional card field an author may skip.
        required: row.editorialRequired === true,
        meaning: row.meaning,
        // A CONSTRAINT on the author's choice, never a selection of it: the scaffold states the
        // envelope and supplies no value inside it.
        mustFallWithin: row.constraintRange ? { range: row.constraintRange, declaredBy: row.constraintRef } : undefined,
        valueMustTraceTo: row.valueMustTraceTo || undefined,
        note: row.note || undefined,
      })),
    },
    chapters: {
      decisionOwner: "creative authoring",
      availableItemNumbers: numbers,
      supplied: false,
      note: "Chapter ids and item grouping are CREATIVE_AUTHORED pacing judgment. This scaffold publishes which items exist and deliberately does NOT group them; membership must partition the items exactly once.",
    },
    // Naming what may NOT be authored is as load-bearing as naming what must be: these rows have a
    // real upstream or derivational owner, and authoring one would fabricate a value nobody derived.
    // ITEMS.org is the sharpest case -- scene_bindings.mjs builds the brand->parent ownership graph
    // from it, so an invented value would fabricate a sourced claim about a real company.
    forbiddenFields: Object.entries(itemRows)
      .filter(([, row]) => row?.inEditorialScenes !== true)
      .map(([key, row]) => ({ key, category: row.category, owner: row.source || null })),
  };
}

// Extract the comparable numeric tokens from an authored stat value. "62", 62, "62%" and "1,200"
// all reduce to the digits a script or transcript would actually contain.
const numericTokens = (v) => String(v ?? "").replace(/,/g, "").match(/\d+(?:\.\d+)?/g) || [];

/**
 * The digits a script/transcript corpus actually contains. Fails closed by construction: an empty
 * corpus yields an empty set, so it clears nothing rather than clearing everything.
 * Exported so the render-input producer traces the SAME digits the authoring gate did.
 */
export const corpusDigits = (corpus) => new Set(String(corpus ?? "").replace(/,/g, "").match(/\d+(?:\.\d+)?/g) || []);

/**
 * Which numbers in an authored stat value do NOT appear in the corpus. `null` means the value
 * carries no number at all, which is a different failure from an untraceable one.
 */
export function untraceableStatTokens(value, digits) {
  const tokens = numericTokens(value);
  if (!tokens.length) return null;
  return tokens.filter((t) => !digits.has(t));
}

/**
 * The card shape checkers, shared (2026-08-09, Phase 3.0 slice C).
 *
 * Two validators must read a card the same way: the authoring gate below, and the render-input
 * validator in lib/render_input.mjs, which sees the SAME contract-declared copy/placement/arity
 * rules again after the producer has projected them. A second copy of these rules is exactly the
 * drift build/tools/CLAUDE.md names as this repo's most repeated failure, so there is one copy and
 * both import it. Errors are appended to the caller's list rather than returned, because both
 * callers accumulate violations across many other checks.
 */
export function makeCardCheckers({ errs, copyOk, durationSec, continuity = 0.05 }) {
  const checkPlacement = (obj, keys, label) => {
    for (const k of keys) {
      const v = Number(obj?.[k]);
      if (!Number.isFinite(v) || v < 0) { errs.push(`${label}: placement.${k} must be a non-negative number of seconds`); continue; }
      if (Number.isFinite(durationSec) && v > durationSec + continuity)
        errs.push(`${label}: placement.${k} ${v}s is past the episode duration ${durationSec}s`);
    }
    const s = Number(obj?.start);
    const e = keys.includes("end") ? Number(obj?.end) : keys.includes("dur") ? s + Number(obj?.dur) : NaN;
    if (Number.isFinite(s) && Number.isFinite(e) && e <= s)
      errs.push(`${label}: placement must describe a positive window (start ${obj?.start}, ${keys.includes("end") ? `end ${obj?.end}` : `dur ${obj?.dur}`})`);
  };

  const checkCopy = (payload, spec, label) => {
    const arrayKeys = new Set(spec.arrayCopy || []);
    for (const key of spec.copy || []) {
      const v = payload?.[key];
      // Arity is declared by the contract, not inferred from what the author happened to write:
      // a scalar where gen.mjs iterates rows renders nothing, and a list where it expects one line
      // renders "[object Object]". Both are shape errors and both fail here.
      if (arrayKeys.has(key)) {
        if (!Array.isArray(v) || !v.length) { errs.push(`${label}: copy.${key} must be a non-empty list — the contract declares it in arrayCopy`); continue; }
        v.forEach((row, ri) => {
          if (spec.rowCopy) {
            if (!row || typeof row !== "object" || Array.isArray(row)) { errs.push(`${label}: copy.${key}[${ri}] must be an object of {${spec.rowCopy.join(", ")}}`); return; }
            for (const rk of spec.rowCopy) if (!copyOk(row[rk])) errs.push(`${label}: copy.${key}[${ri}].${rk} is missing or placeholder copy`);
          } else if (!copyOk(row)) errs.push(`${label}: copy.${key}[${ri}] is missing or placeholder copy`);
        });
      } else if (Array.isArray(v)) {
        errs.push(`${label}: copy.${key} is a single value, not a list — the contract does not declare it in arrayCopy`);
      } else if (!copyOk(v)) {
        errs.push(`${label}: copy.${key} is missing or placeholder copy ("${v ?? ""}") — this card's on-screen words have no other owner in the pipeline`);
      }
    }
    for (const key of Object.keys(payload || {}))
      if (!(spec.copy || []).includes(key))
        errs.push(`${label}: copy.${key} is not a declared copy key for this slot [${(spec.copy || []).join(", ") || "none"}] — the contract decides what a card carries, not the author`);
  };

  return { checkCopy, checkPlacement };
}

/**
 * Enforce the SPLIT OWNERSHIP of a stat: choosing to show one and naming it is editorial, but the
 * NUMBER must be selected from the script or transcript, never composed. audit_crossref.mjs:80-90
 * hard-fails any stat value absent from those sources, so an untraceable value authored here would
 * either fail that gate later or force it to be weakened.
 *
 * Runs wherever a caller can supply the corpus (the authoring stage and the render-input producer);
 * the shape-only half in validateEditorialScenes runs everywhere and only proves a value was given.
 * `corpus` is the raw script/transcript text to search. Fails closed: an empty corpus cannot clear
 * any value, so it reports every stat rather than silently passing them all.
 */
export function checkStatTraceability({ doc, contract, corpus }) {
  const errs = [];
  const statKeys = [...contract.authorableItems].filter(([, r]) => r.editorialShape === "stat").map(([k]) => k);
  if (!statKeys.length) return errs;
  const seen = corpusDigits(corpus);
  for (const [i, sc] of (doc.editorialScenes || []).entries()) {
    if (sc?.kind !== "item" || !sc.copy) continue;
    for (const key of statKeys) {
      const stat = sc.copy[key];
      if (!stat || typeof stat !== "object" || stat.value === undefined || stat.value === null || stat.value === "") continue;
      const missing = untraceableStatTokens(stat.value, seen);
      if (missing === null) {
        errs.push(`editorialScenes[${i}] item ${sc.itemNumber}: copy.${key}.value "${stat.value}" contains no number to trace — a stat's value must be a figure selected from the script or transcript`);
        continue;
      }
      if (missing.length)
        errs.push(`editorialScenes[${i}] item ${sc.itemNumber}: copy.${key}.value "${stat.value}" is not traceable — ${missing.join(", ")} appears in neither the script claims nor the transcript. audit_crossref.mjs hard-fails an untraceable stat, so it must be SELECTED from the evidence, never composed.`);
    }
  }
  return errs;
}

/**
 * Validate doc.editorialScenes[] against the contract and the storyboard policy block.
 * Returns an array of violation strings; the caller merges them into its own error list.
 * `hasSubstance` is injected so this module shares the caller's presence-is-not-correctness floor
 * rather than defining a second, quietly different one.
 */
export function validateEditorialScenes({ doc, stage, policy, contract, durationSec, continuity = 0.05, hasSubstance, expectedItemNumbers = null }) {
  const errs = [];
  const { slots: slotCatalog, itemRows, authorableItems } = contract;
  const kinds = new Set(policy.kinds || []);
  const req = policy.requiredFields || {};
  const minCopy = Number(policy.copyMinChars ?? 2);
  const chapterIdRe = new RegExp(String(policy.chapterIdPattern || "^ch[0-9]+_[a-z0-9_]+$"));
  const requiredAt = String(policy.requiredAtStage || "final");
  const scenes = doc.editorialScenes;

  if (!Array.isArray(scenes) || !scenes.length) {
    if (stage === requiredAt)
      errs.push(`${stage}: editorialScenes[] is missing or empty — the locked storyboard owns the global/editorial-card package (SPECIAL slots, chapter grouping, item card copy, recap window). It is authored here, never derived downstream.`);
    return errs;
  }

  const copyOk = (v) => typeof v === "number" ? Number.isFinite(v) : hasSubstance(v, minCopy);
  const seenSlots = new Map(), seenChapters = new Set(), seenItems = new Set(), itemOwner = new Map();

  const { checkCopy, checkPlacement } = makeCardCheckers({ errs, copyOk, durationSec, continuity });

  scenes.forEach((sc, i) => {
    const base = `editorialScenes[${i}]`;
    if (!sc || typeof sc !== "object" || Array.isArray(sc)) { errs.push(`${base}: must be an object`); return; }
    if (!kinds.has(sc.kind)) { errs.push(`${base}: kind "${sc.kind ?? ""}" is not one of [${[...kinds].join(", ")}]`); return; }
    for (const f of req[sc.kind] || [])
      if (sc[f] === undefined || sc[f] === null) errs.push(`${base} (${sc.kind}): required field "${f}" is missing`);

    if (sc.kind === "global") {
      const spec = slotCatalog[sc.slot], label = `${base} global slot "${sc.slot ?? ""}"`;
      if (!spec) { errs.push(`${label}: unknown slot — the contract declares [${Object.keys(slotCatalog).join(", ")}]`); return; }
      if (seenSlots.has(sc.slot)) errs.push(`${label}: declared twice (also ${seenSlots.get(sc.slot)}) — each global slot is authored exactly once`);
      else seenSlots.set(sc.slot, base);
      if (spec.list) {
        if (!Array.isArray(sc.entries) || !sc.entries.length) { errs.push(`${label}: a list slot requires a non-empty entries[] of {copy, placement}`); return; }
        sc.entries.forEach((en, ei) => {
          checkCopy(en?.copy, spec, `${label} entries[${ei}]`);
          checkPlacement(en?.placement, spec.placement || [], `${label} entries[${ei}]`);
        });
      } else {
        checkCopy(sc.copy, spec, label);
        checkPlacement(sc.placement, spec.placement || [], label);
      }
      return;
    }

    if (sc.kind === "chapter") {
      const label = `${base} chapter "${sc.id ?? ""}"`;
      if (typeof sc.id !== "string" || !chapterIdRe.test(sc.id))
        errs.push(`${label}: id must match ${chapterIdRe.source} — the chapter id is also the render slice basename read by slice_episode.mjs and prepare_concat.mjs`);
      else if (seenChapters.has(sc.id)) errs.push(`${label}: duplicate chapter id`);
      else seenChapters.add(sc.id);
      if (!Array.isArray(sc.memberItemNumbers))
        errs.push(`${label}: memberItemNumbers must be an array — an intro chapter with no items declares [], which is a decision; omitting the key is an unmade one`);
      else for (const n of sc.memberItemNumbers) {
        if (!Number.isInteger(n)) { errs.push(`${label}: memberItemNumbers entry "${n}" is not an integer item number`); continue; }
        if (itemOwner.has(n)) errs.push(`${label}: item ${n} is already claimed by chapter "${itemOwner.get(n)}" — chapter membership is a partition of the items, not an overlap`);
        else itemOwner.set(n, sc.id);
      }
      return;
    }

    if (sc.kind === "item") {
      const label = `${base} item ${sc.itemNumber ?? "?"}`;
      if (!Number.isInteger(sc.itemNumber))
        errs.push(`${label}: itemNumber must be an integer countdown rank (101+ marks a bonus/safe pick, per the contract's ITEMS.n row)`);
      else if (seenItems.has(sc.itemNumber)) errs.push(`${label}: duplicate item scene`);
      else seenItems.add(sc.itemNumber);
      const copy = sc.copy;
      if (!copy || typeof copy !== "object" || Array.isArray(copy) || !Object.keys(copy).length) {
        errs.push(`${label}: copy must be a non-empty object of authorable item-card fields`);
        return;
      }
      // Most item-card fields are optional by nature (not every item carries a stat or a story).
      // A row the contract marks editorialRequired is one every item MUST decide -- currently
      // `hold`, the per-item dwell/pacing decision. Its absence must fail at authoring time, where
      // the decision belongs, rather than reaching a renderer that would quietly pick for itself.
      for (const [key, row] of authorableItems)
        if (row.editorialRequired === true && (copy[key] === undefined || copy[key] === null))
          errs.push(`${label}: copy.${key} is required on every item — ${row.meaning}. It is a ${row.category} decision (${row.source}); nothing downstream has authority to choose it.`);
      for (const [key, v] of Object.entries(copy)) {
        const row = authorableItems.get(key);
        if (!row) {
          errs.push(`${label}: "${key}" is not an authorable item-card field [${[...authorableItems.keys()].join(", ")}] — ${itemRows[key] ? `the contract classifies it ${itemRows[key].category}, so it is derived downstream, never authored` : "it is not in the legacy field-ownership contract at all"}`);
          continue;
        }
        if (row.editorialShape === "text" && !hasSubstance(v, minCopy)) errs.push(`${label}: copy.${key} is missing or placeholder copy ("${v ?? ""}")`);
        if (row.editorialShape === "number") {
          if (!Number.isFinite(Number(v))) errs.push(`${label}: copy.${key} must be a number`);
          // TECHNICAL VALIDITY, NOT CREATIVE JUDGEMENT. The author picks the value; a resolved
          // envelope only refuses one the channel's own format data says cannot be executed. Where
          // no constraintRef is declared there is no envelope, and none is invented here.
          else if (row.constraintRange) {
            const [min, max] = row.constraintRange;
            if (Number(v) < min || Number(v) > max)
              errs.push(`${label}: copy.${key} ${v} is outside the ${min}-${max} envelope declared by ${row.constraintRef} — the value is an editorial choice, but it must be one the channel's format can actually execute. An out-of-envelope value is refused here rather than silently altered downstream.`);
          }
        }
        if (row.editorialShape === "boolean" && typeof v !== "boolean") errs.push(`${label}: copy.${key} must be a boolean`);
        if (row.editorialShape === "stat") {
          if (!v || typeof v !== "object" || Array.isArray(v)) errs.push(`${label}: copy.${key} must be an object { value, label, suffix? }`);
          else {
            // SPLIT OWNERSHIP, deliberately: WHETHER to show a stat and how to label it are
            // editorial; the NUMBER is not. audit_crossref.mjs:80-90 hard-fails any stat value
            // absent from the script or transcript, so the value must be SELECTED from the
            // contract's valueMustTraceTo sources, never composed. Full tracing runs in the
            // deterministic producer, which has the script package open; this end enforces that a
            // value was supplied at all.
            if (v.value === undefined || v.value === null || v.value === "")
              errs.push(`${label}: copy.${key}.value is missing — it must be selected from ${(row.valueMustTraceTo || []).join(" or ")}, never composed`);
            if (!hasSubstance(v.label, minCopy))
              errs.push(`${label}: copy.${key}.label is missing or placeholder copy — which number to surface and how to name it is the editorial half of this field`);
          }
        }
      }
    }
  });

  if (stage === requiredAt) {
    for (const [slot, spec] of Object.entries(slotCatalog))
      if (spec.required === true && !seenSlots.has(slot))
        errs.push(`${stage}: required global slot "${slot}" is not authored in editorialScenes[] — gen.mjs dereferences the required slots unguarded, so its absence is a render crash, not a degraded card. Author it; nothing downstream has authority to invent it.`);
    if (!seenChapters.size)
      errs.push(`${stage}: no chapter editorialScene — chapter ids and item grouping are pacing judgment (EP001 grouped ten items 10/9 | 8/7/6 | 5/4/3 | 2 | 1) and production/FORMAT_DNA.json declares only fractional ranges, never membership`);
    // COVERAGE. Supplied by whichever caller knows which items the episode actually has (the
    // authoring stage from the beat ids, the producer from the same). Without it the gate can only
    // check the scenes it was given; with it, a silently-skipped item is caught at authoring time
    // rather than surfacing as a blank card at render.
    if (Array.isArray(expectedItemNumbers)) {
      for (const n of [...new Set(expectedItemNumbers)].sort((a, b) => b - a)) {
        if (!seenItems.has(n)) errs.push(`${stage}: item ${n} exists in this episode but has no item editorialScene — every item's card copy is authored, never defaulted`);
        if (!itemOwner.has(n)) errs.push(`${stage}: item ${n} belongs to no chapter — chapter membership must partition every item exactly once`);
      }
      for (const n of seenItems) if (!expectedItemNumbers.includes(n))
        errs.push(`${stage}: item editorialScene ${n} does not correspond to any item in this episode`);
    }
  }
  return errs;
}
