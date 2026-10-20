import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {buildCandidates, deriveArchiveTerms, parseSlate, proposeCandidates} from "./lib/topic_candidates.mjs";
import {runAuthoring} from "./lib/author_episode.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const episode = "EP900";
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const put = (root, relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
  return file;
};

const slateFixture = `# First 10 video slate — Titanic Works

| # | Working title | Format / target | Momentum and overlap note |
|---:|---|---|---|
| **1** | **How Engineers Built the Iron Bridge** | 18–22 min · archive-led construction history | Official archive and a clear engineering story. |
| **2** | **The River That Rewired the Valley** | 16–20 min · mechanism map story | A strong format fit. |
| 3 | Unmade topic | 15 min · case file | Hold for a later run. |
`;

function researchFixture() {
  return {
    keywords: new Map([
      ["iron bridge", {seedKeyword: {keyword: "Iron Bridge", overall: 70}, relatedKeywords: []}],
      ["planned dam", {seedKeyword: {keyword: "Planned Dam", overall: 30}, relatedKeywords: []}],
    ]),
    outliers: [
      {videoId: "video-good", title: "Iron Bridge documentary", views: 200000, breakoutScore: 9.5, keyword: "iron bridge"},
      {videoId: "video-other", title: "Bridge construction", views: 100000, breakoutScore: 5, keyword: "iron bridge"},
    ],
    inputs: [],
    providerErrors: [],
  };
}

function testSlateParsing() {
  assert.deepEqual(parseSlate(slateFixture), [
    {rank: 1, title: "How Engineers Built the Iron Bridge", format: "18–22 min · archive-led construction history"},
    {rank: 2, title: "The River That Rewired the Valley", format: "16–20 min · mechanism map story"},
    {rank: 3, title: "Unmade topic", format: "15 min · case file"},
  ]);
}

