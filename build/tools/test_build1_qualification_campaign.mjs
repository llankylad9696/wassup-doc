#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  collectEvidenceIndex,
  expectedStageIds,
  resolveDeclaredEvidence,
  qualificationModeArgs,
  resolveQualificationPreflightContext,
  runCampaignEpisode,
  validateQualificationTerminalCompletion,
  validateCampaign,
  validateExecutionMap,
  writeExecutionPacket,
} from "./build1_qualification_campaign.mjs";
import {assertCommittedQualificationProfile,qualificationChannelProfile} from "./seed_build1_qualification_episode.mjs";

{
  const preflightFile = path.join(process.cwd(), "build", "tools", "preflight.mjs");
  const syntax = spawnSync(process.execPath, ["--check", preflightFile], { encoding: "utf8" });
  assert.equal(syntax.status, 0, syntax.stderr || syntax.stdout);

  const seedFile = path.join(process.cwd(), "build", "tools", "seed_build1_qualification_episode.mjs");
  const seedSource = fs.readFileSync(seedFile, "utf8");
  assert.match(seedSource, /make_fixture_episode\.mjs/);
  assert.match(seedSource, /EPISODE_ID: episode/);
  assert.match(seedSource, /fs\.copyFileSync\(fixture\.audioPath, jobAudio\)/);

  const mediaPreflightFile = path.join(process.cwd(), "build", "tools", "preflight_media_sources.mjs");
  const mediaPreflightSource = fs.readFileSync(mediaPreflightFile, "utf8");
  assert.match(mediaPreflightSource, /const fixtureRun=isFixtureEpisode\(EPISODE\)/);
  assert.match(mediaPreflightSource, /fixtureRun\s*\? \{essential:new Set\(\[FIXTURE_PROVIDER_ID\]\)/);
  assert.match(mediaPreflightSource, /const coverage=fixtureRun\s*\? \{ok:failures===0,uncovered:\[\]\}/);
}

const fixtureEpisode = ["EP", "901"].join("");

{
  const args = qualificationModeArgs(fixtureEpisode);
  assert.deepEqual(args.slice(0, 7), ["run", "mode", "--", "codex-only", "--episode", fixtureEpisode, "--switch"]);
  assert.equal(args[7], "--reason");
  assert.match(args[8], /Codex-only/);
  assert.throws(() => qualificationModeArgs("B1Q-NEWS-001"), /canonical EP###/);
}

{
  const profileRoot=fs.mkdtempSync(path.join(os.tmpdir(),"build1-profile-"));
  const row={context:"build1-documentary-news",profile:"source-heavy-news-documentary"};
  const profileFile=path.join(profileRoot,"production","CHANNEL_PROFILE.md");
  fs.mkdirSync(path.dirname(profileFile),{recursive:true});
  fs.writeFileSync(profileFile,"wrong profile\n");
  assert.throws(()=>assertCommittedQualificationProfile(profileRoot,row),/not the committed protected profile/);
  assert.equal(fs.readFileSync(profileFile,"utf8"),"wrong profile\n","qualification seeding never rewrites a protected profile");
  fs.writeFileSync(profileFile,qualificationChannelProfile(row));
  assert.equal(assertCommittedQualificationProfile(profileRoot,row),profileFile);
  fs.writeFileSync(profileFile,qualificationChannelProfile(row).replace(/\n/g,"\r\n"));
  assert.equal(assertCommittedQualificationProfile(profileRoot,row),profileFile,"qualification profile comparison must be stable across Git LF/CRLF checkout conventions");
  fs.rmSync(profileRoot,{recursive:true,force:true});
}

const stages = expectedStageIds().map((id, index) => ({
  id,
  name: `stage-${index + 1}`,
  script: `stage:${index + 1}`,
  evidence: index === 0 ? ["videos/EP###/build/a.json"] : [],
}));
const map = { schemaVersion: 1, stages };
assert.equal(validateExecutionMap(map), map);
assert.throws(() => validateExecutionMap({ schemaVersion: 1, stages: stages.slice(1) }), /contiguous S01-S30/);
assert.deepEqual(resolveDeclaredEvidence(stages[0], fixtureEpisode), [`videos/${fixtureEpisode}/build/a.json`]);

const campaign = {
  schemaVersion: 1,
  campaignId: "build1-multi-context-s0-s30-v1",
  requiredContexts: 2,
  episodes: [
    { id: "B1Q-NEWS-001", context: "ctx-a", profile: "source-heavy-news-documentary" },
    { id: "B1Q-HISTORY-002", context: "ctx-a", profile: "evergreen-history-science" },
    { id: "B1Q-FINTECH-003", context: "ctx-b", profile: "data-finance-technology" },
    { id: "B1Q-LIFESTYLE-004", context: "ctx-c", profile: "mixed-lifestyle-product-how-to" },
    { id: "B1Q-DEGRADE-005", context: "ctx-b", profile: "adversarial-provider-degradation" },
  ],
  executionOrder: ["B1Q-NEWS-001", "B1Q-HISTORY-002", "B1Q-FINTECH-003", "B1Q-LIFESTYLE-004", "B1Q-DEGRADE-005"],
};
assert.equal(validateCampaign(campaign), campaign);
assert.throws(() => validateCampaign({ ...campaign, episodes: campaign.episodes.slice(0, 4), executionOrder: campaign.executionOrder.slice(0, 4) }), /at least five episodes/);

{
  const terminalRoot = fs.mkdtempSync(path.join(os.tmpdir(), "build1-terminal-completion-"));
  const row = campaign.episodes[0];
  const jobId = `build1-${row.id.toLowerCase()}-${fixtureEpisode.toLowerCase()}`;
  const hash = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  const writeJson = (relative, value) => {
    const file = path.join(terminalRoot, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
    return file;
  };
  try {
    writeJson(`build/qualification/build1-multi-context-s0-s30-v1/${row.id}/seed-receipt.json`, {
      schemaVersion: 1,
      campaignId: campaign.campaignId,
      campaignEpisodeId: row.id,
      canonicalEpisode: fixtureEpisode,
      jobId,
    });
    const finalRelative = `videos/${fixtureEpisode}/${fixtureEpisode}_FINAL.mp4`;
    const finalFile = path.join(terminalRoot, finalRelative);
    fs.mkdirSync(path.dirname(finalFile), { recursive: true });
    fs.writeFileSync(finalFile, "terminal-final-bytes");
    const finalSha256 = hash(finalFile);
    const delivery = {
      schemaVersion: 2,
      episode: fixtureEpisode,
      status: "production-delivery-complete",
      assemblyRunId: "s25-run",
      final: { path: finalRelative, sha256: finalSha256 },
    };
    const deliveryFile = writeJson("build/delivery_complete.json", delivery);
    const deliverySha256 = hash(deliveryFile);
    const projectClose = {
      schemaVersion: 2,
      episode: fixtureEpisode,
      status: "complete",
      assemblyRunId: delivery.assemblyRunId,
      deliveryComplete: { path: "build/delivery_complete.json", sha256: deliverySha256 },
      final: delivery.final,
    };
    const projectCloseFile = writeJson("build/project_close.json", projectClose);
    const projectCloseSha256 = hash(projectCloseFile);
    writeJson(`production/completed/${jobId}/job.json`, {
      schemaVersion: 1,
      jobId,
      episode: fixtureEpisode,
      qualification: { campaignId: campaign.campaignId, campaignEpisodeId: row.id },
      state: {
        status: "completed",
        completion: {
          jobId,
          episode: fixtureEpisode,
          finalMp4: finalRelative,
          finalMp4Sha256: finalSha256,
          deliveryComplete: { path: "build/delivery_complete.json", sha256: deliverySha256 },
          projectClose: { path: "build/project_close.json", sha256: projectCloseSha256 },
        },
      },
    });
    const accepted = validateQualificationTerminalCompletion({
      root: terminalRoot,
      campaignEpisode: row,
      canonicalEpisode: fixtureEpisode,
      validateCloseFn: () => delivery,
    });
    assert.equal(accepted.ok, true, JSON.stringify(accepted));
    assert.equal(accepted.reason, "terminal-s30-complete");

    writeJson("build/project_close.json", { ...projectClose, closedAt: "changed-after-completion" });
    const staleClose = validateQualificationTerminalCompletion({
      root: terminalRoot,
      campaignEpisode: row,
      canonicalEpisode: fixtureEpisode,
      validateCloseFn: () => delivery,
    });
    assert.equal(staleClose.ok, false);
    assert.equal(staleClose.reason, "completed-job-terminal-bindings-mismatch");
  } finally {
    fs.rmSync(terminalRoot, { recursive: true, force: true });
  }
}

{
  const runRoot = fs.mkdtempSync(path.join(os.tmpdir(), "build1-run-status-"));
  const successSpawn = () => ({ status: 0, signal: null, stdout: "ok\n", stderr: "" });
  const common = {
    root: runRoot,
    campaign,
    map,
    campaignEpisodeId: campaign.episodes[0].id,
    canonicalEpisode: fixtureEpisode,
    maxStages: 30,
    spawn: successSpawn,
    resolveGitHead: () => "c".repeat(40),
  };
  try {
    const nonterminal = runCampaignEpisode({
      ...common,
      terminalValidator: () => ({ ok: false, reason: "completed-job-missing", error: null }),
    });
    assert.equal(nonterminal.receipt.exitCode, 0);
    assert.equal(nonterminal.receipt.status, "NONTERMINAL", "exit 0 must not equal campaign completion");
    assert.equal(nonterminal.receipt.terminalCompletion.reason, "completed-job-missing");

    const completed = runCampaignEpisode({
      ...common,
      terminalValidator: () => ({ ok: true, reason: "terminal-s30-complete", jobId: "job" }),
    });
    assert.equal(completed.receipt.status, "COMPLETED");

    const failed = runCampaignEpisode({
      ...common,
      spawn: () => ({ status: 7, signal: null, stdout: "", stderr: "failed" }),
      terminalValidator: () => ({ ok: true, reason: "should-not-be-consulted" }),
    });
    assert.equal(failed.receipt.status, "FAILED");
    assert.equal(failed.receipt.terminalCompletion.reason, "runner-exit-nonzero");
  } finally {
    fs.rmSync(runRoot, { recursive: true, force: true });
  }
}

{
  const qroot = fs.mkdtempSync(path.join(os.tmpdir(), "build1-preflight-context-"));
  try {
    const row = { ...campaign.episodes[0], canonicalEpisode: fixtureEpisode };
    const qcampaign = { ...campaign, episodes: [row, ...campaign.episodes.slice(1)] };
    fs.writeFileSync(path.join(qroot, "BUILD1_QUALIFICATION_CAMPAIGN.json"), JSON.stringify(qcampaign));
    fs.mkdirSync(path.join(qroot, "build"), { recursive: true });
    fs.writeFileSync(path.join(qroot, "build", "production_mode.json"), JSON.stringify({ mode: "codex-only", episode: fixtureEpisode }));
    const seedDir = path.join(qroot, "build", "qualification", "build1-multi-context-s0-s30-v1", row.id);
    fs.mkdirSync(seedDir, { recursive: true });
    fs.writeFileSync(path.join(seedDir, "seed-receipt.json"), JSON.stringify({
      campaignId: qcampaign.campaignId, campaignEpisodeId: row.id, canonicalEpisode: fixtureEpisode,
    }));
    const env = {
      BUILD1_QUALIFICATION_CAMPAIGN_ID: qcampaign.campaignId,
      BUILD1_QUALIFICATION_EPISODE_ID: row.id,
      BUILD1_QUALIFICATION_CANONICAL_EPISODE: fixtureEpisode,
    };
    const context = resolveQualificationPreflightContext({ root: qroot, env });
    assert.equal(context.providerRoute, "fixture-local");
    assert.equal(context.canonicalEpisode, fixtureEpisode);
    fs.writeFileSync(path.join(qroot, "build", "production_mode.json"), JSON.stringify({ mode: "claude+codex", episode: fixtureEpisode }));
    assert.throws(() => resolveQualificationPreflightContext({ root: qroot, env }), /Codex-only/);
    assert.throws(() => resolveQualificationPreflightContext({ root: qroot, env: { ...env, BUILD1_QUALIFICATION_EPISODE_ID: "" } }), /partial/);
  } finally {
    fs.rmSync(qroot, { recursive: true, force: true });
  }
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), "build1-campaign-"));
try {
  const evidenceFile = path.join(root, "videos", fixtureEpisode, "build", "a.json");
  fs.mkdirSync(path.dirname(evidenceFile), { recursive: true });
  fs.writeFileSync(evidenceFile, "{\"ok\":true}\n");
  const index = collectEvidenceIndex({
    root,
    campaignEpisode: campaign.episodes[0],
    canonicalEpisode: fixtureEpisode,
    map,
    gitHead: "a".repeat(40),
  });
  assert.equal(index.stages.length, 30);
  assert.equal(index.stages[0].evidencePresent, true);
  assert.equal(index.stages[0].evidence[0].exists, true);
  assert.match(index.stages[0].evidence[0].sha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(index.incompleteEvidenceStages, []);

  fs.unlinkSync(evidenceFile);
  const incomplete = collectEvidenceIndex({
    root,
    campaignEpisode: campaign.episodes[0],
    canonicalEpisode: fixtureEpisode,
    map,
  });
  assert.deepEqual(incomplete.incompleteEvidenceStages, ["S01"]);

  const packet = writeExecutionPacket({
    root,
    campaignEpisode: campaign.episodes[0],
    canonicalEpisode: fixtureEpisode,
    gitHead: "b".repeat(40),
    command: ["npm", "run", "autopilot", "--", "--canary"],
    expectedEvidencePath: "build/qualification/evidence-index.json",
    recoveryCommand: "npm run autopilot -- --canary",
  });
  assert.equal(packet.packet.status, "RUNNING");
  assert.equal(packet.packet.canonicalEpisode, fixtureEpisode);
  assert.equal(fs.existsSync(packet.file), true);
  const persisted = JSON.parse(fs.readFileSync(packet.file, "utf8"));
  assert.equal(persisted.gitHead, "b".repeat(40));
  assert.deepEqual(persisted.command, ["npm", "run", "autopilot", "--", "--canary"]);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log("build1 qualification campaign runner tests passed");
