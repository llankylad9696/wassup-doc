// model3d is a materializable P-source kind: a GLB v2 or glTF JSON passes the technical probe, anything else is INVALID.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {probePSourceTechnical} from "./lib/p05_pair_checks.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const dir = makeTestTempDir("w756-model3d-");
try {
  const glb = Buffer.alloc(20); glb.write("glTF", 0, "latin1"); glb.writeUInt32LE(2, 4); glb.writeUInt32LE(20, 8);
  fs.writeFileSync(path.join(dir, "a.glb"), glb);
  fs.writeFileSync(path.join(dir, "b.gltf"), JSON.stringify({asset: {version: "2.0"}, scenes: []}));
  fs.writeFileSync(path.join(dir, "c.bin"), Buffer.from("not a model"));
  const old = Buffer.from(glb); old.writeUInt32LE(1, 4); fs.writeFileSync(path.join(dir, "d.glb"), old);
  const probe = name => probePSourceTechnical({file: path.join(dir, name), kind: "model3d", sourceRefs: ["https://sketchfab.com/3d-models/x"]});
  assert.equal(probe("a.glb").status, "PASS"); assert.equal(probe("a.glb").measured.format, "glb");
  assert.equal(probe("b.gltf").status, "PASS"); assert.equal(probe("b.gltf").measured.format, "gltf");
  assert.equal(probe("c.bin").status, "INVALID");
  assert.equal(probe("d.glb").status, "INVALID");
  const schema = JSON.parse(fs.readFileSync(new URL("../schemas/PCandidateMaterializationV1.schema.json", import.meta.url), "utf8"));
  assert.ok(schema.properties.mediaKind.enum.includes("model3d"), "materialization schema admits model3d");
  console.log("test_w756_model3d_probe: PASS");
} finally { removeTempDirSafe(dir); }
