#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
const ROOT = process.cwd();
import {validateSearchPasses} from "./lib/sourcing_policy.mjs";
import {assessCandidateRelevance} from "./lib/provider_clients.mjs";
import {resolveMediaSemantics} from "./lib/channel_framing.mjs";

const baseItem = {
  name:"bread-package",
  intendedUse:"Show the exact baking soda package and its ingredient label.",
  visualIntent:"Readable baking soda package front and ingredient label.",
  mustShow:["exact baking soda package","readable ingredient label"],
  searchPasses:[
    {
      pass:1,
      role:"literal-subject",
      rationale:"Find the exact baking soda product and readable package evidence before any contextual substitute.",
      queries:["baking soda package ingredients","baking soda nutrition label package"],
    },
    {
      pass:2,
      role:"visible-action",
      rationale:"Find the grocery product being selected or used in a truthful household preparation context.",
      queries:["shopper selects baking soda package","person opens baking soda package"],
    },
    {
      pass:3,
      role:"contextual-substitute",
      rationale:"Use a truthful category context only after the exact product and visible action searches are exhausted.",
      queries:["grocery baking ingredients shelf","powdered leavening ingredient preparation"],
    },
  ],
};

assert.deepEqual(validateSearchPasses(baseItem), []);

const polluted = structuredClone(baseItem);
polluted.searchPasses[0].queries[0] = "ep021 item14 baking soda v2 api selected";
assert(validateSearchPasses(polluted).some(error => /internal workflow tokens/i.test(error)));

const croissant = assessCandidateRelevance("baking soda bread ingredients", [
  "croissant breakfast bread pastry",
]);
assert.equal(croissant.matchedTerms.length, 1);
assert.equal(croissant.relevanceWarning, true);
assert(croissant.relevanceScore < 50);

const exact = assessCandidateRelevance("baking soda package ingredients", [
  "baking soda package with ingredients label",
]);
assert.equal(exact.relevanceWarning, false);
assert(exact.relevanceScore >= 100);

// mustShow MUST NOT CARRY A NICHE THIS PIPELINE HARDCODED (2026-08-07, narrow Phase 4.2 slice).
//
// mustShow was built from literals in the universal planner: "Bread/grocery-category", "truthful
// bread category context". llm_review_media.mjs hands mustShow to the reviewer as a literal
// per-item checklist and lib/review.mjs hard-fails any candidate that does not evidence every
// entry, so those literals were not cosmetic -- they were the semantic contract every candidate on
// every channel was judged against. A second channel would have had its media rejected for failing
// to look like bread.
//
// The test is behavioural rather than a text search of the planner, because the requirement is not
// "the file lacks a word" but "the vocabulary is resolved from the niche". Every niche-flavoured
// word in a generated mustShow must be traceable to the resolved niche or the episode's own script.
{
  const planFile = path.join(ROOT, "build", "media_plan.json");
  const profileFile = path.join(ROOT, "build", "intelligence", "channel_profile.json");
  if (fs.existsSync(planFile) && fs.existsSync(profileFile)) {
    const plan = JSON.parse(fs.readFileSync(planFile, "utf8"));
    const profile = JSON.parse(fs.readFileSync(profileFile, "utf8"));

    // OWNERSHIP. The vocabulary is NICHE-owned. It briefly lived in channel_profile.json, which
    // would have written "niche == channel" into the architecture -- two channels can share a niche
    // and phrase it differently, and one channel can later cover several. The channel declares
    // niche_id; the niche config supplies the words. Assert both halves so a future edit cannot
    // quietly move the words back up a layer.
    const semantics = resolveMediaSemantics(ROOT);
    assert.equal(semantics.ownerLayer, "niche",
      "media semantics must resolve as niche-owned; a channel-owned resolution re-couples niche to channel");
    assert.ok(!profile.media_semantics,
      "channel_profile.json must not carry media_semantics -- the channel declares niche_id and the niche owns its own vocabulary");
    assert.ok(semantics.categoryLabel && semantics.categoryContextPhrase,
      "the resolved niche must supply categoryLabel and categoryContextPhrase -- the planner fails closed rather than guessing a niche");

    // Everything the niche or the episode legitimately said. A niche word is allowed only if it
    // appears here; otherwise the planner invented it.
    const sanctioned = [
      JSON.stringify(semantics),
      ...(plan.items || []).flatMap(item => [item.narrativeContext, item.visualIntent, item.intendedUse]),
    ].join(" ").toLowerCase();

    const NICHE_WORDS = ["bread", "grocery", "pantry", "shopper", "supermarket", "food-industry", "supply-chain"];
    const offenders = [];
    for (const item of plan.items || []) {
      assert.ok(Array.isArray(item.mustShow) && item.mustShow.length,
        `${item.name}: mustShow must stay substantive -- de-nicheing must never empty it`);
      for (const entry of item.mustShow) {
        for (const word of NICHE_WORDS) {
          if (!new RegExp(word, "i").test(entry)) continue;
          if (sanctioned.includes(word)) continue;
          offenders.push(`${item.name}: "${word}" in mustShow came from neither the resolved niche nor the episode`);
        }
      }
    }
    assert.deepEqual(offenders, [], `mustShow reintroduced hardcoded niche vocabulary:\n  ${offenders.join("\n  ")}`);

    // And it must still discriminate. One generic sentence repeated across every beat would pass
    // the checks above while destroying the reviewer's ability to tell beats apart -- which is the
    // inert-rubric condition verify_media_review.mjs refuses.
    const leadPhrases = new Set((plan.items || []).map(item => item.mustShow[0]));
    assert.ok(leadPhrases.size > 1,
      `every beat received an identical mustShow lead phrase (${leadPhrases.size} unique across ${(plan.items || []).length} items); mustShow must reflect each shot's own semantic intent`);
  }
}