async function testCandidateEvidenceGuards() {
  const calls = [];
  const result = await proposeCandidates({
    research: researchFixture(),
    slate: parseSlate(slateFixture),
    produced: ["THE RIVER THAT REWIRED THE VALLEY", "ALREADY BUILT"],
    callModel: async (task, prompt) => {
      calls.push({task, prompt});
      return JSON.stringify({candidates: [
        {title: "Iron Bridge: The Span That Changed Engineering", subject: "Iron Bridge", keywords: ["IRON BRIDGE"], outlierKeywords: ["iron bridge"], policyText: "", evidenceVideoIds: ["video-good"], slateRank: null},
        {title: "Invented citation", subject: "Invented Bridge", keywords: ["iron bridge"], outlierKeywords: [], evidenceVideoIds: ["not-in-research"], slateRank: null},
        {title: "Unknown demand", subject: "Unknown Dam", keywords: ["unknown keyword"], outlierKeywords: [], evidenceVideoIds: [], slateRank: null},
        {title: "Already produced", subject: "already built", keywords: [], outlierKeywords: [], evidenceVideoIds: [], slateRank: null},
      ]});
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].task, "topic-candidates");
  const modelInput = JSON.parse(calls[0].prompt.user);
  assert.equal(modelInput.outliers[0].videoId, "video-good");
  assert.equal(modelInput.keywordSeeds.length, 2);
  assert.ok(result.some(row => row.slateRank === 1), "the remaining planned slate topic is retained");
  assert.ok(!result.some(row => row.slateRank === 2), "a produced slate topic is omitted");
  assert.ok(!result.some(row => row.subject === "Invented Bridge"));
  assert.ok(!result.some(row => row.subject === "Unknown Dam"));
  assert.ok(!result.some(row => row.subject === "already built"));
  const accepted = result.find(row => row.subject === "Iron Bridge");
  assert.deepEqual(accepted.keywords, ["iron bridge"]);
  assert.deepEqual(accepted.evidenceVideoIds, ["video-good"]);
  const slateFallback = result.find(row => row.slateRank === 1);
  assert.equal(slateFallback.title, "How Engineers Built the Iron Bridge");
  assert.deepEqual(slateFallback.keywords, [], "slate fallback with no exact demand key remains no-demand-data");
  assert.ok(result.some(row => row.slateRank === 3 && row.title === "Unmade topic"));
}

function entityFixture({inception = "+1880-01-01T00:00:00Z", opening = "+1882-01-01T00:00:00Z"} = {}) {
  return {
    id: "Q100",
    labels: {en: {value: "Iron Bridge"}},
    aliases: {en: [{value: "Old Iron Bridge"}, {value: "Iron Span"}, {value: "Bridge of Iron"}, {value: "Fourth alias"}]},
    descriptions: {en: {value: "bridge in Example"}},
    claims: {
      P31: [{mainsnak: {datavalue: {value: {id: "Q123"}}}}],
      P625: [{mainsnak: {datavalue: {value: {latitude: 52, longitude: -2}}}}],
      P131: [{mainsnak: {datavalue: {value: {id: "Q200"}}}}],
      P276: [{mainsnak: {datavalue: {value: {id: "Q201"}}}}],
      P571: [{mainsnak: {datavalue: {value: {time: inception}}}}],
      P1619: [{mainsnak: {datavalue: {value: {time: opening}}}}],
    },
  };
}

function fixtureFetch({entity = entityFixture()} = {}) {
  return async urlValue => {
    const url = new URL(urlValue);
    const action = url.searchParams.get("action");
    if (action === "wbsearchentities") return {search: [{id: "Q100", label: "Iron Bridge", description: "bridge in Example"}]};
    if (action === "wbgetentities") {
      const ids = url.searchParams.get("ids").split("|");
      if (ids.includes("Q100")) return {entities: {Q100: entity}};
      return {entities: {Q200: {labels: {en: {value: "Example County"}}}, Q201: {labels: {en: {value: "Iron Bridge Visitor Centre"}}}}};
    }
    throw new Error(`unexpected Wikidata request: ${url}`);
  };
}

async function testWikidataTermsAndFallback() {
  const terms = await deriveArchiveTerms({subject: "Iron Bridge", fetchJson: fixtureFetch()});
  assert.deepEqual(terms.terms.slice(0, 4), [
    {term: "Iron Bridge", kind: "entity", from: "1880", to: "1882"},
    {term: "Old Iron Bridge", kind: "entity"},
    {term: "Iron Span", kind: "entity"},
    {term: "Bridge of Iron", kind: "entity"},
  ]);
  assert.ok(terms.terms.some(row => row.term === "Example County" && row.kind === "place"));
  assert.ok(terms.terms.some(row => row.term === "Iron Bridge Visitor Centre" && row.kind === "place"));
  assert.deepEqual(terms.terms.at(-1), {term: "1880-1882", kind: "period", from: "1880", to: "1882"});

  const openingOnly = await deriveArchiveTerms({subject: "Iron Bridge", fetchJson: fixtureFetch({entity: entityFixture({inception: null, opening: "+1882-01-01T00:00:00Z"})})});
  assert.equal(openingOnly.terms[0].from, "1882", "P1619 supplies a period when P571/P580 are absent");
  assert.equal(openingOnly.terms[0].to, "1882");

  const none = await deriveArchiveTerms({subject: "No Wikidata Match", fetchJson: async () => ({search: []})});
  assert.deepEqual(none, {terms: [{term: "No Wikidata Match", kind: "entity"}], notes: ["wikidata-no-match"]});
}

async function testProbeReuseByTermsHash() {
  const root = makeTestTempDir("w690p-probe-");
  try {
    const research = researchFixture();
    const slate = [];
    let probeCalls = 0;
    let opening = "+1882-01-01T00:00:00Z";
    const callModel = async () => JSON.stringify({candidates: [
      {title: "Iron Bridge Engineering Story", subject: "Iron Bridge", keywords: ["iron bridge"], outlierKeywords: ["iron bridge"], evidenceVideoIds: ["video-good"], policyText: "", slateRank: null},
    ]});
    const probe = async ({termsFile, outDir}) => {
      probeCalls += 1;
      const terms = JSON.parse(fs.readFileSync(termsFile, "utf8")).terms;
      put(root, path.relative(root, path.join(outDir, "archive_pull.json")), {schemaVersion: "ArchivePullV1", terms});
    };
    const run = async () => buildCandidates({episode, research, slate, produced: [], callModel,
      fetchJson: fixtureFetch({entity: entityFixture({opening})}), probe, root});
    const first = await run();
    assert.equal(probeCalls, 1);
    assert.equal(first[0].pull, `build/runtime/evidence/${episode}/topics/iron-bridge-engineering-story/archive_pull.json`);
    await run();
    assert.equal(probeCalls, 1, "an archive pull with the same canonical terms hash is reused");
    opening = "+1883-01-01T00:00:00Z";
    await run();
    assert.equal(probeCalls, 2, "changed derived terms trigger a new probe");
    assert.ok(fs.existsSync(path.join(root, `research/${episode}/topic_candidates.json`)));
    assert.ok(fs.existsSync(path.join(root, `research/${episode}/terms/iron-bridge-engineering-story.json`)));
  } finally { removeTempDirSafe(root); }
}

async function testA01SlateCommandPlan() {
  const root = makeTestTempDir("w690p-authoring-");
  try {
    put(root, "production/AUTHORING_MAP.json", fs.readFileSync(path.join(ROOT, "production/AUTHORING_MAP.json"), "utf8"));
    put(root, "build/config/platform_compliance_policy.json", {sensitive: {titleThumbnailForbiddenTerms: []}});
    put(root, "research/inputs/seed.json", {fixture: true});
    put(root, "research/terms.json", {terms: [{term: "Iron Bridge", kind: "entity"}]});
    put(root, "research/channel-slate.md", slateFixture);
    let plan;
    await assert.rejects(runAuthoring({root, episode, channel: "fixture-channel",
      inputs: {research: ["research/inputs"], terms: "research/terms.json", slate: "research/channel-slate.md"},
      run: async ({stageId, commands}) => { if (stageId === "A01") plan = commands; return {exitCode: 17}; },
    }), error => error.stageId === "A01");
    assert.deepEqual(plan, [
      {executable: "build/tools/topic_candidates.mjs", args: ["--episode", episode, "--research", "research/inputs", "--slate", "research/channel-slate.md"]},
      {executable: "build/tools/topic_select.mjs", args: ["--candidates", `research/${episode}/topic_candidates.json`, "--research", "research/inputs", "--episode", episode]},
    ]);
    assert.match(fs.readFileSync(path.join(ROOT, "build/tools/author_episode.mjs"), "utf8"), /"--slate"/);
  } finally { removeTempDirSafe(root); }
}

testSlateParsing();
await testCandidateEvidenceGuards();
await testWikidataTermsAndFallback();
await testProbeReuseByTermsHash();
await testA01SlateCommandPlan();
console.log("test_w690p_topic_candidates: PASS");
