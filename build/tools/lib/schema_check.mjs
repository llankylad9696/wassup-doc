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
// not exist yet; adopting one here would jump its own queue. The supported keyword set is explicit,
// and the schema-check tests walk every schema location so an unchecked assertion fails closed.
// This is not a general JSON-Schema implementation and must never be described as one.
//
// FAIL CLOSED ON UNKNOWN KEYWORDS. The dangerous way to write a partial validator is to ignore what
// it does not implement -- a schema author adds `oneOf`, sees the suite pass, and believes it is
// enforced. Any keyword outside SUPPORTED_KEYWORDS is a hard error naming the offender, so the
// failure lands on whoever wrote the schema instead of silently on whoever trusted it.
import { isDeepStrictEqual } from "node:util";
import fs from "node:fs";

// Never spread a child error list into push(): a non-matching oneOf branch over a large array returns one error per item and
// overflowed the call stack while writing EP001's P04 artifacts (2026-10-14, "Maximum call stack size exceeded").
function append(target, items) { for (const item of items) target.push(item); return target; }

// Assertions actually implemented. Adding one here without implementing it below reintroduces
// precisely the silent-no-op this design exists to prevent.
const SUPPORTED_KEYWORDS = new Set([
  "type", "properties", "required", "items", "enum", "const", "$ref", "$defs",
  "minItems", "maxItems", "minLength", "maxLength", "minProperties", "minimum", "maximum", "exclusiveMinimum", "oneOf", "allOf", "if", "then", "else", "pattern", "format", "uniqueItems", "additionalProperties", "patternProperties",
  // Annotations. Carry no assertion; listed so they do not trip the unknown-keyword check.
  "$schema", "$id", "title", "description",
]);
const inspectedSchemas = new WeakMap();
const patternCache = new WeakMap();
function compiledPatterns(schema) {
  if (!Object.isFrozen(schema)) return Object.entries(schema.patternProperties || {}).map(([pattern, child]) => [new RegExp(pattern, "u"), child]);
  let entries = patternCache.get(schema);
  if (!entries) {
    entries = Object.entries(schema.patternProperties || {}).map(([pattern, child]) => [new RegExp(pattern, "u"), child]);
    patternCache.set(schema, entries);
  }
  return entries;
}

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

function inspectSchema(schema, pointer = "(root)") {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) return [`${pointer}: schema is not an object`];
  const errors = [];
  for (const [keyword, value] of Object.entries(schema)) {
    if (!SUPPORTED_KEYWORDS.has(keyword)) {
      errors.push(`${pointer}: schema uses "${keyword}", which build/tools/lib/schema_check.mjs does not implement. ` +
        `Refusing to validate, because ignoring it would report PASS on a constraint nobody is checking.`);
    }
    if (keyword === "format" && !["date-time", "uri"].includes(value)) {
      errors.push(`${pointer}: schema format "${value}" is not implemented`);
    }
  }
  for (const [keyword, childSchemas] of [["properties", schema.properties], ["$defs", schema.$defs]]) {
    if (childSchemas && typeof childSchemas === "object" && !Array.isArray(childSchemas)) {
      for (const [name, child] of Object.entries(childSchemas)) append(errors, inspectSchema(child, `${pointer}/${keyword}/${name}`));
    }
  }
  if (schema.oneOf !== undefined) {
    if (!Array.isArray(schema.oneOf) || schema.oneOf.length < 1) errors.push(`${pointer}/oneOf: must be a non-empty schema array`);
    else schema.oneOf.forEach((child, index) => append(errors, inspectSchema(child, `${pointer}/oneOf/${index}`)));
  }
  if (schema.allOf !== undefined) {
    if (!Array.isArray(schema.allOf) || schema.allOf.length < 1) errors.push(`${pointer}/allOf: must be a non-empty schema array`);
    else schema.allOf.forEach((child, index) => append(errors, inspectSchema(child, `${pointer}/allOf/${index}`)));
  }
  for (const keyword of ["if", "then", "else"]) if (schema[keyword] !== undefined) append(errors, inspectSchema(schema[keyword], `${pointer}/${keyword}`));
  if ((schema.then !== undefined || schema.else !== undefined) && schema.if === undefined) errors.push(`${pointer}: then/else require if`);
  if (schema.items && typeof schema.items === "object") append(errors, inspectSchema(schema.items, `${pointer}/items`));
  if (schema.additionalProperties && typeof schema.additionalProperties === "object") {
    append(errors, inspectSchema(schema.additionalProperties, `${pointer}/additionalProperties`));
  }
  for (const [pattern, child] of Object.entries(schema.patternProperties || {})) {
    try { new RegExp(pattern, "u"); } catch { errors.push(`${pointer}/patternProperties: invalid pattern ${JSON.stringify(pattern)}`); }
    append(errors, inspectSchema(child, `${pointer}/patternProperties/${pattern}`));
  }
  return errors;
}

