import {computeWorkUnitKey} from "./work_unit_key.mjs";
import {openCheckpointStore} from "./checkpoint_store.mjs";

function key(input, unitType, unitId, hashes = input?.inputHashes) {
  return computeWorkUnitKey({
    runId: input?.runId,
    stageId: input?.stageId || "provider-work",
    unitType,
    unitId,
    producerVersion: input?.producerVersion || "provider-frontier-v1",
    inputHashes: hashes,
  });
}

/** Stable key for one provider page; cursor and query identity belong in inputHashes. */
export function queryPageKey(input = {}) {
  if (typeof input.queryVariantId !== "string" || !input.queryVariantId.trim()) throw new TypeError("queryPageKey requires queryVariantId");
  if (typeof input.pageKey !== "string" || !input.pageKey.trim()) throw new TypeError("queryPageKey requires pageKey");
  return key(input, "query-page", `${input.queryVariantId}/${input.pageKey}`);
}

/** Stable key for checking one immutable candidate against one checker version. */
export function candidateCheckKey(input = {}) {
  if (typeof input.candidateId !== "string" || !input.candidateId.trim()) throw new TypeError("candidateCheckKey requires candidateId");
  if (typeof input.checkId !== "string" || !input.checkId.trim()) throw new TypeError("candidateCheckKey requires checkId");
  return key(input, "candidate-check", `${input.candidateId}/${input.checkId}`);
}

/** Stable key for one allocation decision over an exact set of hashed inputs. */
export function allocationKey(input = {}) {
  if (typeof input.allocationId !== "string" || !input.allocationId.trim()) throw new TypeError("allocationKey requires allocationId");
  return key(input, "allocation", input.allocationId);
}

export function openProviderFrontier({root, runId} = {}) {
  const store = openCheckpointStore({root, runId});
  function nextPageWork(pages) {
    if (!Array.isArray(pages)) throw new TypeError("provider pages must be an array");
    for (const page of pages) {
      const workUnitId = queryPageKey({...page, runId});
      const checkpoint = store.readCheckpoint(workUnitId);
      if (checkpoint?.status === "completed" || checkpoint?.status === "terminal") continue;
      return {...page, workUnitId, checkpoint};
    }
    return null;
  }
  function recordPage(page, record) {
    const workUnitId = queryPageKey({...page, runId});
    return store.writeCheckpoint(workUnitId, {...record, runId, workUnitId});
  }
  function recordCandidate(candidate, record) {
    const workUnitId = candidateCheckKey({...candidate, runId});
    return store.writeCheckpoint(workUnitId, {...record, runId, workUnitId});
  }
  function resumeFrontier(pages) {
    const next = nextPageWork(pages);
    return {next, completedCount: pages.filter(page => store.readCheckpoint(queryPageKey({...page, runId}))?.status === "completed").length};
  }
  function deferFrontier(page, record) {
    return recordPage(page, {...record, status: "deferred"});
  }
  return Object.freeze({store, nextPageWork, recordPage, recordCandidate, resumeFrontier, deferFrontier});
}
