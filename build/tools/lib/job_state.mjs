import fs from "node:fs";
import crypto from "node:crypto";
import {renameWithRetry} from "./files.mjs";

export const JOB_STATE_SCHEMA_VERSION = 1;
export const JOB_STATE_REQUIRED_FIELDS = Object.freeze(["schemaVersion"]);
export const JOB_STATE_FIELD_MIGRATIONS = Object.freeze({schemaVersion: {fromVersion: 0, migrate: migrateJobStateRecord}});

export function migrateJobStateRecord(job) {
  if (!job || typeof job !== "object" || Array.isArray(job)) throw new Error("job manifest is malformed");
  if (job.state == null) return job;
  if (typeof job.state !== "object" || Array.isArray(job.state)) throw new Error("job state is malformed");
  const version = job.state.schemaVersion;
  if (version === JOB_STATE_SCHEMA_VERSION) return job;
  if (version !== undefined && version !== 0) throw new Error(`unsupported job state schema ${version}`);
  return {...job, state: {...job.state, schemaVersion: JOB_STATE_SCHEMA_VERSION}};
}

export const JOB_STATE_SCHEMA_MIGRATIONS = Object.freeze({0: migrateJobStateRecord});

/** Canonical idempotent writer used by the P pipeline migration transaction. */
export function appendPipelineMigrationEvent({jobFile,event}={}) {
  if(!jobFile||!event||event.pipelineId!=="p00-p13-v1"||!/^pipeline-migration-[a-f0-9]{64}$/.test(event.eventId||"")) throw new Error("pipeline migration event is malformed");
  const job=JSON.parse(fs.readFileSync(jobFile,"utf8"));
  if(job.jobId==null||String(job.episode||"").toUpperCase()!==String(event.episodeId||"")) throw new Error("pipeline migration event owner mismatch");
  const prior=(job.state?.pipelineMigrationEvents||[]).find(row=>row.eventId===event.eventId);
  if(prior){if(JSON.stringify(prior)!==JSON.stringify(event))throw new Error("pipeline migration event identity conflict");return job;}
  const priorEvents=job.state?.pipelineMigrationEvents||[];
  if(!Array.isArray(priorEvents))throw new Error("pipeline migration history is malformed");
  const next={...job,pipelineId:"p00-p13-v1",retainedBoundaryPath:event.retainedBoundaryPath,migrationReceiptPath:event.migrationReceiptPath,
    // The archived legacy state remains immutable evidence. Only the migration ledger crosses
    // the boundary; S cursors, retries, startup flags and side-lane projections cannot authorize P03.
    state:{schemaVersion:JOB_STATE_SCHEMA_VERSION,status:"claimed",pipelineStage:"P00",pipelineMigrationEvents:[...priorEvents,event]}};
  const temp=`${jobFile}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(next,null,2)}\n`,{flag:"wx"});const fd=fs.openSync(temp,"r+");try{try{fs.fsyncSync(fd);}catch(error){if(error.code!=="EPERM")throw error;}}finally{fs.closeSync(fd);}renameWithRetry(temp,jobFile,{removeSourceOnFailure:true});return next;
}
