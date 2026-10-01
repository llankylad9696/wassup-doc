const required = ["videoId", "renderRunId", "shardId", "frameRange", "frameCount", "workspaceId", "rendererGitSha", "renderContractSha", "assetManifestSha", "segmentSha256", "renderMs"];

export function verifyShardProvenance(shards, { videoId, renderRunId, expectedFrameCount, expectedShardIds } = {}) {
  if (!Array.isArray(shards) || !shards.length) throw new Error("no rendered shards to assemble");
  const expected = new Set(expectedShardIds || shards.map(shard => shard.shardId));
  const ids = new Set();
  const reference = shards[0];
  const intervals = [];
  for (const shard of shards) {
    for (const key of required) if (shard[key] === undefined || shard[key] === null) throw new Error(`shard provenance missing ${key}`);
    if (shard.videoId !== videoId || shard.renderRunId !== renderRunId) throw new Error("shard render identity mismatch");
    if (ids.has(shard.shardId)) throw new Error(`duplicate shard ${shard.shardId}`);
    ids.add(shard.shardId);
    if (!expected.has(shard.shardId)) throw new Error(`unexpected shard ${shard.shardId}`);
    const [start, end] = shard.frameRange || [];
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || shard.frameCount !== end - start + 1) throw new Error(`${shard.shardId}: invalid frame range/count`);
    for (const key of ["rendererGitSha", "renderContractSha", "assetManifestSha"]) if (shard[key] !== reference[key]) throw new Error(`shard ${key} mismatch`);
    if (!/^[a-f\d]{64}$/i.test(shard.segmentSha256) || !Number.isFinite(shard.renderMs) || shard.renderMs < 0) throw new Error(`${shard.shardId}: invalid digest or render time`);
    intervals.push([start, end, shard.shardId]);
  }
  if (ids.size !== expected.size || [...expected].some(id => !ids.has(id))) throw new Error("missing shard(s)");
  intervals.sort((a, b) => a[0] - b[0]);
  let next = 0;
  for (const [start, end, id] of intervals) {
    if (start < next) throw new Error(`overlapping frame range at ${id}`);
    if (start > next) throw new Error(`gap in frame ranges before ${id}`);
    next = end + 1;
  }
  if (expectedFrameCount !== undefined && next !== expectedFrameCount) throw new Error(`frame coverage ${next} != expected ${expectedFrameCount}`);
  return true;
}
