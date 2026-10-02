import {runDiscoveryFrontier as runFrontier} from "./lib/provider_frontier.mjs";

/** Execute S12 discovery as independently resumable provider/query/page units. */
export function runDiscoveryFrontier({requirements, queries, providers, checkpointStore, root, runId, reuseIdentity, now} = {}) {
  return runFrontier({requirements, queries, providers, checkpointStore, root, runId, reuseIdentity, now});
}
