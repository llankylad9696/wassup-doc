import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {test} from "node:test";
import {fileURLToPath, pathToFileURL} from "node:url";
import {adaptiveSearchCoverage} from "./lib/sourcing_policy.mjs";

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
  const episodeId = number => `EP${String(number).padStart(3, "0")}`;
  const episodeA = episodeId(2);
  const episodeB = episodeId(3);
  const ep2 = helpers.sourcingKeyOf(item, {episode: episodeA, corpusFingerprint: "f".repeat(64)});
  const ep2Again = helpers.sourcingKeyOf(item, {episode: episodeA, corpusFingerprint: "f".repeat(64)});
  const ep3 = helpers.sourcingKeyOf(item, {episode: episodeB, corpusFingerprint: "f".repeat(64)});
  assert.equal(ep2, ep2Again, "same episode and corpus must be deterministic");
  assert.notEqual(ep2, ep3, "different episodes must not collide");
  const narrativeItem = {...item, visualRole: "narrative-broll", genericStockVideoQueries: ["engine room documentary footage"]};
  const narrativeKey = helpers.sourcingKeyOf(narrativeItem, {episode: episodeA, corpusFingerprint: "f".repeat(64)});
  assert.notEqual(narrativeKey, ep2, "new narrative video query policy invalidates prior item-level candidate reuse");
  assert.equal(JSON.parse(narrativeKey).candidateRankingVersion, 7, "unrelated sourcing identities retain their established version");
  assert.equal(JSON.parse(narrativeKey).narrativeStockVideoPolicyVersion, 1);
  assert.match(JSON.parse(ep2).reuseIdentitySha256, /^[a-f0-9]{64}$/i, "S12 item reuse includes the shared engine/route/config/input identity");
  const outcomeOnly = helpers.sourcingKeyOf({...item, outcome: "documented-miss"}, {episode: episodeA, corpusFingerprint: "f".repeat(64)});
  assert.equal(JSON.parse(outcomeOnly).reuseIdentitySha256, JSON.parse(ep2).reuseIdentitySha256, "outcome-only correction preserves the shared sourcing identity");

  assert.equal(helpers.priorRecordMatchesEpisode({episode: episodeA}, episodeA), true);
  assert.equal(helpers.priorRecordMatchesEpisode({episode: episodeB}, episodeA), false);
  assert.equal(helpers.priorRecordMatchesEpisode({}, episodeA), false);
  assert.equal(helpers.priorRecordMatchesEpisode(null, episodeA), false);
  assert.equal(helpers.priorRecordMatchesEpisode([], episodeA), false);

  const oneProvider = Array.from({length: 4}, (_, index) => ({id: `same-${index}`, provider: "pexels", queryRole: "literal-subject"}));
  assert.equal(adaptiveSearchCoverage(oneProvider, {minimumCandidates: 4, expectedProviders: ["pexels", "pixabay"], queryRoles: ["literal-subject", "visible-action"]}).complete, false,
    "adaptive acquisition continues when the candidate count is high but provider/query diversity is missing");
  const diverse = [
    {id: "a", provider: "pexels", queryRole: "literal-subject"},
    {id: "b", provider: "pexels", queryRole: "visible-action"},
    {id: "c", provider: "pixabay", queryRole: "literal-subject"},
    {id: "d", provider: "pixabay", queryRole: "visible-action"},
    {id: "a-duplicate", downloadUrl: "a", provider: "pixabay", queryRole: "contextual-substitute"},
  ];
  const covered = adaptiveSearchCoverage(diverse, {minimumCandidates: 4, expectedProviders: ["pexels", "pixabay"], queryRoles: ["literal-subject", "visible-action", "contextual-substitute"]});
  assert.equal(covered.complete, true, "adaptive acquisition may stop when unique comparisons, provider spread, and query-role spread are satisfied");
  assert.equal(covered.candidateCount, 4, "duplicate provider URLs do not inflate the comparison floor");

  const source = fs.readFileSync(TARGET, "utf8");
  assert.match(source, /const record = \{\s*episode: plan\.episode,/s,
    "new candidate records must carry the plan episode identity");
  assert.match(source, /writeJson\(path\.join\(REVIEW, "candidate_identity\.json"\), candidateBatchSemanticBinding\(sheet\)\)/,
    "S12 publishes the semantic identity sidecar for downstream enrichment-safe recovery");
});