// THE OWNERSHIP BOUNDARY ITSELF (2026-08-07). The checks above prove the CURRENT channel's wording
// is niche-resolved. They cannot prove the two layers are actually separable, because there is only
// one channel and one niche in the live config -- and "niche == channel" is indistinguishable from
// correct ownership when the two are one-to-one. So resolve against throwaway roots instead: the
// resolver already takes a root, so no production artifact is touched and no second-channel
// architecture is created.
{
  const tmpRoot = (channel, niches) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "niche-owner-"));
    fs.mkdirSync(path.join(root, "build", "intelligence"), {recursive: true});
    fs.mkdirSync(path.join(root, "build", "config"), {recursive: true});
    fs.writeFileSync(path.join(root, "build", "intelligence", "channel_profile.json"), JSON.stringify(channel));
    fs.writeFileSync(path.join(root, "build", "config", "niche_media_semantics.json"), JSON.stringify({niches}));
    return root;
  };
  const vocabulary = (semantics) => JSON.stringify([semantics.categoryLabel, semantics.categoryContextPhrase, semantics.genericCoverageExamples]);

  // Two niches whose wording has nothing in common, so a shared result cannot be a coincidence.
  const NICHES = {
    "niche-alpha": {categoryLabel: "Alpha-category", categoryContextPhrase: "truthful alpha context", genericCoverageExamples: ["alpha b-roll"]},
    "niche-beta": {categoryLabel: "Beta-category", categoryContextPhrase: "truthful beta context", genericCoverageExamples: ["beta b-roll"]},
  };
  const channelOf = (name, nicheId) => ({primary_niche: `${name} coverage`, niche_id: nicheId, format: `${name} format`, audience: {age_range: "30-65", knowledge_level: "general", language: "en"}, editorial: {}, profile_mix: {explainer: 1}, confidence: 0.9, evidence: ["fixture"]});

  // Different channels, same niche: identical vocabulary. If this ever diverges, the words have
  // drifted back up to the channel layer.
  const sharedA = resolveMediaSemantics(tmpRoot(channelOf("channel-one", "niche-alpha"), NICHES));
  const sharedB = resolveMediaSemantics(tmpRoot(channelOf("channel-two", "niche-alpha"), NICHES));
  assert.equal(vocabulary(sharedA), vocabulary(sharedB),
    "two channels declaring the same niche resolved different vocabulary -- the semantics are being taken from the channel, not the niche");
  assert.equal(sharedA.nicheId, "niche-alpha");
  assert.equal(sharedA.ownerLayer, "niche");
  assert.ok(sharedA.resolvedFrom.includes("niche-alpha"), "resolvedFrom must record which niche entry supplied the wording");

  // Same channel, different niche: different vocabulary. This is the half that proves a channel can
  // later cover more than one subdomain without the planner following it.
  const switchedNiche = resolveMediaSemantics(tmpRoot(channelOf("channel-one", "niche-beta"), NICHES));
  assert.notEqual(vocabulary(sharedA), vocabulary(switchedNiche),
    "one channel resolved identical vocabulary for two different niches -- the niche declaration is not actually driving the wording");
  assert.equal(switchedNiche.categoryLabel, "Beta-category");

  // Unknown niche: fail closed. Falling back to any defined niche would phrase one domain's beats
  // in another domain's words, and the reviewer enforces mustShow literally.
  assert.throws(() => resolveMediaSemantics(tmpRoot(channelOf("channel-one", "niche-missing"), NICHES)),
    /not defined in/, "an undeclared niche must fail closed rather than borrow another niche's vocabulary");

  // And neither niche required planner code to know about it. The planner is universal only if it
  // contains none of the wording it emits.
  const plannerSource = fs.readFileSync(path.join(ROOT, "build", "tools", "author_grocery_media_plan.mjs"), "utf8");
  assert.match(plannerSource, /actionRequirementFor\("video",\s*cue,\s*shot\.topic\.subject\)\.mode/,
    "media class selection must consult the typed action intent before choosing video");
  assert.match(plannerSource, /shotClass\(shot,\s*globalIndex,\s*actionMode\)/,
    "the planner must pass the resolved action mode into media class selection");
  assert.match(plannerSource, /actionMode\s*===\s*"contextual"/,
    "contextual beats must have an explicit image-first route instead of consuming video review budget");
  assert.match(plannerSource, /preserveStableGeneratedTerminals\(items\)/,
    "re-authoring a plan must preserve only verified terminal residuals instead of erasing them");
  assert.match(plannerSource, /String\(prior\?\.episode\s*\|\|\s*""\)\.toUpperCase\(\)\s*!==\s*EPISODE/,
    "terminal residual preservation remains episode-bound");
  assert.match(plannerSource, /item\?\.outcome\s*===\s*"generated-selected"/,
    "only generated-selected residuals may be carried across a plan refresh");
  assert.match(plannerSource, /oldGenerated\.manifestName.*oldGenerated\.file/,
    "preserved residuals require a manifest/file identity");
  for (const entry of Object.values(NICHES).concat([resolveMediaSemantics(ROOT)])) {
    for (const word of [entry.categoryLabel, entry.categoryContextPhrase, ...(entry.genericCoverageExamples || [])]) {
      assert.ok(!plannerSource.includes(word),
        `the media planner contains the literal "${word}"; niche vocabulary must reach it only through the resolved value`);
    }
  }
}

console.log("GROCERY SOURCING TEST PASS: query hygiene, multi-term relevance, niche-resolved mustShow vocabulary, and a separable channel/niche ownership boundary verified.");
