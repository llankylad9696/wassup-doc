#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { OX_WRITER_LEASE_TIMEOUT_MS, oxWriterLeasePath, parseOxWriterProposal, runOxCanonicalRepair } from "./lib/ox_engineering_writer.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "ox-writer-"));
fs.mkdirSync(path.join(root, "build/config"), {recursive: true});
fs.mkdirSync(path.join(root, "build/runtime"), {recursive: true});
fs.writeFileSync(path.join(root, "build/config/sample.json"), "{\"before\":true}\n");
fs.writeFileSync(path.join(root, "build/runtime/evidence.json"), "{\"immutable\":true}\n");
const file = "build/config/sample.json";
const runGit = (_root, args) => args[0] === "status" ? "" : "";
const authorityCheck = ({actor}) => assert.equal(actor, "agent");
const commit = async ({files, model, hardcoded}) => ({commit: "0123456789012345678901234567890123456789", clean: true, files, model, hardcoded});
const writerLease = oxWriterLeasePath(root);
assert.equal(path.relative(root, writerLease).startsWith(".."), true, "engineering writer lease must live outside production/source namespaces");
fs.mkdirSync(writerLease, {recursive:true});
fs.writeFileSync(path.join(writerLease, "owner.json"), JSON.stringify({schemaVersion:1,instanceId:"crashed-writer",pid:999999,root,acquiredAt:new Date(0).toISOString(),heartbeatAt:new Date(Date.now()-OX_WRITER_LEASE_TIMEOUT_MS-1000).toISOString()}));

const parsed = parseOxWriterProposal("{\"rationale\":\"bounded\",\"edits\":[{\"path\":\"build/config/sample.json\",\"content\":\"{\\\"after\\\":true}\\n\"}]}", [file]);
assert.equal(parsed.edits[0].path, file);
const aliased = parseOxWriterProposal({rationale:"bounded provider alias",edits:[{file,content:"{\"after\":true}\n"}]}, [file]);
assert.equal(aliased.edits[0].path, file);
assert.throws(() => parseOxWriterProposal({rationale:"conflicting aliases",edits:[{path:file,file:"build/config/other.json",content:"x"}]}, [file,"build/config/other.json"]), /conflicting/);
assert.throws(() => parseOxWriterProposal({rationale:"bad",edits:[{path:"build/runtime/evidence.json",content:"x"}]}, [file]), /unsafe|undeclared/);
for (const runtimePath of ["build/episode_cursor.json","build/stage_journal.json","build/STAGE_STATUS.md","build/production_mode.json","build/media_plan.json","build/analytics/llm_spend.json","build/intake/EPxxx.json"]) assert.throws(() => parseOxWriterProposal({rationale:"bad",edits:[{path:runtimePath,content:"x"}]}, [runtimePath]), /unsafe/, `${runtimePath} must remain outside the canonical writer scope`);
assert.throws(() => parseOxWriterProposal({rationale:"bad",edits:[{path:"build/tools/lib/gate_integrity.mjs",content:"x"}]}, ["build/tools/lib/gate_integrity.mjs"]), /unsafe/);
assert.throws(() => parseOxWriterProposal({rationale:"bad",edits:[{path:"build/config/sample.json",content:"x"},{path:"build/config/sample.json",content:"y"}]}, [file]), /duplicate/);

const success = await runOxCanonicalRepair({
  root, files: [file], actor: "agent", authorityCheck, runGit, commit,
  propose: async () => ({rationale:"make the declared config repair",edits:[{path:file,content:"{\"after\":true}\n"}]}),
  validate: async ({root: base, files}) => { JSON.parse(fs.readFileSync(path.join(base, files[0]), "utf8")); return {ok:true}; },
});
assert.equal(success.status, "accepted-engineering-repair");
assert.equal(success.model, "opencode-go/ox-alpha-free");
assert.deepEqual(success.changed, [file]);
assert.equal(fs.readFileSync(path.join(root, file), "utf8"), "{\"after\":true}\n");
assert.equal(fs.readFileSync(path.join(root, "build/runtime/evidence.json"), "utf8"), "{\"immutable\":true}\n");
assert(!fs.existsSync(path.join(root, "build/runtime/ox_engineering_writer.lock")), "writer lease must never occupy protected runtime state");
assert(!fs.existsSync(writerLease), "crashed/stale external engineering lease is reclaimed and released");

fs.writeFileSync(path.join(root, file), "{\"after\":true}\n");
const beforeRollback = fs.readFileSync(path.join(root, file), "utf8");
await assert.rejects(() => runOxCanonicalRepair({
  root, files: [file], actor: "agent", authorityCheck, runGit, commit,
  propose: async () => ({rationale:"invalid repair",edits:[{path:file,content:"not-json\n"}]}),
  validate: async () => ({ok:false,reason:"synthetic validation failure"}),
}), /synthetic validation failure/);
assert.equal(fs.readFileSync(path.join(root, file), "utf8"), beforeRollback, "failed validation must restore source");

await assert.rejects(() => runOxCanonicalRepair({
  root, files: [file], actor: "agent", authorityCheck, runGit: (_root, args) => args[0] === "status" ? " M " + file : "", commit,
  propose: async () => ({rationale:"should not run",edits:[{path:file,content:"bad\n"}]}),
  validate: async () => ({ok:true}),
}), /pre-existing dirty declared source file/, "dirty canonical source must fail closed");

console.log("test_ox_engineering_writer: PASS (Ox model identity, external crash-reclaiming writer lease, source allowlist, delegated actor, runtime immutability, atomic rollback, canonical commit boundary)");
