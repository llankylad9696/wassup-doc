import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DEFAULT_WORKER_PROMPT_VERSION, normalizeWorkerPromptVersion } from "./lib/worker_prompt_identity.mjs";

assert.equal(normalizeWorkerPromptVersion("episode-artifact-v2-production-content"), "episode-artifact-v2-production-content");
assert.equal(normalizeWorkerPromptVersion("  qualification.v1  "), "qualification.v1");
for (const invalid of ["", null, "../escape", "line\nfeed", "x".repeat(122), "agent space"]) {
  assert.equal(normalizeWorkerPromptVersion(invalid), DEFAULT_WORKER_PROMPT_VERSION, `invalid prompt version must use the stable default: ${String(invalid)}`);
}

const bridge = fs.readFileSync(path.join(process.cwd(), "build/tools/episode_worker_bridge.mjs"), "utf8");
assert.match(bridge, /promptVersion:normalizeWorkerPromptVersion\(task\.promptVersion\)/, "bridge must propagate the caller prompt version through the worker-task identity");
assert.match(bridge, /worker_prompt_identity\.mjs/, "bridge must use the bounded prompt-version normalizer");
console.log("test_worker_prompt_identity: PASS (bounded propagation and stable default; no provider calls)");

