import crypto from "node:crypto";
import {buildPoolResealBatch} from "./pool_reseal_fixture.mjs";

const started = process.hrtime.bigint();
const cpuStarted = process.cpuUsage();
const {batch} = buildPoolResealBatch();
const cpu = process.cpuUsage(cpuStarted);
const serializedBatch = JSON.stringify(batch);
const serializedSlices = JSON.stringify(batch.poolSlices);
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
console.log(JSON.stringify({
  entities: 100,
  slots: 400,
  candidates: 30_000,
  slices: batch.poolSlices.length,
  elapsedMs: Number(process.hrtime.bigint() - started) / 1e6,
  cpuMs: (cpu.user + cpu.system) / 1000,
  cpuPerSliceMs: (cpu.user + cpu.system) / 1000 / batch.poolSlices.length,
  batchBytes: Buffer.byteLength(serializedBatch),
  batchSha256: sha(serializedBatch),
  slicesSha256: sha(serializedSlices),
}));
