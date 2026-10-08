import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {ARTIFACT_SET_SCHEMA, buildArtifactSetSchema} from "./lib/artifact_set_schema.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

test("PipelineArtifactSetV1 embeds exactly the standalone item schemas", () => {
  const current = JSON.parse(fs.readFileSync(path.join(root, ARTIFACT_SET_SCHEMA), "utf8"));
  assert.deepEqual(current, buildArtifactSetSchema(root), "run: node -e \"import('./build/tools/lib/artifact_set_schema.mjs').then(m=>m.syncArtifactSetSchema(process.cwd()))\"");
});
