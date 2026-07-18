#!/usr/bin/env node
import assert from "node:assert/strict";
import {validateSearchPasses} from "./lib/sourcing_policy.mjs";
import {assessCandidateRelevance} from "./lib/provider_clients.mjs";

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

console.log("GROCERY SOURCING TEST PASS: query hygiene and multi-term relevance prevent the croissant fallback defect.");
