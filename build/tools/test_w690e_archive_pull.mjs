import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {buildPullQueries, pullArchive, summarizePull} from "./lib/archive_pull.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const policy = JSON.parse(fs.readFileSync(path.join(ROOT, "build/config/archive_pull_policy.json"), "utf8"));
const schema = JSON.parse(fs.readFileSync(path.join(ROOT, "build/schemas/ArchivePullV1.schema.json"), "utf8"));
assert.equal(policy.schemaVersion, "ArchivePullPolicyV1");
const tempRoot = fs.mkdtempSync(path.join(ROOT, ".tmp-w690e-archive-pull-"));
const testPolicy = overrides => ({...policy, ...overrides});
const candidate = (id, providerId = "loc", mediaType = "image", extra = {}) => ({candidateId: `${providerId}:${id}`, providerRecordId: id, providerId, mediaType, title: id, ...extra});
const rawDir = name => path.join(tempRoot, name, "raw");

try {
  const fieldQueries = buildPullQueries({
    terms: [{term: "Hoover Dam", kind: "entity", from: 1931, to: 1936}],
    policy,
    mediaTypes: ["image"],
  });
  const iaQuery = fieldQueries.find(row => row.providerId === "internet-archive");
  assert.ok(iaQuery);
  assert.equal(iaQuery.nativeQuery.params.q, '(title:("Hoover Dam") OR subject:("Hoover Dam")) AND year:[1931 TO 1936]');
  const naraCollection = buildPullQueries({terms: [{term: "Record Group 115", kind: "collection", recordGroupNumber: "115"}], policy, mediaTypes: ["image"]})
    .find(row => row.providerId === "nara");
  assert.equal(naraCollection.nativeQuery.params.q, '"Record Group 115"');
  assert.equal(naraCollection.nativeQuery.params.title, "Record Group 115");
  assert.equal(naraCollection.nativeQuery.params.recordGroupNumber, "115");

  let noCursorCalls = 0;
  const noCursor = await pullArchive({
    root: tempRoot,
    terms: [{term: "dam archive", kind: "entity"}],
    policy: testPolicy({providers: ["loc"], maxPagesPerQuery: 4}),
    rawDir: rawDir("no-cursor"),
    searchPage: async () => { noCursorCalls++; return {candidates: [candidate("one")], totalAvailable: 1, page: {nextCursor: null}}; },
  });
  assert.equal(noCursorCalls, 3);
  assert.ok(noCursor.queries.every(row => row.pages === 1));

  let cappedPageCalls = 0;
  const pageCap = await pullArchive({
    root: tempRoot,
    terms: [{term: "dam archive", kind: "entity"}],
    policy: testPolicy({providers: ["loc"], maxPagesPerQuery: 2}),
    rawDir: rawDir("page-cap"),
    searchPage: async (_provider, _term, options) => {
      cappedPageCalls++;
      const pageNo = Number(options.cursor || 1);
      return {candidates: [candidate(`p${pageNo}`)], totalAvailable: 20, page: {nextCursor: pageNo + 1}};
    },
  });
  assert.equal(cappedPageCalls, 6);
  assert.ok(pageCap.queries.every(row => row.pages === 2));

  let itemCapCalls = 0;
  const itemCap = await pullArchive({
    root: tempRoot,
    terms: [{term: "dam archive", kind: "entity"}, {term: "reservoir records", kind: "entity"}],
    policy: testPolicy({providers: ["loc"], maxItemsPerProvider: 1}),
    rawDir: rawDir("item-cap"),
    searchPage: async () => { itemCapCalls++; return {candidates: [candidate("one"), candidate("two")], totalAvailable: 2, page: {nextCursor: "later"}}; },
  });
  assert.equal(itemCapCalls, 1);
  assert.equal(itemCap.items.length, 1);

  const duplicate = await pullArchive({
    root: tempRoot,
    terms: [{term: "Hoover Dam", kind: "entity"}, {term: "Boulder Dam", kind: "entity"}],
    policy: testPolicy({providers: ["loc"]}),
    rawDir: rawDir("duplicates"),
    searchPage: async () => ({candidates: [candidate("record-shared")], totalAvailable: 1, page: {nextCursor: null}}),
  });
  assert.equal(duplicate.items.length, 1);
  assert.equal(duplicate.items[0].matchedTerms.length, 2);
  const duplicateImageIds = buildPullQueries({terms: duplicate.terms, policy: testPolicy({providers: ["loc"]}), mediaTypes: ["image"]}).map(row => row.queryId);
  assert.ok(duplicateImageIds.every(queryId => duplicate.items[0].queryIds.includes(queryId)));

  const providerFailure = await pullArchive({
    root: tempRoot,
    terms: [{term: "archival dam", kind: "entity"}],
    policy: testPolicy({providers: ["loc", "dpla"]}),
    env: {DEMO_SECRET: "never-persist-this"},
    rawDir: rawDir("provider-error"),
    searchPage: async providerId => {
      if (providerId === "loc") throw Object.assign(new Error("request failed with token never-persist-this"), {code: "TEST_PROVIDER_ERROR"});
      return {candidates: [candidate("dpla-item", "dpla")], totalAvailable: 1, page: {nextCursor: null}};
    },
  });
  assert.equal(providerFailure.queries.find(row => row.providerId === "loc").error.code, "TEST_PROVIDER_ERROR");
  assert.equal(providerFailure.queries.find(row => row.providerId === "loc").error.message.includes("never-persist-this"), false);
  assert.equal(providerFailure.summary.providers.loc.errors, 3);
  assert.equal(providerFailure.summary.providers.dpla.items, 1);

  const truncated = await pullArchive({
    root: tempRoot,
    terms: [{term: "oversized record", kind: "entity"}],
    policy: testPolicy({providers: ["loc"], rawResponseMaxBytes: 220}),
    rawDir: rawDir("truncated"),
    searchPage: async (_provider, _term, options) => ({
      rawResponseHash: "a".repeat(64),
      totalAvailable: 1,
      responseShape: "fixture",
      page: {cursor: options.cursor, nextCursor: null, rawResponseHash: "a".repeat(64)},
      candidates: [candidate("oversized", "loc", "image", {description: "x".repeat(4000)})],
    }),
  });
  const truncatedFiles = [];
  for (const providerId of fs.readdirSync(rawDir("truncated"))) {
    truncatedFiles.push(...fs.readdirSync(path.join(rawDir("truncated"), providerId)).map(file => path.join(rawDir("truncated"), providerId, file)));
  }
  assert.equal(truncatedFiles.length, 3);
  const rawText = fs.readFileSync(truncatedFiles[0], "utf8");
  assert.ok(Buffer.byteLength(rawText, "utf8") <= 220);
  assert.equal(JSON.parse(rawText).truncated, true);

  for (const pull of [noCursor, pageCap, itemCap, duplicate, providerFailure, truncated]) {
    const errors = validateSchema(pull, schema);
    assert.deepEqual(errors, [], errors.join("; "));
  }
  assert.deepEqual(summarizePull(duplicate), duplicate.summary);
  console.log("W690e ARCHIVE PULL PASS");
} finally {
  fs.rmSync(tempRoot, {recursive: true, force: true});
}
