import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {assessClaimSources, findMojibake, sourceIndependenceKey} from "./lib/claim_sources.mjs";
import {validateScriptPackage} from "./validate_script_package.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const makeSource = (id, publisher, url = `https://${id}.example.test/page`) => ({id, publisher, url, title: `${id} source`, accessedAt: "2026-10-20"});
const verifiedClaim = sourceIds => ({id: "claim-one", status: "verified", claim: "A factual claim.", sourceIds});
const assess = ({claim, sourceRows, narration = "The claim is supported.", bindings} = {}) => assessClaimSources({
  claims: [claim || verifiedClaim(sourceRows.map(source => source.id))],
  sources: {
    sources: sourceRows,
    claimBindings: bindings || [{beatId: "beat-one", claimIds: ["claim-one"], sourceIds: sourceRows.map(source => source.id)}],
  },
  beats: [{id: "beat-one", narration}],
});

const samePublisher = assess({sourceRows: [makeSource("a", "The Archive."), makeSource("b", "archive")]});
assert.equal(samePublisher.violations[0]?.rule, "two-independent-sources", "two-source rule rejects same-publisher claims");
assert.deepEqual(assess({sourceRows: [makeSource("a", "The Archive."), makeSource("b", "City Records")]}).violations, [], "two independent publishers satisfy the claim rule");
// User 2026-10-21: an uncontested fact from official primary (Tier 1) sources needs no second publisher and no spoken attribution.
assert.deepEqual(assess({sourceRows: [{...makeSource("gov", "Bureau of Reclamation"), tier: "Tier 1"}]}).violations, [], "official Tier 1 single source is verified without spoken attribution");
assert.deepEqual(assess({sourceRows: [{...makeSource("g1", "Bureau of Reclamation"), tier: "Tier 1"}, {...makeSource("g2", "Bureau of Reclamation", "https://g1.example.test/other"), tier: "Tier 1 — federal map"}]}).violations, [], "several official Tier 1 pages of one agency are verified");
assert.equal(assess({sourceRows: [{...makeSource("blog", "Some Magazine"), tier: "Tier 3"}]}).violations[0]?.rule, "two-independent-sources", "a single secondary source still needs a second publisher or attribution");
assert.equal(assess({sourceRows: [{...makeSource("gov2", "Bureau of Reclamation"), tier: "Tier 1"}, {...makeSource("blog2", "Some Magazine"), tier: "Tier 3"}].slice(1)}).violations.length, 1, "official exemption needs every cited source official");
assert.deepEqual(assess({sourceRows: [{...makeSource("blog3", "Some Magazine"), tier: "Tier 3"}], bindings: [{beatId: "beat-one", claimIds: ["other-claim"], sourceIds: []}]}).violations, [], "a ledger claim no beat cites is not a script claim");

const attributedClaim = verifiedClaim(["only"]);
attributedClaim.attribution = true;
const attributedSource = makeSource("only", "Example Archives");
const attributedBindings = [{beatId: "beat-one", claimIds: ["claim-one"], sourceIds: ["only"]}];
assert.deepEqual(assess({claim: attributedClaim, sourceRows: [attributedSource], narration: "Example Archives report the event.", bindings: attributedBindings}).violations, [], "a single source passes when its publisher is spoken in the binding beat");
assert.equal(assess({claim: attributedClaim, sourceRows: [attributedSource], narration: "The archives report the event.", bindings: attributedBindings}).violations[0]?.rule, "attributed-single-source-not-named", "an attributed single source fails when its publisher is not spoken");
assert.equal(assess({claim: attributedClaim, sourceRows: [attributedSource], narration: "Example Archives reports the event.", bindings: [
  ...attributedBindings,
  {beatId: "beat-two", claimIds: ["claim-one"], sourceIds: ["only"]},
]}).violations[0]?.rule, "attributed-single-source-not-named", "every beat binding an attributed claim must name its publisher");

assert.equal(sourceIndependenceKey({id: "nps-one", url: "https://www.nps.gov/places/one"}), "nps.gov");
assert.equal(sourceIndependenceKey({id: "nps-two", url: "https://home.nps.gov/articles/two"}), "nps.gov");
const domainFallback = assess({sourceRows: [
  {id: "nps-one", url: "https://www.nps.gov/places/one"},
  {id: "nps-two", url: "https://home.nps.gov/articles/two"},
]});
assert.equal(domainFallback.violations[0]?.rule, "two-independent-sources", "NPS subdomains group under one fallback publisher key");
assert.equal(assess({sourceRows: [{id: "missing"}]}).violations[0]?.rule, "source-missing-publisher-and-url", "a cited source without publisher or URL fails closed");

const mojibake = `${"\u00c3"} ${"\u00e2\u20ac\u0153"} ${"\u00c2 "}\uFFFD`;
assert.equal(findMojibake(mojibake).length, 4, "all specified double-encoding markers and replacement characters are found");

