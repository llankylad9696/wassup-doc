#!/usr/bin/env node
// EP902 fixture lineage regression. The packaging_detail beat is a contextual still: before the
// fixture carried an image for that authored beat, fixture-local had no exact cereal image and the
// ordinary media-type filter left unrelated image candidates (including stacked-tuna-tins) at a
// relevance score of zero. Keep this test local and deterministic; it never opens a provider.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {actionRequirementFor} from "./lib/action_intent.mjs";
import {searchProvider} from "./lib/provider_clients.mjs";

const repoRoot = process.cwd();
const corpus = JSON.parse(fs.readFileSync(path.join(repoRoot, "assets", "fixtures", "corpus", "index.json"), "utf8"));
const scenario = JSON.parse(fs.readFileSync(path.join(repoRoot, "build", "fixtures", "build1_qualification", "history-archive-contrast.scenario.json"), "utf8"));
const EPISODE = "EP902";
const QUERY = "breakfast cereal box standing supermarket editorial image";

// The seeded S14 records that previously opened a semantic-6.2 action window are editorial/category
// beats, not physical acts. Their scenario/corpus supply is still/context media, so the typed
// planner decision must be contextual while literal physical comparison remains required elsewhere.
const hookNarration = (scenario.narration || []).find(row => row.id === "hook");
const recapNarration = (scenario.narration || []).find(row => row.id === "recap");
assert(hookNarration && recapNarration, "EP902 scenario must retain hook and recap narration rows");
const hookIntent = actionRequirementFor("video", hookNarration.text, hookNarration.visualAnchors?.[0]);
const recapIntent = actionRequirementFor("video", recapNarration.text, recapNarration.visualAnchors?.[0]);
assert.equal(hookIntent.mode, "contextual", "hook editorial comparison must not demand a temporal action window");
assert.equal(recapIntent.mode, "contextual", "recap display-packaging category must not demand a temporal action window");
assert.equal(hookIntent.derivationVersion, 4);
assert.equal(recapIntent.derivationVersion, 4);

const hookStill = (corpus.assets || []).find(row => row.fixtureId === "stacked-tuna-tins");
assert(hookStill && hookStill.kind === "image" && hookStill.subject === hookNarration.visualAnchors?.[0],
  "EP902 hook must retain an exact still/context corpus row for its authored anchor");
const recapStills = (scenario.media || []).filter(row => row.for === "recap" && row.kind === "image");
assert(recapStills.some(row => row.subject === recapNarration.visualAnchors?.[0]),
  "EP902 recap must retain an authored still/context row for its first visual anchor");

const authoredStill = (scenario.media || []).find(row => row.id === "cereal-box-still");
assert.deepEqual(authoredStill && {kind: authoredStill.kind, for: authoredStill.for, subject: authoredStill.subject}, {
  kind: "image",
  for: "packaging_detail",
  subject: "a breakfast cereal box standing on a supermarket shelf",
}, "EP902 packaging_detail must carry an authored image row for the generic contextual planner");
const indexedStill = (corpus.assets || []).find(row => row.fixtureId === "cereal-box-still");
assert(indexedStill, "EP902 packaging_detail image must be present in the frozen corpus index");
assert.equal(indexedStill.kind, authoredStill.kind, "scenario media kind must match the frozen corpus kind");

function historyAsset(entry) {
  return {
    id: entry.fixtureId,
    file: entry.file,
    mediaType: entry.kind,
    source: entry.sourceProvider,
    subject: entry.subject,
    sourceUrl: entry.sourceRecord,
    sourceId: entry.sourceId,
    creator: entry.photographer,
    license: entry.rightsSnapshot,
    width: entry.width,
    height: entry.height,
    durationSec: entry.durationSec || null,
    sha256: String(entry.contentHash || "").replace(/^sha256:/i, ""),
  };
}

async function queryWithAssets(entries) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ep902-fixture-lineage-"));
  fs.mkdirSync(path.join(root, "build", "fixtures"), {recursive: true});
  fs.mkdirSync(path.join(root, "assets", "fixtures", EPISODE), {recursive: true});
  fs.writeFileSync(path.join(root, "build", "production_mode.json"), JSON.stringify({episode: EPISODE}));
  fs.writeFileSync(path.join(root, "build", "fixtures", `${EPISODE}_manifest.json`), JSON.stringify({
    episode: EPISODE,
    mediaDir: `assets/fixtures/${EPISODE}`,
  }));
  fs.writeFileSync(path.join(root, "assets", "fixtures", EPISODE, "history_manifest.json"), JSON.stringify({
    episode: EPISODE,
    synthetic: "synthetic-fixture",
    syntheticEpisode: EPISODE,
    assets: entries.map(historyAsset),
  }));
  const previous = process.cwd();
  try {
    process.chdir(root);
    return await searchProvider("fixture-local", QUERY, {limit: 40, mediaType: "image"});
  } finally {
    process.chdir(previous);
    fs.rmSync(root, {recursive: true, force: true});
  }
}

const entries = corpus.assets || [];
const withoutExactStill = entries.filter(entry => entry.fixtureId !== "cereal-box-still");
const before = await queryWithAssets(withoutExactStill);
const leaked = before.candidates.find(candidate => candidate.providerId === "stacked-tuna-tins");
assert(leaked, "the pre-fix image fixture must expose the prior unrelated candidate");
assert.equal(leaked.mediaType, "image");
assert.equal(leaked.relevanceScore, 0, "the prior unrelated candidate must reproduce the relevance-0 failure");
assert.equal(before.candidates.some(candidate => candidate.providerId === "cereal-box-still"), false,
  "the pre-fix corpus must not contain the exact packaged-food still");

const after = await queryWithAssets(entries);
assert.equal(after.candidates[0].providerId, "cereal-box-still",
  "the repaired corpus must rank the exact packaged-food still first");
assert.equal(after.candidates[0].mediaType, "image");
assert(after.candidates[0].relevanceScore > 0, "the exact packaged-food still must carry positive relevance");
assert.equal(after.candidates[0].relevanceWarning, false,
  "the exact packaged-food still must not carry a relevance warning");

console.log(`test_ep902_fixture_lineage: PASS (hook_shot001_stock action=${hookIntent.mode} -> image/contextual-proof; recap_shot001_stock action=${recapIntent.mode} -> image/contextual-proof; pre-fix stacked-tuna relevance 0; repaired packaging_detail selects cereal-box-still)`);