// A bare schema name ("PLunaRouteEvidenceV1" or "X.schema.json") refers to the standalone file in build/schemas,
// so composite schemas reuse one definition instead of embedding a copy that drifts.
const siblingCache = new Map();
function resolveSiblingSchema(ref) {
  const match = typeof ref === "string" ? /^([A-Za-z][A-Za-z0-9_]*)(?:.schema.json)?$/.exec(ref) : null;
  if (!match) return null;
  if (!siblingCache.has(match[1])) {
    const file = new URL(`../../schemas/${match[1]}.schema.json`, import.meta.url);
    siblingCache.set(match[1], fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null);
  }
  return siblingCache.get(match[1]);
}

function resolveLocalRef(rootSchema, ref) {
  if (typeof ref !== "string" || !ref.startsWith("#/")) return null;
  let current = rootSchema;
  for (const token of ref.slice(2).split("/").map(part => part.replaceAll("~1", "/").replaceAll("~0", "~"))) {
    current = current?.[token];
  }
  return current && typeof current === "object" && !Array.isArray(current) ? current : null;
}

/**
 * @param {*} value    the document (or sub-document) under test
 * @param {object} schema
 * @param {string} pointer  JSON-pointer-ish path used in messages, e.g. "/elements/3/rect"
 * @returns {string[]} human-readable errors; empty means valid
 */
