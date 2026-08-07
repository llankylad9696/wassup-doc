// MINIMAL JSON-SCHEMA VALIDATOR (2026-08-07, Phase 2.4).
//
// WHY THIS EXISTS. build/schemas/ holds six schema files. Before this module, NOTHING in the repo
// read any of them: there is no ajv, no validator, and the only tool that mentions the directory is
// sync_suite.mjs, which copies the paths to sibling projects. They were documentation wearing a
// schema's clothes. render_plan.schema.json additionally had no top-level `required`, so even as
// documentation it declared that `{}` was a valid render plan.
//
// Meanwhile audit_all.mjs re-stated the same field requirements imperatively in JavaScript. Two
// copies of one contract, one of them unenforced -- build/tools/CLAUDE.md names that exact pattern
// ("two copies of a check drifting apart") as this repo's single most repeated failure.
//
// WHY NOT ajv. Taking on a dependency is what Phase 7.0's adoption gate is for, and that gate does
// not exist yet; adopting one here would jump its own queue. The alternative cost is bounded because
// the surface is bounded: these six schemas use exactly eleven keywords, enumerated below. This is
// not a general JSON-Schema implementation and must never be described as one.
//
// FAIL CLOSED ON UNKNOWN KEYWORDS. The dangerous way to write a partial validator is to ignore what
// it does not implement -- a schema author adds `oneOf`, sees the suite pass, and believes it is
// enforced. Any keyword outside SUPPORTED_KEYWORDS is a hard error naming the offender, so the
// failure lands on whoever wrote the schema instead of silently on whoever trusted it.

// Assertions actually implemented. Adding one here without implementing it below reintroduces
// precisely the silent-no-op this design exists to prevent.
const SUPPORTED_KEYWORDS = new Set([
  "type", "properties", "required", "items", "enum",
  "minItems", "minLength", "minimum", "maximum", "pattern", "additionalProperties",
  // Annotations. Carry no assertion; listed so they do not trip the unknown-keyword check.
  "$schema", "title", "description",
]);

const typeOf = (value) => {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value; // "object" | "string" | "number" | "boolean" | "undefined"
};

const matchesType = (value, expected) => {
  const actual = typeOf(value);
  if (expected === "integer") return actual === "number" && Number.isInteger(value);
  if (expected === "number") return actual === "number" && Number.isFinite(value);
  return actual === expected;
};

/**
 * @param {*} value    the document (or sub-document) under test
 * @param {object} schema
 * @param {string} pointer  JSON-pointer-ish path used in messages, e.g. "/elements/3/rect"
 * @returns {string[]} human-readable errors; empty means valid
 */
export function validate(value, schema, pointer = "") {
  const errors = [];
  const at = pointer || "(root)";

  if (!schema || typeof schema !== "object") {
    return [`${at}: schema is not an object -- refusing to report valid against a schema that is not one`];
  }

  for (const keyword of Object.keys(schema)) {
    if (!SUPPORTED_KEYWORDS.has(keyword)) {
      errors.push(
        `${at}: schema uses "${keyword}", which build/tools/lib/schema_check.mjs does not implement. ` +
        `Either express the constraint with a supported keyword (${[...SUPPORTED_KEYWORDS].join(", ")}) or implement it there. ` +
        `Refusing to validate, because ignoring it would report PASS on a constraint nobody is checking.`
      );
    }
  }
  if (errors.length) return errors; // an unsound schema cannot produce a trustworthy verdict

  if (schema.type !== undefined) {
    const expected = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!expected.some((t) => matchesType(value, t))) {
      return [`${at}: expected ${expected.join(" or ")}, got ${typeOf(value)}`];
    }
  }

  if (schema.enum !== undefined && !schema.enum.some((allowed) => allowed === value)) {
    errors.push(`${at}: ${JSON.stringify(value)} is not one of ${JSON.stringify(schema.enum)}`);
  }

  if (typeOf(value) === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      errors.push(`${at}: string is ${value.length} character(s), minimum ${schema.minLength}`);
    }
    if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) {
      errors.push(`${at}: ${JSON.stringify(value)} does not match ${schema.pattern}`);
    }
  }

  if (typeOf(value) === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${at}: ${value} is below minimum ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${at}: ${value} is above maximum ${schema.maximum}`);
  }

  if (typeOf(value) === "array") {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      errors.push(`${at}: array has ${value.length} item(s), minimum ${schema.minItems}`);
    }
    if (schema.items) {
      value.forEach((item, index) => errors.push(...validate(item, schema.items, `${pointer}/${index}`)));
    }
  }

  if (typeOf(value) === "object") {
    for (const key of schema.required || []) {
      // Present-but-undefined is absent. JSON.parse cannot produce it, but a caller validating an
      // in-memory object can, and treating it as present would pass a field nothing can read.
      if (value[key] === undefined) errors.push(`${at}: missing required property "${key}"`);
    }
    for (const [key, subSchema] of Object.entries(schema.properties || {})) {
      if (value[key] !== undefined) errors.push(...validate(value[key], subSchema, `${pointer}/${key}`));
    }
    if (schema.additionalProperties === false) {
      const declared = new Set(Object.keys(schema.properties || {}));
      for (const key of Object.keys(value)) {
        if (!declared.has(key)) errors.push(`${at}: unexpected property "${key}"`);
      }
    }
  }

  return errors;
}

/** Throw on the first invalid document, with every error listed. For call sites that treat a
 *  malformed artifact as unrecoverable -- which is most of them, since the alternative is rendering
 *  from a plan nobody could parse. */
export function assertValid(value, schema, label) {
  const errors = validate(value, schema);
  if (errors.length) {
    throw new Error(`${label} failed schema validation:\n${errors.map((e) => `  - ${e}`).join("\n")}`);
  }
}

export { SUPPORTED_KEYWORDS };
