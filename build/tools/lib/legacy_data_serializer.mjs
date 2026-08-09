// LEGACY DATA SERIALIZER — the only compatibility projection from render_input to build/data.mjs.
// It is intentionally pure. It may reshape legacy syntax, but it never chooses editorial content.
import { canonicalize, renderInputIdentity, validateRenderInput, RenderInputError } from "./render_input.mjs";

export class LegacyDataSerializerError extends Error {}

function projectFields(value, fields, label) {
  const out = {};
  for (const [key, row] of Object.entries(fields)) {
    if (value?.[key] === undefined) {
      if (row.renderRequired) throw new LegacyDataSerializerError(`${label}.${key} is missing — ${row.category} is required by legacy_data_contract.json; serializer defaults are forbidden`);
      if (row.emitFixed !== undefined) out[key] = row.emitFixed;
      continue;
    }
    out[key] = value[key];
  }
  return out;
}

function flattenSpecial(special, contract) {
  const slots = contract.contract.exports?.SPECIAL?.slots || {};
  const out = {};
  for (const [slot, spec] of Object.entries(slots)) {
    const value = special?.[slot];
    if (value === undefined) {
      if (spec.required) throw new LegacyDataSerializerError(`SPECIAL.${slot} is missing — required authored global slot has no compatibility projection`);
      continue;
    }
    if (spec.list) {
      if (!Array.isArray(value)) throw new LegacyDataSerializerError(`SPECIAL.${slot} must be a list render-input slot before compatibility projection`);
      out[slot] = value.map((entry, index) => ({ ...(entry.copy || {}), ...(entry.placement || {}) }));
    } else {
      if (!value || typeof value !== "object") throw new LegacyDataSerializerError(`SPECIAL.${slot} must be a {copy, placement} render-input slot before compatibility projection`);
      out[slot] = { ...(value.copy || {}), ...(value.placement || {}) };
    }
  }
  return out;
}

/** Returns the exact six legacy exports, in stable order, with no creative mutation. */
export function projectLegacyData({ doc, contract, policy }) {
  const errors = validateRenderInput({ doc, contract, policy });
  if (errors.length) throw new LegacyDataSerializerError(`render_input is invalid; refusing compatibility serialization:\n${errors.map((error) => `  - ${error}`).join("\n")}`);
  const identity = renderInputIdentity(doc);
  const expected = doc.renderInputIdentity;
  if (expected !== undefined && expected !== identity)
    throw new LegacyDataSerializerError(`render_input identity mismatch (stamped ${expected}, actual ${identity}) — regenerate it rather than serializing a hand edit`);
  return {
    DURATION: doc.duration,
    LOCKED_MEDIA_PATHS: [...doc.lockedMediaPaths],
    ITEMS: doc.items.map((item, index) => projectFields(item, contract.groups.items, `ITEMS[${index}]`)),
    RECAP: doc.recap.map((row, index) => projectFields(row, contract.groups.recap, `RECAP[${index}]`)),
    SPECIAL: flattenSpecial(doc.special, contract),
    CHAPTERS: doc.chapters.map((chapter, index) => projectFields(chapter, contract.groups.chapters, `CHAPTERS[${index}]`)),
  };
}

/** Deterministic ES module bytes. renderInputIdentity is provenance, not a seventh legacy export. */
export function serializeLegacyDataModule({ doc, contract, policy }) {
  const projected = canonicalize(projectLegacyData({ doc, contract, policy }));
  const identity = renderInputIdentity(doc);
  return `// GENERATED from render_input; do not edit. renderInputIdentity=${identity}\n` +
    Object.entries(projected).map(([key, value]) => `export const ${key} = ${JSON.stringify(value, null, 2)};`).join("\n\n") + "\n";
}
