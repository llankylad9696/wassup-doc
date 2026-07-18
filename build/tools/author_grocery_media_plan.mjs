#!/usr/bin/env node
// Deterministic Grocery Verdict plan author. It writes only schema-v3 editorial allocations;
// providers and reviewers must still supply every real media file and independent attestation.
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const OUT = path.join(ROOT, "build", "media_plan.json");
const transcript = path.join(ROOT, "videos", "EP001", "build", "transcript", "audio.json");
const duration = Number(JSON.parse(fs.readFileSync(transcript, "utf8")).segments.at(-1)?.end || 0);
if (!(duration > 0)) throw new Error("EP001 AssemblyAI transcript has no positive duration");

const hook = [
  ["hook_1", "Wonder Bread, Nature's Own, Dave's Killer Bread, Pepperidge Farm, and Thomas English Muffins package montage", "Show the recognizable front packages named in the opening promise."],
  ["hook_2", "bread ingredient label closeup with additive names readable", "Show the back-of-bag evidence that motivates the investigation."],
  ["hook_3", "high-fructose corn syrup and calcium propionate label detail", "Make the specific additive claim visually inspectable."],
  ["hook_4", "bread aisle shelf with multiple major brands", "Establish the consumer aisle and the breadth of the ranked comparison."],
  ["hook_5", "three cleaner bread recommendations arranged as a comparison", "Tease the promised recommendations without fabricating package claims."]
];
const brands = [
  ["Wonder Bread Classic White", "Wonder Bread ingredient label and package", "high-fructose corn syrup, calcium propionate, DATEM, sodium stearoyl lactylate, monoglycerides"],
  ["Nature's Own Honey Wheat", "Nature's Own Honey Wheat package and ingredient label", "no artificial preservatives claim beside calcium propionate"],
  ["Sara Lee Soft and Smooth", "Sara Lee Soft and Smooth package and compressed crumb", "DATEM, sodium stearoyl lactylate, calcium propionate, monoglycerides"],
  ["Arnold Country White", "Arnold Country White package and ingredient list", "calcium propionate and DATEM pairing visible on the label"],
  ["Thomas Original English Muffins", "Thomas English Muffins package and ingredient list", "calcium propionate and sorbic acid"],
  ["Bimbo and Flowers ownership structure", "Bimbo Bakeries and Flowers Foods brand ownership map", "brand ownership relationships and parent-company grouping"],
  ["Pepperidge Farm Farmhouse Soft White", "Pepperidge Farm Farmhouse White package and ingredient label", "heritage bakery positioning beside calcium propionate"],
  ["Oroweat Whole Wheat", "Oroweat Whole Wheat package and ingredient label", "whole wheat positioning beside high-fructose corn syrup"],
  ["Dave's Killer Bread", "Dave's Killer Bread package, organic and Non-GMO seals", "cleaner formulation claim versus finished-loaf testing limitation"],
  ["Martin's Potato Bread", "Martin's Potato Bread package and ingredient label", "DATEM, sodium stearoyl lactylate, calcium propionate, monoglycerides"],
  ["Food for Life Ezekiel bread", "Food for Life Ezekiel bread package and residue-free certification", "sprouted grains, no industrial additives, finished-loaf testing"],
  ["One Degree Organics", "One Degree Organics bread package and traceability QR code", "farm-to-field traceability and independent finished-loaf testing"],
  ["Silver Hills Sprouted Bakery", "Silver Hills bread package and sprouted whole wheat label", "transparent sourcing and independently verified residue seal"]
];
const items = [];
const add = (id, start, end, topic, intent, beat = id) => {
  const allocationId = `${id}-primary`;
  const context = `The EP001 bread investigation discusses ${topic}. The visual must communicate the spoken claim with concrete consumer evidence and remain truthful to the exact product or ownership fact named in narration.`;
  const avoid = ["generic food footage presented as the named product", "unreadable or fabricated package text", "a different brand, variant, or unsupported health conclusion"];
  const passes = [
    { pass: 1, role: "literal-subject", rationale: `Search the exact named grocery subject first because ${topic} is a concrete claim requiring literal evidence.`, queries: [`${topic} official package label`, `${topic} ingredient list product photo`] },
    { pass: 2, role: "visible-action", rationale: `Search for a visible consumer or inspection action that lets the viewer understand the evidence while the narration continues.`, queries: [`${topic} grocery shelf shopping`, `${topic} label closeup inspection`] },
    { pass: 3, role: "contextual-substitute", rationale: `Use truthful category context only when exact evidence is exhausted, never as a counterfeit named-product match.`, queries: [`US packaged bread aisle label comparison`, `bread ingredient label inspection close view`] }
  ];
  const queryFamilies = passes.flatMap(p => p.queries);
  const base = { beatId: beat, allocationId, lane: "visual-primary", productionClass: "sourced-b-roll", sourcingProfile: "contextual-default", timelineStartSec: Number(start.toFixed(3)), timelineEndSec: Number(end.toFixed(3)), fallbackLadder: ["owned-library", "historical-api"], excludedTierRationales: { "open-media-api": "Use open media only after the exact historical evidence rung is independently exhausted; this initial plan keeps the first pass focused and avoids substituting generic media prematurely.", "stock-api": "Use stock only after owned and historical evidence are independently exhausted; exact package proof is preferred before connective category footage.", "logo-api": "A logo alone cannot prove an ingredient or testing claim and is not an adequate primary visual for this allocation.", "generated-last": "Generation is reserved for a documented miss across all applicable real-media rungs and may not fabricate package text or certification evidence." }, intendedUse: `Concrete visual proof for ${topic}.`, narrativeContext: context, visualIntent: intent, mustShow: [topic, intent, "a visible source or package detail the viewer can inspect"], mustAvoid: avoid, mediaType: "image", searchPasses: passes, queryFamilies };
  base.localSearchEvidenceFile = `assets/history/_review/library_miss_${id}_owned_miss.json`;
  items.push({ name: `${id}_owned_miss`, ...base, rung: 1, tier: "owned-library", outcome: "documented-miss" });
  items.push({ name: `${id}_historical`, ...base, rung: 2, tier: "historical-api", outcome: "selected", evidenceIntent: `Primary-source or authoritative visual evidence supporting ${topic}.` });
};
let cursor = 0;
for (const [id, topic, intent] of hook) { const next = cursor + 2; add(id, cursor, next, topic, intent, id); cursor = next; }
const remaining = duration - cursor;
const slice = remaining / brands.length;
for (let i = 0; i < brands.length; i++) { const [topic, subject, intent] = brands[i]; const start = cursor + i * slice; const end = i === brands.length - 1 ? duration : cursor + (i + 1) * slice; add(`item${String(i + 1).padStart(2, "0")}`, start, end, subject, intent, `item${String(i + 1).padStart(2, "0")}_evidence`); }
const plan = { schemaVersion: 3, episode: "EP001", profile: "grocery-verdict-consumer-expose", durationSec: Number(duration.toFixed(3)), styleProfile: "listicle_senior", items };
fs.writeFileSync(OUT, `${JSON.stringify(plan, null, 2)}\n`, "utf8");
console.log(`GROCERY MEDIA PLAN AUTHORED: ${items.length} rungs across ${new Set(items.map(item => item.allocationId)).size} allocations, ${plan.durationSec}s`);