export function validate(value, schema, pointer = "", rootSchema = schema) {
  const errors = [];
  const at = pointer || "(root)";

  if (!schema || typeof schema !== "object") {
    return [`${at}: schema is not an object -- refusing to report valid against a schema that is not one`];
  }
  // A collection may embed a reusable schema with its own local $defs.
  const effectiveRoot = schema.$id && schema.$defs ? schema : rootSchema;
  if (!pointer) {
    if (Object.isFrozen(schema)) {
      if (!inspectedSchemas.has(schema)) inspectedSchemas.set(schema, inspectSchema(schema, at));
      append(errors, inspectedSchemas.get(schema));
    } else append(errors, inspectSchema(schema, at));
  }
  if (errors.length) return errors; // an unsound schema cannot produce a trustworthy verdict

  if (schema.$ref !== undefined) {
    // "Sibling.schema.json#/pointer" resolves the pointer inside the sibling schema, which is also the root for its own local refs.
    const split = typeof schema.$ref === "string" ? /^([^#]+)(#\/.*)$/.exec(schema.$ref) : null;
    const siblingRoot = split ? resolveSiblingSchema(split[1]) : null;
    const sibling = split ? (siblingRoot && resolveLocalRef(siblingRoot, split[2])) : resolveSiblingSchema(schema.$ref);
    const target = sibling || (split ? null : resolveLocalRef(effectiveRoot, schema.$ref));
    if (!target) return [`${at}: unsupported or unresolved local schema reference ${JSON.stringify(schema.$ref)}`];
    append(errors, validate(value, target, pointer, split ? siblingRoot : sibling || effectiveRoot));
  }

  if (schema.type !== undefined) {
    const expected = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!expected.some((t) => matchesType(value, t))) {
      return [`${at}: expected ${expected.join(" or ")}, got ${typeOf(value)}`];
    }
  }

  if (schema.enum !== undefined && !schema.enum.some((allowed) => allowed === value)) {
    errors.push(`${at}: ${JSON.stringify(value)} is not one of ${JSON.stringify(schema.enum)}`);
  }
  if (schema.const !== undefined && !isDeepStrictEqual(value, schema.const)) {
    errors.push(`${at}: ${JSON.stringify(value)} does not equal the required constant ${JSON.stringify(schema.const)}`);
  }

  if (schema.format === "date-time" && typeOf(value) === "string" &&
      (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/i.test(value) || !Number.isFinite(Date.parse(value)))) {
    errors.push(`${at}: ${JSON.stringify(value)} is not a valid date-time`);
  }
  if (schema.format === "uri" && typeOf(value) === "string") {
    try { new URL(value); } catch { errors.push(`${at}: ${JSON.stringify(value)} is not an absolute URI`); }
  }

  if (typeOf(value) === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      errors.push(`${at}: string is ${value.length} character(s), minimum ${schema.minLength}`);
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      errors.push(`${at}: string is ${value.length} character(s), maximum ${schema.maxLength}`);
    }
    if (schema.pattern !== undefined && !new RegExp(schema.pattern).test(value)) {
      errors.push(`${at}: ${JSON.stringify(value)} does not match ${schema.pattern}`);
    }
  }

  if (typeOf(value) === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${at}: ${value} is below minimum ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${at}: ${value} is above maximum ${schema.maximum}`);
    if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) errors.push(`${at}: ${value} is not above exclusive minimum ${schema.exclusiveMinimum}`);
  }

  if (typeOf(value) === "array") {
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      errors.push(`${at}: array has ${value.length} item(s), minimum ${schema.minItems}`);
    }
    if (schema.maxItems !== undefined && value.length > schema.maxItems) {
      errors.push(`${at}: array has ${value.length} item(s), maximum ${schema.maxItems}`);
    }
    if (schema.items) {
      value.forEach((item, index) => append(errors, validate(item, schema.items, `${pointer}/${index}`, effectiveRoot)));
    }
    if (schema.uniqueItems && value.some((item, index) => value.slice(0, index).some(previous => isDeepStrictEqual(previous, item)))) {
      errors.push(`${at}: array items must be unique`);
    }
  }

  if (schema.oneOf !== undefined && Array.isArray(schema.oneOf)) {
    const matching = schema.oneOf.filter(branch => validate(value, branch, pointer, effectiveRoot).length === 0).length;
    if (matching !== 1) errors.push(`${at}: value must match exactly one oneOf branch; matched ${matching}`);
  }

  if (Array.isArray(schema.allOf)) for (const branch of schema.allOf) append(errors, validate(value, branch, pointer, effectiveRoot));
  if (schema.if !== undefined) {
    const branch = validate(value, schema.if, pointer, effectiveRoot).length === 0 ? schema.then : schema.else;
    if (branch !== undefined) append(errors, validate(value, branch, pointer, effectiveRoot));
  }

  if (typeOf(value) === "object") {
    if (schema.minProperties !== undefined && Object.keys(value).length < schema.minProperties) {
      errors.push(`${at}: object has ${Object.keys(value).length} propert(ies), minimum ${schema.minProperties}`);
    }
    for (const key of schema.required || []) {
      // Present-but-undefined is absent. JSON.parse cannot produce it, but a caller validating an
      // in-memory object can, and treating it as present would pass a field nothing can read.
      if (value[key] === undefined) errors.push(`${at}: missing required property "${key}"`);
    }
    for (const [key, subSchema] of Object.entries(schema.properties || {})) {
      if (value[key] !== undefined) append(errors, validate(value[key], subSchema, `${pointer}/${key}`, effectiveRoot));
    }
    const patternEntries = compiledPatterns(schema);
    const matchesPattern = key => patternEntries.some(([re]) => re.test(key));
    for (const key of Object.keys(value)) {
      for (const [re, subSchema] of patternEntries) if (re.test(key)) append(errors, validate(value[key], subSchema, `${pointer}/${key}`, effectiveRoot));
    }
    if (schema.additionalProperties === false) {
      const declared = new Set(Object.keys(schema.properties || {}));
      for (const key of Object.keys(value)) {
        if (!declared.has(key) && !matchesPattern(key)) errors.push(`${at}: unexpected property "${key}"`);
      }
    } else if (schema.additionalProperties && typeof schema.additionalProperties === "object") {
      const declared = new Set(Object.keys(schema.properties || {}));
      for (const key of Object.keys(value)) {
        if (!declared.has(key) && !matchesPattern(key)) append(errors, validate(value[key], schema.additionalProperties, `${pointer}/${key}`, effectiveRoot));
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
