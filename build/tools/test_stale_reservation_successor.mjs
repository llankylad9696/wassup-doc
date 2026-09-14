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

// Cross-head replay fixture: the old handoff was sealed at bbde639, then the protected engine was
// revalidated at the current descendant.  Planning must be read-only and must bind the new plan to
// the immutable old receipt/archive plus the exact approved active payload and prior input binding.
{
  const canonical = process.env.WASSUP_DOC_CANONICAL_ROOT || "C:\\Users\\munya\\Desktop\\TQP hyper\\Wassup Doc-Build1-integrator";
  const sourceRoot = process.env.WASSUP_DOC_SOURCE_ROOT || "C:\\Users\\munya\\Desktop\\TQP hyper\\Wassup Doc";
  const sourceScript = path.join(sourceRoot, "scripts", "EP002", "script.md"), sourceAudio = path.join(sourceRoot, "assets", "TH_Converted.mp3");
  assert.ok(fs.existsSync(sourceScript) && fs.existsSync(sourceAudio), "cross-head fixture requires the approved EP002 source inputs");
  const cross = () => {
    const root = tmp(), currentHead = "1d87836d1a8094b0b2a92c101d0bc79553859f87", oldRoot = path.join(canonical, "production", "recovery");
    for (const rel of ["production/SUPERVISOR_POLICY.json", "production/CHANNEL_PROFILE.md", "build/intelligence/channel_profile.json", "build/intelligence/profile_pack_receipt.json"])
      fs.mkdirSync(path.dirname(path.join(root, rel)), {recursive:true}), fs.copyFileSync(path.join(canonical, rel), path.join(root, rel));
    const sealedBinding = {
      schemaVersion: 2,
      status: "bound",
      episode: "EP002",
      jobId: "grocery-ep002-build1-20260914",
      profile: {path: "production/CHANNEL_PROFILE.md", sha256: "944298d325d76337a7a66d6ff4f0ba79730524bdf4b8a3b9c81836cfef0a5ee6", channel: "Grocery Verdict"},
      audio: {path: "assets/TH_Converted.mp3", sha256: "78a03e4fb828bbef1487d16fb9b7f3e32ea5d127a817b0a4504cb0ba39d59b43", source: "narration.mp3"},
      script: {path: "scripts/EP002/script.md", sha256: "7b2166f33e878cdcd142a4f794b4082db0320b324c99d4d160fd531754c7044a", source: "script.md"},
      reservation: "production/reservations/EP002/reservation.json",
      preparedAt: "2026-09-14T00:49:42.436Z",
      engineIdentity: "292b0b7c37119097ac5156f31be9b1ba9573322a92e9253772ebf18857d1ea4a",
    };
    const sealedBindingBytes = `${JSON.stringify(sealedBinding, null, 2)}\n`;
    assert.equal(sha(Buffer.from(sealedBindingBytes)), "8e2a93925ebe751f08530444c35ae02d949137617f73d095b284481816072051", "cross-head fixture sealed binding digest must remain pinned");
    fs.mkdirSync(path.join(root, "build/intake"), {recursive:true});
    fs.writeFileSync(path.join(root, "build/intake/current_input_binding.json"), sealedBindingBytes);
    fs.cpSync(path.join(oldRoot, "stale-reservations", "47ca6d72ff5ad67513e0e7f83f0d39512e722fd87db5e6c9df6bf9ba6fc97b3a"), path.join(root, "production/recovery/stale-reservations/47ca6d72ff5ad67513e0e7f83f0d39512e722fd87db5e6c9df6bf9ba6fc97b3a"), {recursive:true});
    fs.cpSync(path.join(oldRoot, "stale-reservation-successors", "45ac1987d12c8ab4d98ed8c341894adff7e2062377941e63095e3411035f303d"), path.join(root, "production/recovery/stale-reservation-successors/45ac1987d12c8ab4d98ed8c341894adff7e2062377941e63095e3411035f303d"), {recursive:true});
    const sourceActiveJob = path.join(canonical, "production/jobs/grocery-ep002-build1-20260914"), targetActiveJob = path.join(root, "production/jobs/grocery-ep002-build1-20260914");
    fs.mkdirSync(targetActiveJob, {recursive:true});
    for (const file of ["job.json", "narration.mp3", "script.md"]) {
      const source = path.join(sourceActiveJob, file);
      if (!fs.existsSync(source) || !fs.statSync(source).isFile()) throw new Error(`cross-head fixture requires active payload file: ${source}`);
      fs.copyFileSync(source, path.join(targetActiveJob, file));
    }
    const oldReceipt = JSON.parse(fs.readFileSync(path.join(root, "production/recovery/stale-reservation-successors/45ac1987d12c8ab4d98ed8c341894adff7e2062377941e63095e3411035f303d/handoff-receipt.json"), "utf8"));
    const predecessor = oldReceipt.identity.predecessor;
    const request = {schemaVersion:1, command:STALE_RESERVATION_SUCCESSOR_COMMAND, expectedHead:currentHead, episode:"EP002", predecessor, successor:{episode:"EP002", jobId:"grocery-ep002-build1-20260914", audio:sourceAudio, script:sourceScript, expectedAudioSha256:"78a03e4fb828bbef1487d16fb9b7f3e32ea5d127a817b0a4504cb0ba39d59b43", expectedScriptSha256:"7b2166f33e878cdcd142a4f794b4082db0320b324c99d4d160fd531754c7044a"}};
    const authority = {ok:true, head:currentHead, commit:currentHead, recoveryCapabilities:["production-recovery"], delegationId:"delegation-test", manifest:{commit:currentHead}};
    const options = {root, request, actor:"agent", now:() => Date.parse("2026-09-14T04:00:00.000Z"), isProcessAlive:() => false, gitHeadResolver:() => currentHead, gitLineageResolver:() => true, authorityResolver:() => authority, delegationResolver:() => delegation, lockTimeoutMs:1000};
    return {root, request, options};
  };
  const f = cross(), oldReceiptFile = path.join(f.root, "production/recovery/stale-reservation-successors/45ac1987d12c8ab4d98ed8c341894adff7e2062377941e63095e3411035f303d/handoff-receipt.json"), oldArchiveJob = path.join(f.root, "production/recovery/stale-reservations/47ca6d72ff5ad67513e0e7f83f0d39512e722fd87db5e6c9df6bf9ba6fc97b3a/job/job.json");
  const before = `${sha(fs.readFileSync(oldReceiptFile))}:${sha(fs.readFileSync(oldArchiveJob))}`;
  const plan = planStaleReservationSuccessor(f.options);
  assert.equal(plan.status, "ready"); assert.equal(plan.identity.head, "1d87836d1a8094b0b2a92c101d0bc79553859f87");
  assert.equal(plan.crossHead.priorHead, "bbde6394b7153b41ff1c16166e190401cd334a96"); assert.equal(plan.crossHead.priorReceiptToken, "45ac1987d12c8ab4d98ed8c341894adff7e2062377941e63095e3411035f303d");
  assert.equal(plan.crossHead.priorArchiveToken, "47ca6d72ff5ad67513e0e7f83f0d39512e722fd87db5e6c9df6bf9ba6fc97b3a"); assert.equal(`${sha(fs.readFileSync(oldReceiptFile))}:${sha(fs.readFileSync(oldArchiveJob))}`, before);
  clean(f.root);

  for (const mutate of [
    f => { f.request.predecessor.expectedJobSha256 = "0".repeat(64); },
    f => { f.options.gitLineageResolver = () => false; },
    f => { fs.appendFileSync(path.join(f.root, "production/recovery/stale-reservation-successors/45ac1987d12c8ab4d98ed8c341894adff7e2062377941e63095e3411035f303d/handoff-receipt.json"), "tamper"); },
    f => { fs.mkdirSync(path.join(f.root, "production/reservations/EP002"), {recursive:true}); },
    f => { fs.writeFileSync(path.join(f.root, "build/intake/current_input_binding.json"), "{}\n"); },
  ]) {
    const t = cross(); mutate(t); assert.throws(() => planStaleReservationSuccessor(t.options)); clean(t.root);
  }
  const ambiguous = cross(); const duplicate = path.join(ambiguous.root, "production/recovery/stale-reservation-successors/duplicate"); fs.mkdirSync(duplicate, {recursive:true}); fs.copyFileSync(path.join(ambiguous.root, "production/recovery/stale-reservation-successors/45ac1987d12c8ab4d98ed8c341894adff7e2062377941e63095e3411035f303d/handoff-receipt.json"), path.join(duplicate, "handoff-receipt.json")); assert.throws(() => planStaleReservationSuccessor(ambiguous.options), /ambiguous/i); clean(ambiguous.root);
}
console.log("test_stale_reservation_successor: PASS (exact plan/record binding, crash resume, replay and tamper rejection)");
