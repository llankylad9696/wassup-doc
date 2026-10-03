import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  BUILD_DELEGATION_FIELD_MIGRATIONS,
  BUILD_DELEGATION_REQUIRED_FIELDS,
  BUILD_DELEGATION_SCHEMA_MIGRATIONS,
  BUILD_DELEGATION_SCHEMA_VERSION,
  buildDelegationPath,
  readBuildDelegation,
} from "./lib/build_delegation.mjs";
import {
  JOB_STATE_FIELD_MIGRATIONS,
  JOB_STATE_REQUIRED_FIELDS,
  JOB_STATE_SCHEMA_MIGRATIONS,
  JOB_STATE_SCHEMA_VERSION,
  migrateJobStateRecord,
} from "./lib/job_state.mjs";
import {
  WORK_ORDER_FIELD_MIGRATIONS,
  WORK_ORDER_REQUIRED_FIELDS,
  WORK_ORDER_SCHEMA_VERSION,
  loadWorkOrderStore,
  workOrderPath,
} from "./lib/work_orders.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

function assertSchemaMigration({name, fromVersion, version, migrations}) {
  for (let prior = fromVersion; prior < version; prior += 1) {
    assert.equal(typeof migrations[prior], "function", `${name} must migrate schema ${prior} to ${prior + 1}`);
  }
}

function assertIntroducedFields({name, previousRequired, required, migrations, version}) {
  const introduced = required.filter(field => !previousRequired.includes(field));
  for (const field of introduced) {
    assert.ok(migrations[field], `${name} newly required field ${field} must declare a migration`);
    assert.equal(typeof migrations[field].migrate, "function", `${name}.${field} must apply a migration`);
    assert.ok(Number.isInteger(migrations[field].fromVersion) && migrations[field].fromVersion <= version, `${name}.${field} migration must identify a prior schema`);
  }
}

assertSchemaMigration({name: "build delegation", fromVersion: 1, version: BUILD_DELEGATION_SCHEMA_VERSION, migrations: BUILD_DELEGATION_SCHEMA_MIGRATIONS});
assertIntroducedFields({name: "build delegation", previousRequired: ["schemaVersion", "delegationId", "status", "authority", "authorizedBy", "approvals"], required: BUILD_DELEGATION_REQUIRED_FIELDS, migrations: BUILD_DELEGATION_FIELD_MIGRATIONS, version: BUILD_DELEGATION_SCHEMA_VERSION});
assertSchemaMigration({name: "job state", fromVersion: 0, version: JOB_STATE_SCHEMA_VERSION, migrations: JOB_STATE_SCHEMA_MIGRATIONS});
assertIntroducedFields({name: "job state", previousRequired: [], required: JOB_STATE_REQUIRED_FIELDS, migrations: JOB_STATE_FIELD_MIGRATIONS, version: JOB_STATE_SCHEMA_VERSION});
assertIntroducedFields({name: "work-order store", previousRequired: ["schemaVersion", "episode", "jobId", "orders", "history"], required: WORK_ORDER_REQUIRED_FIELDS, migrations: WORK_ORDER_FIELD_MIGRATIONS, version: WORK_ORDER_SCHEMA_VERSION});

const root = makeTestTempDir("runtime-record-migrations-");
const episode = `EP${String(Date.now()).slice(-3)}`;
try {
  const legacyDelegation = {
    schemaVersion: 1,
    status: "active",
    authority: "delegated-by-user",
    authorizedBy: "user",
    delegationId: "build-legacy-fixture",
    reason: "Historical explicit delegation before verbatim statement binding.",
    capabilities: ["protected-validation"],
    approvals: [],
  };
  const delegationFile = buildDelegationPath(root);
  fs.mkdirSync(path.dirname(delegationFile), {recursive: true});
  fs.writeFileSync(delegationFile, `${JSON.stringify(legacyDelegation)}\n`);
  const migratedDelegation = readBuildDelegation(root);
  assert.equal(migratedDelegation.schemaVersion, BUILD_DELEGATION_SCHEMA_VERSION);
  assert.equal(migratedDelegation.migration.kind, "legacy-unbound-user-statement");
  assert.equal(migratedDelegation.userStatement, null, "migration preserves missing authority text instead of inventing a user statement");
  assert.equal(migratedDelegation.delegationId, legacyDelegation.delegationId, "migration preserves the existing delegation identity");

  const migratedJob = migrateJobStateRecord({jobId: "legacy-job", state: {status: "running"}});
  assert.equal(migratedJob.state.schemaVersion, JOB_STATE_SCHEMA_VERSION);
  assert.equal(migrateJobStateRecord(migratedJob), migratedJob, "current job state reads are idempotent");

  const jobId = "legacy-job";
  const jobFile = path.join(root, "production", "jobs", jobId, "job.json");
  fs.mkdirSync(path.dirname(jobFile), {recursive: true});
  fs.writeFileSync(jobFile, `${JSON.stringify({jobId, episode})}\n`);
  const storeFile = workOrderPath(root, jobId);
  fs.mkdirSync(path.dirname(storeFile), {recursive: true});
  fs.writeFileSync(storeFile, `${JSON.stringify({schemaVersion: WORK_ORDER_SCHEMA_VERSION, episode, jobId, updatedAt: "fixture", orders: {}, history: []})}\n`);
  const migratedStore = loadWorkOrderStore({root, episode, jobId});
  assert.deepEqual(migratedStore.sourceStrategyRequeues, {});
  assert.deepEqual(migratedStore.workflowRetryCauses, {});
} finally {
  removeTempDirSafe(root);
}

console.log("runtime record migrations: PASS (delegation, job state, work-order store)");
