// PipelineArtifactSetV1 embeds one item schema per artifact kind. The standalone schema file is the
// single source of truth; hand-synced embedded copies drifted repeatedly (W367, W420), so the embedded
// branches are regenerated from the standalone files and test_artifact_set_schema_sync.mjs fails on drift.
import fs from "node:fs";
import path from "node:path";

export const ARTIFACT_SET_SCHEMA = "build/schemas/PipelineArtifactSetV1.schema.json";

const standaloneName = itemSchema => {
  const id = String(itemSchema?.$id || "").split("/").pop().replace(/\.schema\.json$/, "");
  return id ? `build/schemas/${id}.schema.json` : null;
};

/** Returns the artifact-set schema with every embedded branch replaced by its standalone file. */
export function buildArtifactSetSchema(root) {
  const set = JSON.parse(fs.readFileSync(path.join(root, ARTIFACT_SET_SCHEMA), "utf8"));
  for (const branch of set.oneOf) {
    const relative = standaloneName(branch.properties?.items?.items);
    if (!relative || !fs.existsSync(path.join(root, relative))) continue;
    branch.properties.items.items = JSON.parse(fs.readFileSync(path.join(root, relative), "utf8"));
  }
  return set;
}

export function syncArtifactSetSchema(root) {
  const next = `${JSON.stringify(buildArtifactSetSchema(root), null, 2)}\n`, file = path.join(root, ARTIFACT_SET_SCHEMA);
  const changed = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n") !== next;
  if (changed) fs.writeFileSync(file, next);
  return {changed};
}
