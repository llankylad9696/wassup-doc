import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import {buildPoolResealBatch} from "./pool_reseal_fixture.mjs";

import {candidateAllocationAliases, computeBatchHash} from "../../build/tools/lib/batch_hash.mjs";

const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const EXPECTED_BATCH_SHA256 = "288f59fcfe06d659f80d1795b1aeb0b929420cc9d0807cacc7e25a298188ce58";
const EXPECTED_SLICES_SHA256 = "48b62ef179960f587c67c616f9733d9bbbbc89b133a3e23113d33f6bde1a4fac";
const MAX_CPU_MS_PER_SLICE = 100;

test("S12 pool re-seal preserves batch and slice bytes within the CPU budget", () => {
  const cpuStarted = process.cpuUsage();
  const {fixture, batch} = buildPoolResealBatch();
  const cpu = process.cpuUsage(cpuStarted);
  const cpuMs = (cpu.user + cpu.system) / 1000;
  const serializedBatch = JSON.stringify(batch);

  assert.equal(fixture.plan.coverageEntities.length, 100);
  assert.equal(fixture.plan.items.length, 400);
  assert.equal([...fixture.completed.values()].reduce((sum, row) => sum + row.candidateCount, 0), 30_000);
  assert.equal(batch.poolSlices.length, 200);
  assert.equal(sha(serializedBatch), EXPECTED_BATCH_SHA256, "serialized batch matches W228 compact wire format integrated with W241");
  assert.equal(sha(JSON.stringify(batch.poolSlices)), EXPECTED_SLICES_SHA256, "serialized slices remain byte-identical to the pre-optimization fixture");
  const expanded = {...batch, items: Object.fromEntries(Object.entries(batch.items).map(([name, record]) => [name, {...record, candidates: record.candidates.map(candidate => {
    const {allocationAliasRefs, ...rest} = candidate;
    assert.ok(Array.isArray(allocationAliasRefs), "published candidates use compact aliases");
    return {...rest, allocationAliases: candidateAllocationAliases(candidate, record)};
  })}]))};
  assert.equal(computeBatchHash(batch), computeBatchHash(expanded), "compact aliases preserve the complete sourcing identity");
  assert.throws(() => candidateAllocationAliases({allocationAliasRefs: [-1]}, {allocationAliases: [{}]}), /invalid/);
  assert.throws(() => candidateAllocationAliases({allocationAliasRefs: [0.5]}, {allocationAliases: [{}]}), /invalid/);
  assert.throws(() => candidateAllocationAliases({allocationAliasRefs: [1]}, {allocationAliases: [{}]}), /invalid/);
  assert.ok(cpuMs / batch.poolSlices.length <= MAX_CPU_MS_PER_SLICE,
    `S12 pool assembly used ${(cpuMs / batch.poolSlices.length).toFixed(2)} CPU ms per slice; budget is ${MAX_CPU_MS_PER_SLICE} ms`);
});
