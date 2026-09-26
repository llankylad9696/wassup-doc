#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { resolveDomainStrategy } from "./lib/domain_strategy.mjs";
import {flagValue,renameWithRetry} from "./lib/files.mjs";

const ROOT = process.cwd();
const args = process.argv.slice(2);
const inputPath = flagValue(args, "--input");
const inputFile = path.resolve(ROOT, inputPath);
if (!inputPath || !fs.existsSync(inputFile)) {
  throw new Error("usage: node build/tools/research_evidence_generic.mjs --input research/EP###/evidence_queries.json");
}

const input = JSON.parse(fs.readFileSync(inputFile, "utf8").replace(/^﻿/, ""));
const episode = String(input.episode || "").toUpperCase();
if (!/^EP\d{3}$/.test(episode) || !Array.isArray(input.items)) {
  throw new Error("generic evidence query input needs episode EP### and items[]");
}
const strategy = resolveDomainStrategy(ROOT);
if (strategy.researchMode !== "generic-web-v1") throw new Error(`no registered evidence researcher for strategy ${strategy.id}`);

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
  queryPlanSha256: null,
  requiresLiveWebResearch: normalized.length > 0,
  evidenceAuthority: "none",
  disclaimer: normalized.length
    ? "This artifact is a structured research plan, not claim evidence. A qualified research route must retrieve current sources and bind exact supporting passages before a claim can enter the script package."
    : "No factual sentence remained unmatched to the channel's verified research; this empty plan contains no claim evidence and requires no live research.",
  results: normalized.map(item => ({
    item,
    evidence: [],
    status: "live-research-required",
  })),
};

const dir = path.join(ROOT, "research", episode);
fs.mkdirSync(dir, {recursive:true});
const writeAtomic = (file, value) => {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, {flag:"wx"});
  renameWithRetry(tmp, file, {removeSourceOnFailure:true});
};
const queryPlanFile = path.join(dir, "evidence_queries.json");
writeAtomic(queryPlanFile, {schemaVersion:1, episode, domainStrategy:strategy.id, items:normalized});
payload.queryPlanSha256 = crypto.createHash("sha256").update(fs.readFileSync(queryPlanFile)).digest("hex");
writeAtomic(path.join(dir, "evidence_research.json"), payload);
console.log(`GENERIC EVIDENCE QUERY PLAN READY: research/${episode}/evidence_research.json (${normalized.length} unmatched factual item(s)${normalized.length ? "; live research required before S06 can pass" : "; no live research required"})`);
