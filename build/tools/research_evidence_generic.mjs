#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { resolveDomainStrategy } from "./lib/domain_strategy.mjs";

const ROOT = process.cwd();
const args = process.argv.slice(2);
const inputIndex = args.indexOf("--input");
const inputFile = path.resolve(ROOT, inputIndex >= 0 ? args[inputIndex + 1] || "" : "");
if (inputIndex < 0 || !fs.existsSync(inputFile)) {
  throw new Error("usage: node build/tools/research_evidence_generic.mjs --input research/EP###/evidence_queries.json");
}

const input = JSON.parse(fs.readFileSync(inputFile, "utf8"));
const episode = String(input.episode || "").toUpperCase();
if (!/^EP\d{3}$/.test(episode) || !Array.isArray(input.items) || !input.items.length) {
  throw new Error("generic evidence query input needs episode EP### and non-empty items[]");
}
const strategy = resolveDomainStrategy(ROOT);
if (strategy.researchMode !== "generic-web-v1") {
  throw new Error(`generic evidence researcher received non-generic strategy ${strategy.id}`);
}

const compact = value => String(value || "").trim().replace(/\s+/g, " ");
const normalized = input.items.map((row, index) => {
  const id = compact(row.id || row.beatId || `query_${index + 1}`);
  const query = compact(row.query || row.subject || row.topic);
  if (!id || query.length < 4) throw new Error(`generic evidence query ${index + 1} needs an id and concrete query`);
  const sourceUrls = Array.isArray(row.sourceUrls) ? row.sourceUrls.map(compact).filter(Boolean) : [];
  for (const url of sourceUrls) {
    let parsed;
    try { parsed = new URL(url); } catch { throw new Error(`${id}: invalid source URL ${JSON.stringify(url)}`); }
    if (!/^https?:$/.test(parsed.protocol)) throw new Error(`${id}: only http(s) source URLs are allowed`);
  }
  return {
    id,
    query,
    subject: compact(row.subject || row.brand || row.product || query),
    evidenceIntent: compact(row.evidenceIntent || row.claim || "Find primary or otherwise attributable evidence that directly supports the associated script beat."),
    preferredSourceTypes: Array.isArray(row.preferredSourceTypes) ? row.preferredSourceTypes.map(compact).filter(Boolean) : [],
    sourceUrls,
  };
});

const inputSha256 = crypto.createHash("sha256").update(fs.readFileSync(inputFile)).digest("hex");
const payload = {
  schemaVersion: 1,
  episode,
  generatedAt: new Date().toISOString(),
  mode: "query-plan-only",
  domainStrategy: strategy.id,
  strategyProvenance: strategy.provenance,
  inputFile: path.relative(ROOT, inputFile).replaceAll("\\", "/"),
  inputSha256,
  requiresLiveWebResearch: true,
  evidenceAuthority: "none",
  disclaimer: "This artifact is a structured research plan, not claim evidence. The persistent S06 authoring step must perform live source retrieval and bind exact supporting sources/spans before a claim can enter the script package.",
  results: normalized.map(item => ({
    item,
    evidence: [],
    status: "live-research-required",
  })),
};

const dir = path.join(ROOT, "research", episode);
fs.mkdirSync(dir, {recursive:true});
const writeAtomic = (file, value) => {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  fs.renameSync(tmp, file);
};
writeAtomic(path.join(dir, "evidence_queries.json"), {schemaVersion:1, episode, domainStrategy:strategy.id, items:normalized});
writeAtomic(path.join(dir, "evidence_research.json"), payload);
// The active episode's durable execution-map lineage still names this artifact. Keep a byte-equivalent
// compatibility alias until that episode closes; semantics are selected by domain strategy,
// so future projects do not inherit grocery research behavior from the filename.
writeAtomic(path.join(dir, "grocery_evidence.json"), {...payload, compatibilityAlias:"research/<EP>/grocery_evidence.json"});
console.log(`GENERIC EVIDENCE QUERY PLAN READY: research/${episode}/evidence_research.json (${normalized.length} item(s)); live S06 sourcing remains mandatory`);
