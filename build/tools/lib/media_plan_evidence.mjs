import fs from "node:fs";
import path from "node:path";
import {readChannelProfile, resolveResearchPlaceholder} from "./channel_research.mjs";

function rowsById(document) {
  const rows = Array.isArray(document) ? document : document?.claims || document?.sources || [];
  return new Map(rows.filter(row => row?.id).map(row => [String(row.id), row]));
}

function readLedger(root, relative) {
  if (!relative) return new Map();
  const file = path.join(root, relative);
  if (!fs.existsSync(file)) return new Map();
  return rowsById(JSON.parse(fs.readFileSync(file, "utf8")));
}

export function loadEpisodeResearchLedger({root = process.cwd(), episode, profile = readChannelProfile(root)} = {}) {
  const claimsPath = resolveResearchPlaceholder(root, "{channelProfile.research.claimsFile}", episode, profile);
  const sourcesPath = resolveResearchPlaceholder(root, "{channelProfile.research.sourcesFile}", episode, profile);
  return {
    claims: readLedger(root, claimsPath),
    sources: readLedger(root, sourcesPath),
  };
}

export function evidenceSourcesForBeat(beat = {}, {ledger = {claims: new Map(), sources: new Map()}, scriptSources = new Map()} = {}) {
  const claimIds = Array.isArray(beat.claimIds) ? beat.claimIds.map(String) : [];
  const beatSourceIds = new Set(Array.isArray(beat.sourceIds) ? beat.sourceIds.map(String) : []);
  const claimTextBySource = new Map();
  for (const claimId of claimIds) {
    const claim = ledger.claims.get(claimId);
    if (!claim || claim.status !== "verified") continue;
    const claimText = String(claim.safe_wording || claim.claim || "").trim();
    if (!claimText) continue;
    const supportedIds = new Set((Array.isArray(claim.support) ? claim.support : [])
      .map(row => row?.source_id || row?.sourceId)
      .filter(Boolean)
      .map(String));
    for (const [sourceId, source] of ledger.sources) {
      if (Array.isArray(source.supports) && source.supports.map(String).includes(claimId)) supportedIds.add(sourceId);
    }
    for (const sourceId of supportedIds) {
      if (beatSourceIds.size && !beatSourceIds.has(sourceId)) continue;
      const entry = claimTextBySource.get(sourceId) || {claimTexts: [], claimIds: []};
      if (!entry.claimTexts.includes(claimText)) entry.claimTexts.push(claimText);
      if (!entry.claimIds.includes(claimId)) entry.claimIds.push(claimId);
      claimTextBySource.set(sourceId, entry);
    }
  }

  return [...claimTextBySource].map(([id, entry]) => {
    const source = scriptSources.get(id) || ledger.sources.get(id);
    if (!source) return null;
    return {
      id,
      claimText: entry.claimTexts.join(" "),
      claimIds: entry.claimIds,
      name: source.title || source.name || source.publisher || id,
      publisher: source.publisher || source.creator || source.organization || source.title,
      date: source.date || source.publishedAt || source.accessedAt || source.accessed,
      url: source.url || source.locator,
    };
  }).filter(Boolean);
}
