import crypto from "node:crypto";

export const MISS_SHORTLIST_CONTRACT_KIND = "top-five-plus-bound-topic-pool-v1";

const sha256 = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");

function allocationContract(record, declaredIds) {
  const candidates = Array.isArray(record?.candidates) ? record.candidates : [];
  const coreRows = [];
  const seenCoreIds = new Set();
  for (const candidate of candidates) {
    const id = String(candidate?.id || "");
    if (!id || seenCoreIds.has(id)) continue;
    seenCoreIds.add(id);
    coreRows.push(candidate);
    if (coreRows.length === 5) break;
  }
  const coreIds = coreRows.map(candidate => String(candidate?.id || ""));
  const coreSet = new Set(coreIds);
  const byId = new Map();
  for (const candidate of candidates) {
    const id = String(candidate?.id || "");
    if (id && !byId.has(id)) byId.set(id, candidate);
  }
  const poolEntries = [...new Set((Array.isArray(declaredIds) ? declaredIds : []).map(String))]
    .map(id => byId.get(id))
    .filter(candidate => {
      const match = candidate?.topicPoolMatch;
      return candidate?.mediaType === "video" && match?.poolAlias === true
        && match?.targetVisualRole === "narrative-broll"
        && String(match?.targetAllocationId || "") === String(record?.allocationId || "")
        && Number.isInteger(Number(match?.rank)) && Number(match.rank) >= 1 && Number(match.rank) <= 3
        && !coreSet.has(String(candidate.id));
    })
    .sort((a, b) => Number(a.topicPoolMatch.rank) - Number(b.topicPoolMatch.rank) || String(a.id).localeCompare(String(b.id)))
    .map(candidate => ({
      candidateId: String(candidate.id),
      candidateSha256: sha256(candidate),
      targetAllocationId: String(candidate.topicPoolMatch.targetAllocationId),
      targetVisualRole: String(candidate.topicPoolMatch.targetVisualRole),
      topicPoolRank: Number(candidate.topicPoolMatch.rank),
    }));
  return {
    allocationId: String(record?.allocationId || ""),
    candidateRowsSha256: sha256(candidates),
    topFive: coreRows.map(candidate => ({
      candidateId: String(candidate?.id || ""),
      candidateSha256: sha256(candidate),
    })),
    poolAdditions: poolEntries,
    itemIds: [...coreIds, ...poolEntries.map(row => row.candidateId)],
  };
}

export function missShortlistIdsForAllocation(record, declaredIds = []) {
  return allocationContract(record, declaredIds).itemIds;
}

function contractPayload(contract) {
  return {
    schemaVersion: contract.schemaVersion,
    kind: contract.kind,
    batchHash: contract.batchHash,
    allocations: contract.allocations,
  };
}

/**
 * Bind documented-miss rejection evidence to the current allocation's first five candidate rows
 * plus only the exact topic-pool candidates that the current shortlist actually declared.
 */
export function sealMissShortlistContract(shortlistDoc, candidateDoc) {
  const items = shortlistDoc?.items && typeof shortlistDoc.items === "object" ? shortlistDoc.items : {};
  const allocations = {};
  for (const [name, record] of Object.entries(candidateDoc?.items || {})) {
    if (record?.outcome !== "documented-miss") continue;
    const declaredIds = items[name] || shortlistDoc?.reasoning?.[name]?.topicPoolReviewPriority || [];
    const row = allocationContract(record, declaredIds);
    allocations[name] = row;
    items[name] = row.itemIds;
  }
  const contract = {
    schemaVersion: 1,
    kind: MISS_SHORTLIST_CONTRACT_KIND,
    batchHash: String(candidateDoc?.batchHash || ""),
    allocations,
  };
  shortlistDoc.batchHash = contract.batchHash;
  shortlistDoc.items = items;
  shortlistDoc.missShortlistContract = {...contract, contractSha256: sha256(contractPayload(contract))};
  return shortlistDoc;
}

export function validateMissShortlistContract(shortlistDoc, candidateDoc, name) {
  const contract = shortlistDoc?.missShortlistContract;
  const errors = [];
  if (!contract || contract.schemaVersion !== 1 || contract.kind !== MISS_SHORTLIST_CONTRACT_KIND) {
    return {ok: false, errors: ["miss shortlist contract is missing or unsupported"], expectedIds: []};
  }
  if (contract.batchHash !== candidateDoc?.batchHash || shortlistDoc?.batchHash !== candidateDoc?.batchHash) {
    errors.push("miss shortlist contract is bound to a stale candidate batch");
  }
  if (contract.contractSha256 !== sha256(contractPayload(contract))) errors.push("miss shortlist contract seal is invalid");
  const row = contract.allocations?.[name];
  const record = candidateDoc?.items?.[name];
  if (!row || !record || record.outcome !== "documented-miss") {
    errors.push(`${name}: current documented miss has no allocation contract`);
    return {ok: false, errors, expectedIds: []};
  }
  // After sealing, items contains exactly the core IDs and declared additions. Re-derive pool
  // eligibility from that list so neither an advisory reasoning field nor a foreign alias can
  // silently expand the documented-miss review scope.
  const declaredPoolIds = shortlistDoc?.items?.[name] || [];
  const expectedWithDeclared = allocationContract(record, declaredPoolIds);
  if (String(row.allocationId) !== String(record.allocationId || "")) errors.push(`${name}: miss shortlist allocation identity is stale`);
  if (row.candidateRowsSha256 !== expectedWithDeclared.candidateRowsSha256) errors.push(`${name}: miss shortlist candidate row hash is stale`);
  if (JSON.stringify(row.topFive) !== JSON.stringify(expectedWithDeclared.topFive)) errors.push(`${name}: miss shortlist top-five identity is stale`);
  if (JSON.stringify(row.poolAdditions) !== JSON.stringify(expectedWithDeclared.poolAdditions)) errors.push(`${name}: declared topic-pool additions are stale or foreign`);
  if (JSON.stringify(row.itemIds) !== JSON.stringify([...expectedWithDeclared.topFive.map(item => item.candidateId), ...expectedWithDeclared.poolAdditions.map(item => item.candidateId)]))
    errors.push(`${name}: miss shortlist item order differs from its bound top-five and topic-pool entries`);
  if (JSON.stringify(shortlistDoc?.items?.[name]) !== JSON.stringify(row.itemIds)) errors.push(`${name}: miss shortlist items differ from their sealed allocation contract`);
  return {ok: errors.length === 0, errors, expectedIds: row.itemIds || []};
}
