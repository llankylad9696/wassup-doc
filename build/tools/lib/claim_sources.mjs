const TWO_PART_TLDS = new Set(["co.uk", "gov.uk", "com.au"]);

function publisherKey(publisher) {
  if (typeof publisher !== "string") return "";
  return publisher.trim().replace(/^the\s+/i, "").replace(/\p{P}+$/u, "").trim().toLowerCase();
}

function registrableDomain(url) {
  let hostname = "";
  try {
    hostname = new URL(url).hostname.toLowerCase().replace(/\.$/, "");
  } catch {}
  const labels = hostname.split(".").filter(Boolean);
  if (labels.length < 2) return "";
  const suffix = labels.slice(-2).join(".");
  return labels.slice(TWO_PART_TLDS.has(suffix) ? -3 : -2).join(".");
}

export function sourceIndependenceKey(source) {
  const key = publisherKey(source?.publisher);
  if (key) return key;
  const domain = registrableDomain(source?.url);
  if (domain) return domain;
  throw new Error("source has neither a usable publisher nor a URL domain");
}

function wholePublisherNamePresent(narration, publisher) {
  if (typeof narration !== "string" || typeof publisher !== "string" || !publisher.trim()) return false;
  const escaped = publisher.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^\\p{L}\\p{N}_])${escaped}(?=$|[^\\p{L}\\p{N}_])`, "iu").test(narration);
}

function addViolation(violations, claimId, rule, detail) {
  violations.push({claimId: String(claimId || "?"), rule, detail});
}

/**
 * Check source independence for verified package claims.
 * `sources` is the parsed sources.json document so claimBindings remain available.
 */
// User 2026-10-21 (DECISIONS "Official single-source facts"): an uncontested fact (ledger status verified, not disputed)
// whose every cited source is Tier 1 (primary government, statute, treaty, official data or official archival record) is
// verified without a second publisher and without spoken attribution; it is credited in the description and credits doc.
export function officialPrimarySource(source) {
  return /^Tier 1(?![0-9])/u.test(String(source?.tier ?? ""));
}

export function assessClaimSources({claims, sources, beats} = {}) {
  const violations = [];
  const sourceDoc = Array.isArray(sources) ? {sources} : (sources && typeof sources === "object" ? sources : {});
  const sourceRows = Array.isArray(sourceDoc.sources) ? sourceDoc.sources : [];
  const bindingRows = Array.isArray(sourceDoc.claimBindings) ? sourceDoc.claimBindings : [];
  const beatRows = Array.isArray(beats) ? beats : [];
  const sourceById = new Map();
  for (const source of sourceRows) {
    if (source?.id !== undefined && !sourceById.has(String(source.id))) sourceById.set(String(source.id), source);
  }

  // Only claims the script cites are script claims; a ledger claim no beat binds is never narrated.
  const boundClaimIds = new Set(bindingRows.flatMap(row => Array.isArray(row?.claimIds) ? row.claimIds.map(String) : []));
  for (const claim of Array.isArray(claims) ? claims : []) {
    if (claim?.status !== "verified") continue;
    const claimId = claim.id ?? claim.claimId;
    if (bindingRows.length && !boundClaimIds.has(String(claimId))) continue;
    const sourceIds = [...new Set((Array.isArray(claim.sourceIds) ? claim.sourceIds : []).filter(id => typeof id === "string" && id.trim()).map(String))];
    const referencedSources = sourceIds.map(id => sourceById.get(id)).filter(Boolean);
    const independenceKeys = new Set();
    for (const sourceId of sourceIds) {
      const source = sourceById.get(sourceId);
      if (!source) continue;
      try {
        independenceKeys.add(sourceIndependenceKey(source));
      } catch (error) {
        addViolation(violations, claimId, "source-missing-publisher-and-url", `${sourceId}: ${error.message}`);
      }
    }
    if (independenceKeys.size >= 2) continue;
    if (sourceIds.length > 0 && referencedSources.length === sourceIds.length && referencedSources.every(officialPrimarySource)) continue;

    if (sourceIds.length === 1 && claim.attribution === true) {
      const source = referencedSources[0];
      const publisher = typeof source?.publisher === "string" ? source.publisher.trim() : "";
      const claimBindings = bindingRows.filter(row => Array.isArray(row?.claimIds) && row.claimIds.some(id => String(id) === String(claimId)));
      const narrationByBeatId = new Map(beatRows.map(beat => [String(beat?.id || ""), beat?.narration]));
      const namedEverywhere = Boolean(publisher) && claimBindings.length > 0 && claimBindings.every(binding => {
        const narration = narrationByBeatId.get(String(binding?.beatId || ""));
        return wholePublisherNamePresent(narration, publisher);
      });
      if (namedEverywhere) continue;
      const beatIds = claimBindings.map(row => String(row?.beatId || "?")).join(", ");
      const reason = !publisher
        ? "the cited source has no publisher name to attribute"
        : claimBindings.length === 0
          ? "no claimBindings row identifies narration for this claim"
          : `the publisher name must appear as whole words in every binding beat${beatIds ? ` (${beatIds})` : ""}`;
      addViolation(violations, claimId, "attributed-single-source-not-named", reason);
      continue;
    }

    addViolation(violations, claimId, "two-independent-sources", `cites ${sourceIds.length} source(s) with ${independenceKeys.size} distinct independence key(s); cite at least two independent sources or attribute exactly one source in every binding beat`);
  }
  return {violations};
}

export function findMojibake(text) {
  const value = String(text ?? "");
  const hits = [];
  const markers = /Ã|â€|Â |\uFFFD/gu;
  for (const match of value.matchAll(markers)) {
    const index = match.index;
    hits.push({index, sample: value.slice(Math.max(0, index - 12), Math.min(value.length, index + match[0].length + 12))});
  }
  return hits;
}
