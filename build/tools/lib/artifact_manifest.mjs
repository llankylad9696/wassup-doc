import fs from "node:fs";
import {validate as validateSchema} from "./schema_check.mjs";

const ARTIFACT_MANIFEST_SCHEMA = JSON.parse(fs.readFileSync(new URL("../../schemas/ArtifactManifestV1.schema.json", import.meta.url), "utf8"));
const CONTENT_HASH_PATTERN = /^sha256:[0-9a-f]{64}$/;

/** Derive the public artifact ID from a validated SHA-256 content hash. */
export function artifactIdFor(contentHash) {
  if (typeof contentHash !== "string" || !CONTENT_HASH_PATTERN.test(contentHash))
    throw new TypeError("contentHash must be sha256 followed by 64 lowercase hexadecimal characters");
  return `artifact-v1-${contentHash.slice("sha256:".length)}`;
}

/** Build a strict content-addressed manifest; payload bytes remain owned by the caller. */
export function createArtifactManifest(input) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new TypeError("ArtifactManifestV1 input must be an object");
  if (!Array.isArray(input.sourceRefs))
    throw new TypeError("ArtifactManifestV1 sourceRefs must be an array");

  const value = {
    schemaVersion: "ArtifactManifestV1",
    artifactId: artifactIdFor(input.contentHash),
    runId: input.runId,
    artifactType: input.artifactType,
    producerVersion: input.producerVersion,
    contentHash: input.contentHash,
    payloadSchema: input.payloadSchema,
    sourceRefs: [...new Set(input.sourceRefs)].sort(),
    metadata: input.metadata,
  };
  const result = validateArtifactManifest(value);
  if (!result.ok) throw new TypeError(`ArtifactManifestV1 failed schema validation: ${result.errors.join("; ")}`);
  return value;
}

/** Validate manifest structure and enforce the contentHash-derived artifactId relationship. */
export function validateArtifactManifest(value) {
  const errors = validateSchema(value, ARTIFACT_MANIFEST_SCHEMA);
  if (errors.length === 0 && value.artifactId !== artifactIdFor(value.contentHash))
    errors.push("(root): artifactId must equal artifact-v1- followed by the hexadecimal portion of contentHash");
  return errors.length ? {ok: false, errors} : {ok: true, value};
}
