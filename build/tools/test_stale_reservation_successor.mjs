#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {planStaleReservationSuccessor, commitStaleReservationSuccessor, STALE_RESERVATION_SUCCESSOR_COMMAND} from "./lib/stale_reservation_recovery.mjs";

const HEAD = "a".repeat(40), sha = v => crypto.createHash("sha256").update(v).digest("hex");
const put = (root, rel, value) => { const file = path.join(root, ...rel.split("/")); fs.mkdirSync(path.dirname(file), {recursive:true}); fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`); return file; };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "successor-recovery-"));
const authority = {ok:true, head:HEAD, commit:HEAD, recoveryCapabilities:["production-recovery"], delegationId:"delegation-test"};
const delegation = {status:"active", delegationId:"delegation-test", capabilities:["production-recovery"]};
function fixture({mixed = false} = {}) {
  const root = tmp(), oldJob = mixed ? "grocery-ep002-build1-20260914" : "grocery-ep002-build1-20260913", audio = put(root, "source/TH_Converted.mp3", Buffer.from("ID3 successor audio")), script = put(root, "source/script.md", "A".repeat(900));
  put(root, "production/SUPERVISOR_POLICY.json", {leaseTimeoutSeconds:30});
  put(root, "production/CHANNEL_PROFILE.md", "- Name: Grocery Verdict\n");
  put(root, "build/intelligence/channel_profile.json", {channel_id:"grocery", niche_id:"grocery", domain_strategy:"grocery", format_id:"explainer", audience:{language:"en",region:"global"}});
  const profileBytes = fs.readFileSync(path.join(root, "production/CHANNEL_PROFILE.md")), intelligenceBytes = fs.readFileSync(path.join(root, "build/intelligence/channel_profile.json"));
  put(root, "build/intelligence/profile_pack_receipt.json", {schemaVersion:1, kind:"profile-pack-workspace-initialization", realCanaryProof:false, packSha256:sha("pack"), packId:"pack", channelId:"grocery", channelName:"Grocery Verdict", outputs:[{path:"build/intelligence/channel_profile.json",sha256:sha(intelligenceBytes)},{path:"production/CHANNEL_PROFILE.md",sha256:sha(profileBytes)}]});
  const oldHeartbeat = "2020-01-01T00:00:00.000Z", job = {jobId:oldJob, episode:"EP002", state:{status:"repair-required", failure:{classification:mixed ? "blocked-recovery-evidence" : "engine-not-ready"}, leaseOwner:{instanceId:"dead",pid:99999}, productionProof:{schemaVersion:1,episode:"EP002",jobId:oldJob,engine:{manifestCommit:HEAD},...(mixed ? {sourceDrift:true} : {})}}};
  const jobFile = put(root, `production/jobs/${oldJob}/job.json`, job), reservationFile = put(root, `production/reservations/EP002/reservation.json`, {episode:"EP002",jobId:oldJob,reservedAt:oldHeartbeat}), leaseFile = put(root, `production/jobs/${oldJob}/.supervisor-lease/owner.json`, {instanceId:"dead",pid:99999,leaseId:"lease-dead",hostBootId:"boot-old",heartbeatAt:oldHeartbeat});
  const request = {schemaVersion:1,command:STALE_RESERVATION_SUCCESSOR_COMMAND,expectedHead:HEAD,episode:"EP002",predecessor:{episode:"EP002",jobId:oldJob,expectedJobSha256:sha(fs.readFileSync(jobFile)),expectedReservationSha256:sha(fs.readFileSync(reservationFile)),expectedLeaseSha256:sha(fs.readFileSync(leaseFile))},successor:{episode:"EP002",jobId:"grocery-ep002-build1-20260914",audio,script,expectedAudioSha256:sha(fs.readFileSync(audio)),expectedScriptSha256:sha(fs.readFileSync(script))}};
  const options = {root,request,actor:"agent",now:() => Date.parse("2026-09-14T00:00:00.000Z"),isProcessAlive:() => false,gitHeadResolver:() => HEAD,authorityResolver:() => authority,delegationResolver:(_root, actor) => { if (actor !== "agent") throw new Error("active delegated production-recovery actor required"); return delegation; },lockTimeoutMs:1000};
  return {root,request,options};
}
const clean = root => fs.rmSync(root,{recursive:true,force:true});

// Read-only plan computes exact record/plan digests; malformed actor/identity is rejected.
{
  const f = fixture();
  assert.throws(() => planStaleReservationSuccessor({...f.options, actor:"user"}), /active delegated production-recovery/i);
  const plan = planStaleReservationSuccessor(f.options); assert.equal(plan.status,"ready");
  assert.throws(() => planStaleReservationSuccessor({...f.options,request:{...f.request,successor:{...f.request.successor,jobId:"other"}}}), /requires jobId/i);
  f.request.expectedPlanDigest = plan.planDigest; f.request.expectedRecordDigest = plan.recordDigest;
  const crashed = {...f.options,request:f.request,_afterArchive:() => { throw new Error("simulated crash"); }};
  assert.throws(() => commitStaleReservationSuccessor(crashed), /simulated crash/);
  const resumed = commitStaleReservationSuccessor({...f.options,request:f.request}); assert.equal(resumed.status,"recovered");
  const replay = commitStaleReservationSuccessor({...f.options,request:f.request}); assert.equal(replay.status,"already-recovered");
  // Previously observed partial state: receipt + active payload survived, but lease/reservation/
  // binding publication was interrupted. Replay must reacquire the guard-held lease and finish.
  fs.rmSync(path.join(f.root,"production/reservations/EP002"), {recursive:true,force:true});
  fs.rmSync(path.join(f.root,"build/intake/current_input_binding.json"), {force:true});
  fs.rmSync(path.join(f.root,"production/jobs/grocery-ep002-build1-20260914/.supervisor-lease"), {recursive:true,force:true});
  const partialReplay = commitStaleReservationSuccessor({...f.options,request:f.request}); assert.equal(partialReplay.status,"recovered");
  fs.appendFileSync(path.join(f.root,"production/jobs/grocery-ep002-build1-20260914/narration.mp3"),"tamper");
  assert.throws(() => commitStaleReservationSuccessor({...f.options,request:f.request}), /payload drifted/i);
  clean(f.root);
}
// Astra-authorized live mixed-engine boundary is admitted only for the exact EP002 successor
// identity; an unrelated repair-required/source-drift job remains rejected.
{
  const live = fixture({mixed:true});
  assert.equal(planStaleReservationSuccessor(live.options).status, "ready");
  clean(live.root);
  const unrelated = fixture({mixed:true});
  unrelated.request.predecessor.jobId = "other-ep002-job";
  assert.throws(() => planStaleReservationSuccessor(unrelated.options), /missing|job digest|job identity|stale-recovery job state/i);
  clean(unrelated.root);
}
console.log("test_stale_reservation_successor: PASS (exact plan/record binding, crash resume, replay and tamper rejection)");
