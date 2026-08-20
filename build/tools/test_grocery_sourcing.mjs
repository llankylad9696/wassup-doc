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
    {pass:1,role:"literal-subject",rationale:"Find the exact baking soda product and readable package evidence before any contextual substitute.",queries:["baking soda package ingredients","baking soda nutrition label package"]},
    {pass:2,role:"visible-action",rationale:"Find the grocery product being selected or used in a truthful household preparation context.",queries:["shopper selects baking soda package","person opens baking soda package"]},
    {pass:3,role:"contextual-substitute",rationale:"Use a truthful category context only after the exact product and visible action searches are exhausted.",queries:["grocery baking ingredients shelf","powdered leavening ingredient preparation"]},
  ],
};
assert.deepEqual(validateSearchPasses(baseItem), []);
const polluted = structuredClone(baseItem);
polluted.searchPasses[0].queries[0] = "ep021 item14 baking soda v2 api selected";
assert(validateSearchPasses(polluted).some(error => /internal workflow tokens/i.test(error)));
const croissant = assessCandidateRelevance("baking soda bread ingredients", ["croissant breakfast bread pastry"]);
assert.equal(croissant.matchedTerms.length, 1);
assert.equal(croissant.relevanceWarning, true);
assert(croissant.relevanceScore < 50);
const exact = assessCandidateRelevance("baking soda package ingredients", ["baking soda package with ingredients label"]);
assert.equal(exact.relevanceWarning, false);
assert(exact.relevanceScore >= 100);

// mustShow vocabulary is niche-owned, not universal-planner-owned.
{
  const planFile = path.join(ROOT, "build", "media_plan.json");
  const profileFile = path.join(ROOT, "build", "intelligence", "channel_profile.json");
  if (fs.existsSync(planFile) && fs.existsSync(profileFile)) {
    const plan = JSON.parse(fs.readFileSync(planFile, "utf8"));
    const profile = JSON.parse(fs.readFileSync(profileFile, "utf8"));
    const semantics = resolveMediaSemantics(ROOT);
    assert.equal(semantics.ownerLayer, "niche", "media semantics must remain niche-owned");
    assert.ok(!profile.media_semantics, "channel profile may declare a niche but must not own niche vocabulary");
    assert.ok(semantics.categoryLabel && semantics.categoryContextPhrase, "resolved niche must provide concrete media vocabulary");
    const sanctioned = [JSON.stringify(semantics), ...(plan.items || []).flatMap(item => [item.narrativeContext,item.visualIntent,item.intendedUse])].join(" ").toLowerCase();
    const nicheWords = ["bread","grocery","pantry","shopper","supermarket","food-industry","supply-chain"];
    const offenders = [];
    for (const item of plan.items || []) {
      assert.ok(Array.isArray(item.mustShow) && item.mustShow.length, `${item.name}: mustShow must stay substantive`);
      for (const entry of item.mustShow) {
        for (const word of nicheWords) {
          if (!new RegExp(word, "i").test(entry) || sanctioned.includes(word)) continue;
          offenders.push(`${item.name}: ${word}`);
        }
      }
    }
    assert.deepEqual(offenders, [], `mustShow reintroduced hardcoded niche vocabulary: ${offenders.join(", ")}`);
    const leadPhrases = new Set((plan.items || []).map(item => item.mustShow[0]));
    assert.ok(leadPhrases.size > 1, "mustShow must discriminate between beats rather than repeat one generic sentence");
  }
}

