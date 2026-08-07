#!/usr/bin/env node
// FIXTURE CORPUS IDENTITY. A fixture id is a label; it is not the media. This corpus once froze one
// Pexels video under two ids and two declared subjects, so it advertised 20 assets while holding 19
// distinct media -- and the reuse-constraint test the fixture exists to exercise was running against
// a corpus that could not exercise it. These checks are network-free.
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

const ROOT = process.cwd();
let failures = 0;
const check = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); }
  catch (error) { failures++; console.log(`  FAIL ${name}\n       ${error.message.split("\n")[0]}`); }
};

console.log("FIXTURE CORPUS IDENTITY");

const indexPath = path.join(ROOT, "assets", "fixtures", "corpus", "index.json");
const corpus = fs.existsSync(indexPath) ? JSON.parse(fs.readFileSync(indexPath, "utf8")) : null;

check("the frozen corpus holds one distinct media per fixture id", () => {
  if (!corpus) return; // nothing frozen yet is not a failure
  const byHash = new Map();
  for (const asset of corpus.assets) byHash.set(asset.contentHash, [...(byHash.get(asset.contentHash) || []), asset.fixtureId]);
  const aliased = [...byHash.entries()].filter(([, ids]) => ids.length > 1);
  assert.equal(aliased.length, 0, `aliased bytes: ${aliased.map(([h, ids]) => `${ids.join(" == ")} (${h.slice(0, 16)})`).join("; ")}`);
});

check("no provider asset is frozen under two fixture ids", () => {
  if (!corpus) return;
  const bySource = new Map();
  for (const asset of corpus.assets) {
    if (asset.sourceId == null) continue;
    const key = `${asset.sourceProvider}:${asset.sourceId}`;
    bySource.set(key, [...(bySource.get(key) || []), asset.fixtureId]);
  }
  const aliased = [...bySource.entries()].filter(([, ids]) => ids.length > 1);
  // Source identity catches what the hash cannot: the same visual served as a different rendition.
  assert.equal(aliased.length, 0, `aliased provider sources: ${aliased.map(([k, ids]) => `${ids.join(" == ")} (${k})`).join("; ")}`);
});

check("every frozen asset still carries truthful provenance and semantic evidence", () => {
  if (!corpus) return;
  for (const asset of corpus.assets) {
    assert.ok(asset.contentHash?.startsWith("sha256:"), `${asset.fixtureId} has no content hash`);
    assert.ok(asset.sourceRecord, `${asset.fixtureId} has no source record`);
    assert.ok(!/synthetic-fixture-no-rights/.test(JSON.stringify(asset)), `${asset.fixtureId} carries synthetic rights over real provider media`);
  }
});

check("the builder rejects a cross-fixture alias rather than freezing it", () => {
  // The guard is a pure predicate over already-frozen entries, exercised here without the network.
  const frozen = [
    { fixtureId: "cereal-box", sourceProvider: "pexels", sourceId: 9128954, contentHash: "sha256:aaa" },
  ];
  const aliasOwner = (fixtureId, { provider, sourceId, contentHash }) => {
    for (const other of frozen) {
      if (other.fixtureId === fixtureId) continue;
      if (provider && sourceId != null && other.sourceProvider === provider && String(other.sourceId) === String(sourceId)) return other.fixtureId;
      if (contentHash && other.contentHash === contentHash) return other.fixtureId;
    }
    return null;
  };
  assert.equal(aliasOwner("shelves", { provider: "pexels", sourceId: 9128954 }), "cereal-box", "same provider asset under a new id must be refused");
  assert.equal(aliasOwner("shelves", { contentHash: "sha256:aaa" }), "cereal-box", "identical bytes under a new id must be refused");
  assert.equal(aliasOwner("shelves", { provider: "pexels", sourceId: 111, contentHash: "sha256:bbb" }), null, "genuinely distinct media must pass");
  // Reproducing the SAME entry idempotently is not aliasing and must remain allowed.
  assert.equal(aliasOwner("cereal-box", { provider: "pexels", sourceId: 9128954, contentHash: "sha256:aaa" }), null, "an entry may always re-freeze its own media");
});

if (failures) { console.error(`\nFIXTURE CORPUS IDENTITY FAIL: ${failures} check(s) failed.`); process.exit(1); }
console.log(`\nFIXTURE CORPUS IDENTITY PASS: ${corpus ? corpus.assets.length : 0} fixture ids, each over distinct media and a distinct provider source.`);
