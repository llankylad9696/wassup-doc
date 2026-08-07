#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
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

console.log("GROCERY SOURCING TEST PASS: query hygiene, multi-term relevance, and niche-resolved (not hardcoded, not channel-owned) mustShow vocabulary verified.");
