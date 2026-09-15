import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {test} from "node:test";
import {fileURLToPath, pathToFileURL} from "node:url";

const ROOT = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const TARGET = path.join(ROOT, "build", "tools", "fetch_history_media.mjs");

test("fetch history identity helpers are import-safe and episode-scoped", async () => {
  const originalArgv = process.argv;
  const originalFetch = globalThis.fetch;
  const writeMethods = ["appendFileSync", "createWriteStream", "mkdirSync", "renameSync", "rmSync", "writeFile", "writeFileSync"];
  const originals = Object.fromEntries(writeMethods.map(name => [name, fs[name]]));
  const fail = () => { throw new Error("import-time write/network side effect"); };
  process.argv = [process.execPath, "C:\\codex-import-probe.mjs", "--candidates"];
  globalThis.fetch = fail;
  for (const name of writeMethods) fs[name] = fail;

  let helpers;
  try {
    helpers = await import(`${pathToFileURL(TARGET).href}?identity-import-safe=1`);
  } finally {
    process.argv = originalArgv;
    globalThis.fetch = originalFetch;
    for (const name of writeMethods) fs[name] = originals[name];
  }

  assert.equal(typeof helpers.sourcingKeyOf, "function");
  assert.equal(typeof helpers.priorRecordMatchesEpisode, "function");

  const item = {
    beatId: "beat-1", allocationId: "allocation-1", rung: 1, tier: "owned",
    lane: "image", productionClass: "evidence", mediaType: "image",
    timelineStartSec: 0, timelineEndSec: 4, mustShow: ["a product"],
    mustAvoid: [], narrativeContext: "context", visualIntent: "product",
    searchPasses: [], fallbackLadder: [], outcome: "selected"
  };
  const ep2 = helpers.sourcingKeyOf(item, {episode: "EP002", corpusFingerprint: "f".repeat(64)});
  const ep2Again = helpers.sourcingKeyOf(item, {episode: "EP002", corpusFingerprint: "f".repeat(64)});
  const ep3 = helpers.sourcingKeyOf(item, {episode: "EP003", corpusFingerprint: "f".repeat(64)});
  assert.equal(ep2, ep2Again, "same episode and corpus must be deterministic");
  assert.notEqual(ep2, ep3, "different episodes must not collide");

  assert.equal(helpers.priorRecordMatchesEpisode({episode: "EP002"}, "EP002"), true);
  assert.equal(helpers.priorRecordMatchesEpisode({episode: "EP003"}, "EP002"), false);
  assert.equal(helpers.priorRecordMatchesEpisode({}, "EP002"), false);
  assert.equal(helpers.priorRecordMatchesEpisode(null, "EP002"), false);
  assert.equal(helpers.priorRecordMatchesEpisode([], "EP002"), false);

  const source = fs.readFileSync(TARGET, "utf8");
  assert.match(source, /const record = \{\s*episode: plan\.episode,/s,
    "new candidate records must carry the plan episode identity");
});
