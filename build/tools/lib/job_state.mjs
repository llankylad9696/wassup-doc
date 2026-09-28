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