// Prove channel and niche ownership are actually separable in throwaway roots.
{
  const tmpRoot = (channel, niches) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "niche-owner-"));
    fs.mkdirSync(path.join(root, "build", "intelligence"), {recursive:true});
    fs.mkdirSync(path.join(root, "build", "config"), {recursive:true});
    fs.writeFileSync(path.join(root, "build", "intelligence", "channel_profile.json"), JSON.stringify(channel));
    fs.writeFileSync(path.join(root, "build", "config", "niche_media_semantics.json"), JSON.stringify({niches}));
    return root;
  };
  const vocabulary = semantics => JSON.stringify([semantics.categoryLabel,semantics.categoryContextPhrase,semantics.genericCoverageExamples]);
  const niches = {
    "niche-alpha":{categoryLabel:"Alpha-category",categoryContextPhrase:"truthful alpha context",genericCoverageExamples:["alpha b-roll"]},
    "niche-beta":{categoryLabel:"Beta-category",categoryContextPhrase:"truthful beta context",genericCoverageExamples:["beta b-roll"]},
  };
  const channelOf = (name,nicheId) => ({primary_niche:`${name} coverage`,niche_id:nicheId,format:`${name} format`,audience:{age_range:"30-65",knowledge_level:"general",language:"en"},editorial:{},profile_mix:{explainer:1},confidence:0.9,evidence:["fixture"]});
  const roots = [];
  try {
    const rootA = tmpRoot(channelOf("channel-one","niche-alpha"), niches); roots.push(rootA);
    const rootB = tmpRoot(channelOf("channel-two","niche-alpha"), niches); roots.push(rootB);
    const sharedA = resolveMediaSemantics(rootA);
    const sharedB = resolveMediaSemantics(rootB);
    assert.equal(vocabulary(sharedA), vocabulary(sharedB), "two channels in one niche must resolve identical niche vocabulary");
    assert.equal(sharedA.nicheId, "niche-alpha");
    assert.equal(sharedA.ownerLayer, "niche");
    assert.ok(sharedA.resolvedFrom.includes("niche-alpha"));
    const rootC = tmpRoot(channelOf("channel-one","niche-beta"), niches); roots.push(rootC);
    const switched = resolveMediaSemantics(rootC);
    assert.notEqual(vocabulary(sharedA), vocabulary(switched), "one channel switched to a different niche must receive different niche vocabulary");
    assert.equal(switched.categoryLabel, "Beta-category");
    const rootD = tmpRoot(channelOf("channel-one","niche-missing"), niches); roots.push(rootD);
    assert.throws(() => resolveMediaSemantics(rootD), /not defined in/, "unknown niche must fail closed");
  } finally {
    for (const root of roots) fs.rmSync(root, {recursive:true,force:true});
  }

  // The Grocery Verdict strategy retains its exact action/recovery protections inside the
  // strategy implementation. The universal dispatcher must select that implementation explicitly
  // and must not duplicate those rules itself.
  const plannerSource = fs.readFileSync(path.join(ROOT, "build", "tools", "author_grocery_media_plan_impl.mjs"), "utf8");
  const dispatchSource = fs.readFileSync(path.join(ROOT, "build", "tools", "author_grocery_media_plan.mjs"), "utf8");
  assert.match(dispatchSource, /resolveDomainStrategy/);
  assert.match(dispatchSource, /author_grocery_media_plan_impl\.mjs/);
  assert.match(dispatchSource, /author_media_plan_generic\.mjs/);
  assert.match(plannerSource, /actionRequirementFor\("video",\s*cue,\s*shot\.topic\.subject\)\.mode/, "specialized media class selection must consult typed action intent before choosing video");
  assert.match(plannerSource, /shotClass\(shot,\s*globalIndex,\s*actionMode\)/, "specialized planner must pass resolved action mode into media class selection");
  assert.match(plannerSource, /actionMode\s*===\s*"contextual"/, "contextual beats must preserve an explicit image-first route");
  assert.match(plannerSource, /preserveStableGeneratedTerminals\(items\)/, "plan re-authoring must preserve only verified terminal residuals");
  assert.match(plannerSource, /String\(prior\?\.episode\s*\|\|\s*""\)\.toUpperCase\(\)\s*!==\s*EPISODE/, "terminal residual preservation must remain episode-bound");
  assert.match(plannerSource, /item\?\.outcome\s*===\s*"generated-selected"/, "only generated-selected residuals may be carried across a plan refresh");
  assert.match(plannerSource, /oldGenerated\.manifestName.*oldGenerated\.file/, "preserved residuals require manifest/file identity");
  for (const entry of Object.values(niches).concat([resolveMediaSemantics(ROOT)])) {
    for (const word of [entry.categoryLabel,entry.categoryContextPhrase,...(entry.genericCoverageExamples || [])]) {
      assert.ok(!plannerSource.includes(word), `specialized media planner contains literal ${JSON.stringify(word)}; niche vocabulary must arrive through resolved values`);
    }
  }
}

console.log("GROCERY SOURCING TEST PASS: query hygiene, relevance, niche ownership, typed action intent, residual preservation, and strategy dispatch verified.");
