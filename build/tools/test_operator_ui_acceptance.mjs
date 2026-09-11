#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {resolveInstalledHyperframesChrome, runOperatorUiHeadlessAcceptance} from "./lib/operator_ui_acceptance.mjs";
import {OPERATOR_REAL_CHANNEL, OPERATOR_REAL_EPISODE} from "./lib/operator_control.mjs";
import {
  OPERATOR_UI_EVIDENCE_PATHS,
  OPERATOR_UI_HEADLESS_ACCEPTANCE_PROTOCOL,
  assertOperatorUiSourcesAtHead,
  recordOperatorUiAdoption,
  validateOperatorUiAdoptionReceipt,
} from "./lib/operator_ui_adoption.mjs";

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "operator-ui-browser-resolver-"));
try {
  const name = process.platform === "win32" ? "chrome-headless-shell.exe" : "chrome-headless-shell";
  const old = path.join(temp, ".cache", "hyperframes", "chrome", "chrome-headless-shell", "win64-131.0.1.1", "chrome-headless-shell-win64", name);
  const fresh = path.join(temp, ".cache", "hyperframes", "chrome", "chrome-headless-shell", "win64-152.0.9.2", "chrome-headless-shell-win64", name);
  for (const file of [old, fresh]) { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, "chrome"); }
  assert.equal(resolveInstalledHyperframesChrome({home: temp, env: {}}).path, path.resolve(fresh), "resolver must use the newest already-installed HyperFrames browser without network");
} finally { fs.rmSync(temp, {recursive: true, force: true}); }

