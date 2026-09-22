import { baseInput, hashField, isObject, requireSucceeded } from "../../S08/media-provider-preflight/media_common.mjs";

export const ROUTING_SCHEMA_VERSION = 1;
export const ROUTE_TYPES = Object.freeze({
  SEMANTIC_REVIEW: "semantic-review",
  REPAIR: "repair",
  FRESH_FINAL_VERIFICATION: "fresh-final-verification"
});

export function validateRunSummaryRoutingInput(input = {}) {
  const errors = [];
  baseInput(input, "S26", errors);
  const assembly = input.assembly ?? input.run;
  requireSucceeded(assembly, "S25", "assembly", errors);
  hashField(assembly?.runSummaryHash, "assembly.runSummaryHash", errors);
  if (!isObject(assembly?.runSummary)) errors.push("assembly.runSummary must be an object");
  if (isObject(assembly?.runSummary)) {
    if (assembly.runSummary.current !== true) errors.push("assembly.runSummary must be current");
    if (assembly.runSummary.runIdentity !== input.runIdentity) errors.push("runSummary.runIdentity mismatch");
    if (assembly.runSummary.episodeIdentity !== input.episodeIdentity) errors.push("runSummary.episodeIdentity mismatch");
  }
  if (input.currentEvidence !== undefined && !isObject(input.currentEvidence)) errors.push("currentEvidence must be an object");
  if (input.currentEvidence?.runSummaryHash !== undefined && input.currentEvidence.runSummaryHash !== assembly?.runSummaryHash) errors.push("currentEvidence.runSummaryHash mismatch");
  return { valid: errors.length === 0, errors };
}

export function validateRunSummaryRoutingOutput(output = {}) {
  const errors = [];
  if (!isObject(output)) return { valid: false, errors: ["output must be an object"] };
  if (output.schemaVersion !== ROUTING_SCHEMA_VERSION) errors.push("schemaVersion mismatch");
  if (output.stageId !== "S26") errors.push("stageId must be S26");
  if (output.status !== "succeeded") errors.push("status must be succeeded");
  if (!Object.values(ROUTE_TYPES).includes(output.route)) errors.push("route is not permitted");
  if (!isObject(output.routing)) errors.push("routing must be an object");
  hashField(output.routeHash, "routeHash", errors);
  hashField(output.runSummaryHash, "runSummaryHash", errors);
  return { valid: errors.length === 0, errors };
}