const tempRoot = makeTestTempDir("w690f-claim-sources-");
const episode = "EP999";
try {
  const episodeDir = path.join(tempRoot, "scripts", episode);
  fs.mkdirSync(episodeDir, {recursive: true});
  const damagedNarration = `Example Archives describe a river that reaches a ${"\u00e2\u20ac\u0153"}narrow gorge.${"\u00e2\u20ac\u009d"}`;
  const cleanBeat = {id: "beat-one", narration: damagedNarration, approxDurationSec: 8, visualAnchors: ["river", "gorge"], queryFamilies: ["river history", "gorge source"], anchors: {places: ["river"]}, sourceIds: ["only"], claimIds: ["claim-one"], sectionStart: false, visualIntent: "A river enters a narrow gorge."};
  fs.writeFileSync(path.join(episodeDir, "script.md"), `${damagedNarration}\n`);
  fs.writeFileSync(path.join(episodeDir, "narration.txt"), `${damagedNarration}\n`);
  fs.writeFileSync(path.join(episodeDir, "beats.json"), JSON.stringify({beats: [cleanBeat]}, null, 2));
  fs.writeFileSync(path.join(episodeDir, "sources.json"), JSON.stringify({
    sources: [{...makeSource("only", "Example Archives"), title: `A record ${"\u00e2\u20ac\u0094"} title`}],
    claims: [{...verifiedClaim(["only"]), attribution: true, claim: `A claim with ${"\u00c3"} damaged text.`}],
    claimBindings: [{beatId: "beat-one", claimIds: ["claim-one"], sourceIds: ["only"]}],
    unmatchedFactualSentences: [],
  }, null, 2));
  fs.writeFileSync(path.join(episodeDir, "pronunciations.json"), JSON.stringify({entries: []}));
  fs.mkdirSync(path.join(tempRoot, "metadata", episode), {recursive: true});
  fs.writeFileSync(path.join(tempRoot, "metadata", episode, "youtube.md"), "Fixture package\n");
  fs.mkdirSync(path.join(tempRoot, "build", "intelligence"), {recursive: true});
  fs.writeFileSync(path.join(tempRoot, "build", "intelligence", "channel_profile.json"), JSON.stringify({}));
  const result = validateScriptPackage({root: tempRoot, episode, locale: "en-US"});
  assert(result.errors.some(error => /text encoding damaged in sources\.json claim claim-one\.claim at \d+:/.test(error)), result.errors.join("\n"));
  assert(result.errors.some(error => /text encoding damaged in narration\.txt at \d+:/.test(error)), result.errors.join("\n"));
  assert(result.errors.some(error => /text encoding damaged in beats\.json beat beat-one\.narration at \d+:/.test(error)), result.errors.join("\n"));
  assert(result.errors.some(error => /text encoding damaged in sources\.json source only\.title at \d+:/.test(error)), result.errors.join("\n"));
} finally {
  const resolved = path.resolve(tempRoot), base = path.resolve(os.tmpdir()) + path.sep;
  if (!resolved.startsWith(base)) throw new Error(`refusing to remove fixture outside temp root: ${resolved}`);
  removeTempDirSafe(resolved);
}

const ep001FixtureRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures/w705d/ep001-package");
const ep001FixtureManifest = JSON.parse(fs.readFileSync(path.join(path.dirname(ep001FixtureRoot), "manifest.json"), "utf8"));
const ep001Files = ["sources.json", "beats.json", "narration.txt", "script.md"];
const ep001FixtureHashes = new Map(ep001FixtureManifest.ep001Package.map(row => [path.basename(row.file), row.sha256]));
const ep001TempRoot = makeTestTempDir("w690f-ep001-fixture-");
const ep001Root = path.join(ep001TempRoot, "scripts", "EP001");
fs.mkdirSync(ep001Root, {recursive: true});
for (const name of ep001Files) {
  const source = path.join(ep001FixtureRoot, name), bytes = fs.readFileSync(source);
  assert.equal(crypto.createHash("sha256").update(bytes).digest("hex"), ep001FixtureHashes.get(name), `frozen EP001 fixture hash matches ${name}`);
  fs.copyFileSync(source, path.join(ep001Root, name));
}
try {
  assert(ep001Files.every(name => fs.existsSync(path.join(ep001Root, name))), `retained EP001 fixture must contain the minimal package at ${ep001Root}`);
  const ep001Hashes = Object.fromEntries(ep001Files.map(name => [name, crypto.createHash("sha256").update(fs.readFileSync(path.join(ep001Root, name))).digest("hex")]));
  const ep001Sources = JSON.parse(fs.readFileSync(path.join(ep001Root, "sources.json"), "utf8"));
  const ep001Beats = JSON.parse(fs.readFileSync(path.join(ep001Root, "beats.json"), "utf8"));
  const ep001Audit = assessClaimSources({claims: ep001Sources.claims, sources: ep001Sources, beats: ep001Beats.beats});
  const ep001Counts = Object.fromEntries(["two-independent-sources", "attributed-single-source-not-named", "source-missing-publisher-and-url"].map(rule => [rule, ep001Audit.violations.filter(row => row.rule === rule).length]));
  assert(ep001Audit.violations.length > 0, "the retained EP001 script is the old package and is expected to fail this rule");
  assert.deepEqual(Object.fromEntries(ep001Files.map(name => [name, crypto.createHash("sha256").update(fs.readFileSync(path.join(ep001Root, name))).digest("hex")])), ep001Hashes, "the retained EP001 fixture is read-only during this test");
  console.log(`EP001 fixture audit: ${ep001Sources.claims.filter(claim => claim.status === "verified").length} verified claims; ${ep001Audit.violations.length} violations; ${JSON.stringify(ep001Counts)}`);
} finally {
  removeTempDirSafe(ep001TempRoot);
}
console.log("test_w690f_claim_sources: PASS");
