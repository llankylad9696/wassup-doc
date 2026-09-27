#!/usr/bin/env node
import assert from "node:assert/strict";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {imageGeneratorToolPath} from "./validate_architecture.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

assert.equal(
  imageGeneratorToolPath(root, "agent-space"),
  path.join(root, "build", "tools", "generate_image_agentspace.mjs"),
  "architecture validation resolves the configured Agent.Space provider to its installed generator",
);
assert.equal(
  imageGeneratorToolPath(root, "pollinations"),
  path.join(root, "build", "tools", "generate_image_pollinations.mjs"),
  "simple provider ids keep their existing exact generator mapping",
);
assert.equal(imageGeneratorToolPath(root, "missing-provider"), null);

console.log("test_validate_architecture_image_route: PASS");