const source = fs.readFileSync(new URL("./lib/operator_ui_acceptance.mjs", import.meta.url), "utf8");
assert.match(source, /puppeteer-core/);
assert.match(source, /\.cache["'],\s*["']hyperframes["'],\s*["']chrome/);
assert.match(source, /page\.click\(["']#refresh["']\)/);
assert.match(source, /page\.click\(["']#adopt["']\)/);
assert.match(source, /adoptionEnabled:\s*true/, "headless acceptance explicitly arms the otherwise-disabled adoption control");
assert.match(source, /evaluateOperatorRealAcceptance/, "headless acceptance must bind directly to exact configured real-episode eligibility rather than guarded-action availability");
assert.doesNotMatch(source, /page\.click\(["']#runOnce["']\)/, "acceptance harness must never click run-once");
assert.match(source, /setRequestInterception\(true\)/, "headless acceptance must prohibit non-loopback browser egress");
assert.match(source, /ProfilePack \/ channel context/, "headless acceptance must match the Grocery-only operator UI heading");
assert.doesNotMatch(source, /ProfilePack \/ new channel/, "headless acceptance must not retain the retired new-real-channel wording");
assert.doesNotMatch(source, /snapshot\.productionPromotion/, "headless acceptance must not depend on the retired three-real\/two-context production-promotion projection");
assert.match(source, /firstState\.actions\?\.enabled/, "run-once state must be checked against canonical guarded actions");

await assert.rejects(
  () => runOperatorUiHeadlessAcceptance({
    root: process.cwd(),
    realAcceptanceEvaluator: () => ({eligible: false, episode: OPERATOR_REAL_EPISODE, channel: OPERATOR_REAL_CHANNEL, passed: null}),
  }),
  new RegExp(`${OPERATOR_REAL_CHANNEL} ${OPERATOR_REAL_EPISODE} proof.*before browser acceptance`, "i"),
  "operator UI acceptance must refuse before browser work when the exact configured real-episode proof has not already passed",
);

const invalid = {
  schemaVersion: 1, kind: "operator-ui-usable-end-state", status: "PASS", gitHead: "a".repeat(40), checks: [{status: "PASS"}], evidence: [],
  adoption: {protocol: "loopback-http-ui-v1", pageControlActivated: true, productionProven: false, snapshotSha256: "1".repeat(64), serverInstanceId: "operator-ui-test", observedAt: "2026-09-02T20:00:00.000Z"},
};
assert.equal(validateOperatorUiAdoptionReceipt({root: process.cwd(), receipt: invalid, head: invalid.gitHead}).ok, false, "manual/page-only PASS receipt without headless-browser protocol must be non-authoritative");
assert.throws(() => recordOperatorUiAdoption({root: process.cwd(), expectedSnapshotSha256: "1".repeat(64), serverInstanceId: "operator-ui-test", pageControlActivated: true, headlessAcceptance: {protocol: OPERATOR_UI_HEADLESS_ACCEPTANCE_PROTOCOL}}), /headless-browser acceptance evidence/, "recording cannot mint authoritative UI acceptance from a fake page acknowledgement");

{
  const repo=fs.mkdtempSync(path.join(os.tmpdir(),"operator-ui-head-binding-"));
  const run=(...args)=>spawnSync("git",args,{cwd:repo,encoding:"utf8",windowsHide:true,shell:false});
  for(const relative of OPERATOR_UI_EVIDENCE_PATHS){const file=path.join(repo,...relative.split("/"));fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,`fixture ${relative}\n`);}
  assert.equal(run("init","--quiet").status,0);assert.equal(run("config","user.email","operator-ui@example.invalid").status,0);assert.equal(run("config","user.name","Operator UI Test").status,0);assert.equal(run("add",".").status,0);assert.equal(run("commit","--quiet","-m","baseline").status,0);
  fs.mkdirSync(path.join(repo,"build/runtime"),{recursive:true});fs.writeFileSync(path.join(repo,"build/runtime/live-evidence.json"),"preserve\n");
  assert.doesNotThrow(()=>assertOperatorUiSourcesAtHead(repo),"unrelated dirty runtime evidence does not block operator UI exact-HEAD acceptance");
  const target=OPERATOR_UI_EVIDENCE_PATHS[0];assert.equal(run("update-index","--assume-unchanged",target).status,0);fs.appendFileSync(path.join(repo,...target.split("/")),"semantic drift\n");
  assert.throws(()=>assertOperatorUiSourcesAtHead(repo),/differs from current HEAD/,"assume-unchanged cannot hide operator UI acceptance source drift");
  fs.rmSync(repo,{recursive:true,force:true});
}

// The UI adoption prerequisite must be invalidated by a different valid EP002 production-proof seal,
// even when job/context/channel/engine identity is unchanged.
{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"operator-ui-proof-seal-"));
  try {
    for(const relative of OPERATOR_UI_EVIDENCE_PATHS){const file=path.join(root,...relative.split("/"));fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,`fixture ${relative}\n`);}
    const head="a".repeat(40), snapshotSha256="b".repeat(64), observedAt="2026-09-06T18:00:00.000Z";
    const accepted=proofSealSha256=>({eligible:true,episode:OPERATOR_REAL_EPISODE,channel:OPERATOR_REAL_CHANNEL,passed:{jobId:"grocery-ep002",contextId:"c".repeat(64),channel:OPERATOR_REAL_CHANNEL,engineCommit:head,engineFingerprint:"d".repeat(64),proofSealSha256}});
    const receipt=recordOperatorUiAdoption({root,head,requireHeadAlignment:false,expectedSnapshotSha256:snapshotSha256,serverInstanceId:"operator-ui-proof-seal",pageControlActivated:true,headlessAcceptance:{protocol:OPERATOR_UI_HEADLESS_ACCEPTANCE_PROTOCOL,renderedCanonicalSections:true,refreshRoundTrip:true,adoptionHttpRoundTrip:true,runOnceClicked:false,productionEligibleAtAcceptance:true,browserExecutableSha256:"e".repeat(64),browserVersion:"HeadlessChrome/test"},snapshotProvider:()=>({snapshotSha256}),realAcceptanceEvaluator:()=>accepted("1".repeat(64)),now:()=>observedAt});
    assert.equal(validateOperatorUiAdoptionReceipt({root,receipt,head,realAcceptanceEvaluator:()=>accepted("2".repeat(64))}).ok,false,"a different current EP002 production-proof seal must revoke an otherwise identical operator UI adoption receipt");
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
}
console.log("test_operator_ui_acceptance: PASS (HyperFrames browser resolver, no-network headless protocol, refresh/adoption controls, manual-ack rejection)");
