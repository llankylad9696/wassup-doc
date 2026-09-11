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
  qualificationPackageRunner,
  resolveDeclaredEvidence,
  qualificationModeArgs,
  qualificationNoEgressEnvironment,
  resolveQualificationItemNameAuthority,
  resolveQualificationPreflightContext,
  runCampaignEpisode,
  validateQualificationTerminalCompletion,
  validateCampaign,
  validateExecutionMap,
  writeExecutionPacket,
} from "./build1_qualification_campaign.mjs";
import {
  assertCommittedQualificationProfile,
  loadQualificationChannelIntelligence,
  loadQualificationScenario,
  materializeQualificationChannelIntelligence,
  qualificationChannelProfile,
} from "./seed_build1_qualification_episode.mjs";
import { build1QualificationFixtureReview, build1QualificationFixtureReviewNoEgressEligibility, BUILD1_FIXTURE_REVIEW_MODEL } from "./lib/build1_qualification_fixture_media_review.mjs";
import {materializationFollowupWorkflowToken, sealQualificationMaterializationFollowup} from "./lib/autopilot_supervisor.mjs";
import {computeBatchHash} from "./lib/batch_hash.mjs";
import {readS15MaterializationFollowupDispatch} from "./lib/s15_materialization_followup_dispatch.mjs";
import {validateBuild1QualificationScenarioMedia} from "./lib/build1_qualification_scenario_guard.mjs";

{
  const beats = [
    {id: "hook", role: "hook", text: "a hand reaches for a shelf", visualAnchors: ["shelf"], queryFamilies: ["shelf"]},
    {id: "detail", role: "item-detail", text: "the package is shown", visualAnchors: ["package"], queryFamilies: ["package"]},
  ];
  const valid = validateBuild1QualificationScenarioMedia({narration: beats, media: [
    {id: "shelf-still", kind: "image", for: "hook", subject: "shelf"},
    {id: "package-clip", kind: "video", for: "detail", subject: "package"},
  ]});
  assert.equal(valid.ok, true, "valid authored image/video rows must pass the structural guard");
  assert.equal(valid.checkedRows, 2);

  const hookOnly = validateBuild1QualificationScenarioMedia({narration: beats, media: undefined});
  assert.equal(hookOnly.ok, true, "a hook/image-only scenario with no authored media row remains valid");

  const actionWordingOnly = validateBuild1QualificationScenarioMedia({
    narration: [{id: "action", text: "a hand lifts the package", visualAnchors: ["package"]}],
    media: undefined,
  });
  assert.equal(actionWordingOnly.ok, true, "lexical action wording without an authored marker must not invent a media requirement");

  const unknownFor = validateBuild1QualificationScenarioMedia({narration: beats, media: [
    {id: "orphan", kind: "image", for: "missing-beat", subject: "shelf"},
  ]});
  assert.equal(unknownFor.ok, false);
  assert.match(unknownFor.errors.join("\n"), /unknown scenario beat/);

  const malformed = validateBuild1QualificationScenarioMedia({narration: beats, media: [
    {id: "duplicate", kind: "image", for: "hook", subject: "shelf"},
    {id: "duplicate", kind: "audio", for: "detail", subject: ""},
  ]});
  assert.equal(malformed.ok, false);
  assert.match(malformed.errors.join("\n"), /duplicates duplicate/);
  assert.match(malformed.errors.join("\n"), /kind must be one of image or video/);
  assert.match(malformed.errors.join("\n"), /subject must be a non-empty string/);
}

{
  const preflightFile = path.join(process.cwd(), "build", "tools", "preflight.mjs");
  const syntax = spawnSync(process.execPath, ["--check", preflightFile], { encoding: "utf8" });
  assert.equal(syntax.status, 0, syntax.stderr || syntax.stdout);
  const preflightSource = fs.readFileSync(preflightFile, "utf8");
  assert.match(preflightSource, /ensureMaintenance\(\{ root: ROOT, allowExternalRefreshes: !qualificationContext \}\)/,
    "the exact seeded qualification preflight must enter maintenance in local-only mode instead of probing external providers/capabilities");
  assert.match(preflightSource, /requiredFails = localRequiredChecks\(\{ requireMemoryFloor: false \}\)/,
    "seeded qualification must not depend on transient host free-memory capacity");
  assert.match(preflightSource, /if \(requireMemoryFloor\) direct\.push\(\{ name: "Memory", ok: os\.freemem\(\) >= 2 \* 1024 \*\* 3 \}\)/,
    "ordinary production must retain the HyperFrames free-memory floor");
  assert.match(preflightSource, /requiredFails = localRequiredChecks\(\);[\s\S]*doctor JSON unavailable/,
    "ordinary Windows doctor fallback must retain the full local requirement set");
  assert.match(preflightSource, /memoryOnlyHostBlock[\s\S]*host-resource-blocked/,
    "ordinary Memory-only production failure must remain typed as a host-resource block");

  const youtubeMetaFile = path.join(process.cwd(), "build", "tools", "youtube_meta.mjs");
  const youtubeMetaSource = fs.readFileSync(youtubeMetaFile, "utf8");
  assert.match(youtubeMetaSource, /validateTranscriptEvidence\(ROOT, EP, candidate\)/,
    "YouTube packaging must consume the shared identity-bound transcript contract, including the exact Build-1 fixture exception");
  assert.doesNotMatch(youtubeMetaSource, /if\s*\(doc\.engine\s*!==\s*[\"']assemblyai-v2[\"']\)/,
    "YouTube packaging must not bypass the shared qualification-aware transcript validator with a raw engine check");

  const visualQaFile = path.join(process.cwd(), "build", "tools", "audit_visual.mjs");
  const visualQaSource = fs.readFileSync(visualQaFile, "utf8");
  assert.match(visualQaSource, /episodeRaw[\s\S]*String\(episodeRaw\)\.toUpperCase\(\)/,
    "visual QA must stamp the canonical uppercase episode identity even when a runner inherits lowercase EPISODE_ID");

  const seedFile = path.join(process.cwd(), "build", "tools", "seed_build1_qualification_episode.mjs");
  const seedSource = fs.readFileSync(seedFile, "utf8");
  assert.match(seedSource, /make_fixture_episode\.mjs/);
  assert.match(seedSource, /EPISODE_ID: episode/);
  assert.match(seedSource, /fs\.copyFileSync\(fixture\.audioPath, jobAudio\)/);
  assert.doesNotMatch(seedSource, /countdown_three/, "qualification seeding must select the campaign row scenario rather than relabel one shared fixture");

  const mediaPreflightFile = path.join(process.cwd(), "build", "tools", "preflight_media_sources.mjs");
  const mediaPreflightSource = fs.readFileSync(mediaPreflightFile, "utf8");
  assert.match(mediaPreflightSource, /const fixtureRun=isFixtureEpisode\(EPISODE\)/);
  assert.match(mediaPreflightSource, /fixtureRun\s*\? \{essential:new Set\(\[FIXTURE_PROVIDER_ID\]\)/);
  assert.match(mediaPreflightSource, /const coverage=fixtureRun\s*\? \{ok:failures===0,uncovered:\[\]\}/);
}

const fixtureEpisode = ["EP", "901"].join("");

{
  const fakeNpmCli = path.join(os.tmpdir(), "build1-fake-npm-cli.js");
  const windows = qualificationPackageRunner({
    platform: "win32",
    execPath: "C:\\Program Files\\nodejs\\node.exe",
    npmExecPath: fakeNpmCli,
    exists: file => file === fakeNpmCli,
  });
  assert.equal(windows.command, "C:\\Program Files\\nodejs\\node.exe");
  assert.deepEqual(windows.prefix, [fakeNpmCli], "Windows qualification must execute npm through node + npm-cli.js with shell:false");
  assert.throws(() => qualificationPackageRunner({
    platform: "win32",
    execPath: "C:\\Program Files\\nodejs\\node.exe",
    npmExecPath: null,
    exists: () => false,
  }), /shell-free npm CLI entry point is unavailable/);
}

{
  const args = qualificationModeArgs(fixtureEpisode);
  assert.deepEqual(args.slice(0, 7), ["run", "mode", "--", "codex-only", "--episode", fixtureEpisode, "--switch"]);
  assert.equal(args[7], "--reason");
  assert.match(args[8], /Codex-only/);
  assert.throws(() => qualificationModeArgs("B1Q-NEWS-001"), /canonical EP###/);
}

{
  const profileRoot=fs.mkdtempSync(path.join(os.tmpdir(),"build1-profile-"));
  const profileFile=path.join(profileRoot,"production","CHANNEL_PROFILE.md");
  fs.mkdirSync(path.dirname(profileFile),{recursive:true});
  fs.writeFileSync(profileFile,"wrong profile\n");
  assert.throws(()=>assertCommittedQualificationProfile(profileRoot),/not the committed protected umbrella profile/);
  assert.equal(fs.readFileSync(profileFile,"utf8"),"wrong profile\n","qualification seeding never rewrites a protected profile");
  fs.writeFileSync(profileFile,qualificationChannelProfile());
  assert.equal(assertCommittedQualificationProfile(profileRoot),profileFile);
  fs.writeFileSync(profileFile,qualificationChannelProfile().replace(/\n/g,"\r\n"));
  assert.equal(assertCommittedQualificationProfile(profileRoot),profileFile,"qualification profile comparison must be stable across Git LF/CRLF checkout conventions");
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
    ["B1Q-NEWS-001", "ctx-a", "source-heavy-news-documentary"],
    ["B1Q-HISTORY-002", "ctx-a", "evergreen-history-science"],
    ["B1Q-FINTECH-003", "ctx-b", "data-finance-technology"],
    ["B1Q-LIFESTYLE-004", "ctx-c", "mixed-lifestyle-product-how-to"],
    ["B1Q-DEGRADE-005", "ctx-b", "adversarial-provider-degradation"],
  ].map(([id, context, profile], index) => ({
    id, context, profile,
    canonicalEpisode: ["EP", String(901 + index)].join(""),
    scenario: `build/fixtures/build1_qualification/test-${index + 1}.scenario.json`,
    channelIntelligence: `build/fixtures/build1_qualification/test-${index + 1}.channel_profile.json`,
  })),
  executionOrder: ["B1Q-NEWS-001", "B1Q-HISTORY-002", "B1Q-FINTECH-003", "B1Q-LIFESTYLE-004", "B1Q-DEGRADE-005"],
};
assert.equal(validateCampaign(campaign), campaign);
assert.throws(() => validateCampaign({ ...campaign, episodes: campaign.episodes.slice(0, 4), executionOrder: campaign.executionOrder.slice(0, 4) }), /at least five episodes/);
assert.throws(() => validateCampaign({ ...campaign, episodes: campaign.episodes.map((row, index) => index === 1 ? { ...row, scenario: campaign.episodes[0].scenario } : row) }), /unique committed scenario descriptors/);

{
  const repoRoot = process.cwd();
  const liveCampaign = validateCampaign(JSON.parse(fs.readFileSync(path.join(repoRoot, "BUILD1_QUALIFICATION_CAMPAIGN.json"), "utf8")));
  const activeFile = path.join(repoRoot, "build", "intelligence", "channel_profile.json");
  const activeBefore = fs.readFileSync(activeFile);
  const corpus = JSON.parse(fs.readFileSync(path.join(repoRoot, "assets", "fixtures", "corpus", "index.json"), "utf8"));
  const corpusIds = new Set((corpus.assets || []).map(asset => asset.fixtureId));
  const scenarioHashes = new Set(), profileHashes = new Set(), scenarioIds = new Set();
  const profileRoot = fs.mkdtempSync(path.join(os.tmpdir(), "build1-profile-materialize-"));
  try {
    for (const row of liveCampaign.episodes) {
      const scenario = loadQualificationScenario(repoRoot, liveCampaign, row);
      const profile = loadQualificationChannelIntelligence(repoRoot, liveCampaign, row);
      assert.equal(scenario.doc.campaignEpisodeId, row.id);
      assert.equal(profile.doc.qualification.campaignEpisodeId, row.id);
      assert.equal(profile.doc.qualification.synthetic, true);
      assert.notEqual(scenario.doc.id, "countdown_three", `${row.id} must carry its own fixture semantics`);
      assert(scenario.doc.media.every(asset => corpusIds.has(asset.id)), `${row.id} scenario may reference only frozen corpus assets`);
      scenarioHashes.add(scenario.sha256);
      profileHashes.add(profile.sha256);
      scenarioIds.add(scenario.doc.id);
      const active = materializeQualificationChannelIntelligence(profileRoot, profile);
      assert.equal(active.sha256, profile.sha256, `${row.id} must seed exact descriptor bytes into build/intelligence/channel_profile.json`);
      assert.deepEqual(JSON.parse(fs.readFileSync(active.path, "utf8")), profile.doc);
    }
    assert.equal(scenarioHashes.size, 5, "all five qualification rows need distinct scenario bytes");
    assert.equal(profileHashes.size, 5, "all five qualification rows need distinct channel-intelligence bytes");
    assert.equal(scenarioIds.size, 5, "all five qualification rows need distinct scenario semantics");
    assert.deepEqual(fs.readFileSync(activeFile), activeBefore, "descriptor validation/materialization tests must not mutate ordinary production channel intelligence");
  } finally {
    fs.rmSync(profileRoot, { recursive: true, force: true });
  }
}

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
    const qualificationSpawns = [];
    const nonterminal = runCampaignEpisode({
      ...common,
      spawn: (command, args, options) => { qualificationSpawns.push({command, args, options}); return successSpawn(); },
      terminalValidator: () => ({ ok: false, reason: "completed-job-missing", error: null }),
    });
    assert.equal(qualificationSpawns.length, 2, "qualification episode runs mode normalization followed by bounded autopilot");
    assert.equal(qualificationSpawns[1].args.includes("--qualification-materialization-handoff"), true,
      "qualification campaign explicitly requests the materialization process-boundary handoff without changing the default autopilot contract");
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
  const hashFile = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  const write = (relative, value) => {
    const file = path.join(qroot, ...relative.split("/"));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof value === "string" || Buffer.isBuffer(value) ? value : `${JSON.stringify(value, null, 2)}\n`);
    return file;
  };
  try {
    const qcampaign = campaign;
    const advertisedEnv = {
      BUILD1_QUALIFICATION_CAMPAIGN_ID: qcampaign.campaignId,
      BUILD1_QUALIFICATION_EPISODE_ID: qcampaign.episodes[0].id,
      BUILD1_QUALIFICATION_CANONICAL_EPISODE: qcampaign.episodes[0].canonicalEpisode,
    };
    assert.equal(resolveQualificationPreflightContext({ root: qroot, env: advertisedEnv }), null,
      "workflow-level qualification identity is only advertised before a canonical seed receipt exists");
    const passiveGuard = qualificationNoEgressEnvironment({ root: qroot, env: { ...advertisedEnv, NODE_OPTIONS: "--trace-warnings" } });
    assert.equal(passiveGuard.active, false, "unseeded/passive roots must not receive qualification network-guard authority");
    assert.equal(passiveGuard.env.NODE_OPTIONS, "--trace-warnings", "ordinary/passive execution environment remains unchanged");
    write("BUILD1_QUALIFICATION_CAMPAIGN.json", qcampaign);
    write("build/tools/lib/no_network_guard.cjs", fs.readFileSync(path.join(process.cwd(), "build", "tools", "lib", "no_network_guard.cjs")));
    assert.equal(resolveQualificationPreflightContext({ root: qroot, env: advertisedEnv }), null,
      "a committed campaign descriptor alone must not activate qualification semantics in a passive root");
    const protectedProfile = write("production/CHANNEL_PROFILE.md", qualificationChannelProfile());
    const protectedHash = hashFile(protectedProfile);
    const observedScenarioHashes = new Set(), observedProfileHashes = new Set();
    for (const [index, row] of qcampaign.episodes.entries()) {
      const episode = row.canonicalEpisode;
      const scenario = {
        schemaVersion: 1,
        kind: "build1-qualification-scenario",
        campaignId: qcampaign.campaignId,
        campaignEpisodeId: row.id,
        context: row.context,
        profile: row.profile,
        id: `preflight-scenario-${index + 1}`,
        narration: [{ id: "hook", text: `synthetic preflight script for row ${index + 1}` }],
        items: [{ n: 1, name: `synthetic display label ${index + 1}`, cue: `synthetic cue ${index + 1}` }],
        media: [
          {id:"a", kind:"image", for:"hook", subject:"synthetic hook"},
          {id:"b", kind:"image", for:"hook", subject:"synthetic hook detail"},
          {id:"c", kind:"video", for:"hook", subject:"synthetic hook motion"},
        ],
      };
      const scenarioFile = write(row.scenario, scenario);
      const scenarioHash = hashFile(scenarioFile);
      observedScenarioHashes.add(scenarioHash);
      const profileDescriptor = {
        qualification: {
          campaignId: qcampaign.campaignId,
          campaignEpisodeId: row.id,
          context: row.context,
          profile: row.profile,
          synthetic: true,
        },
        row: index + 1,
      };
      const profileSourceFile = write(row.channelIntelligence, profileDescriptor);
      const profileHash = hashFile(profileSourceFile);
      observedProfileHashes.add(profileHash);
      const activeProfileFile = write("build/intelligence/channel_profile.json", fs.readFileSync(profileSourceFile));
      const jobId = `preflight-${index + 1}`;
      const scriptText = `${scenario.narration[0].text}\n`;
      const scriptFile = write(`production/jobs/${jobId}/script.md`, scriptText);
      const audioFile = write(`production/jobs/${jobId}/narration.mp3`, Buffer.from(`audio-row-${index + 1}`));
      const fixtureMediaDir = `assets/fixtures/${episode}`;
      const fixtureSubject = `synthetic qualification source ${index + 1}`;
      const fixtureSourceFile = write(`${fixtureMediaDir}/source-note.png`, Buffer.from(`fixture-source-row-${index + 1}`));
      const fixtureSourceSha = hashFile(fixtureSourceFile);
      write(`${fixtureMediaDir}/history_manifest.json`, {
        episode,
        generatedAt: "1970-01-01T00:00:00.000Z",
        assets: [{
          id: "source-note", file: `${fixtureMediaDir}/source-note.png`, mediaType: "document",
          source: "fixture-local", sourceUrl: `fixture://build1-qualification/${episode.toLowerCase()}/source-document/source-note`,
          license: "cc0", sha256: fixtureSourceSha, width: 1600, height: 1000, durationSec: null,
          subject: fixtureSubject,
        }],
        synthetic: "synthetic-fixture", syntheticEpisode: episode,
      });
      const manifestFile = write(`build/fixtures/${episode}_manifest.json`, {
        episode, specId: scenario.id, specSha256: scenarioHash, mediaDir: fixtureMediaDir,
        expectedCues: scenario.items.map(item => ({ n: item.n, name: item.name, cue: item.cue, expectedAnnounceSec: 0 })),
      });
      write("build/production_mode.json", { mode: "codex-only", episode });
      const receipt = {
        schemaVersion: 1,
        campaignId: qcampaign.campaignId,
        campaignEpisodeId: row.id,
        canonicalEpisode: episode,
        jobId,
        scenarioSha256: scenarioHash,
        channelIntelligenceSha256: profileHash,
        channelProfileSha256: protectedHash,
        scriptSha256: hashFile(scriptFile),
        audioSha256: hashFile(audioFile),
        fixtureManifestSha256: hashFile(manifestFile),
        bindings: {
          scenario: { path: row.scenario, sha256: scenarioHash },
          profile: { sourcePath: row.channelIntelligence, path: "build/intelligence/channel_profile.json", sha256: profileHash },
          script: { path: `production/jobs/${jobId}/script.md`, sha256: hashFile(scriptFile) },
          audio: { path: `production/jobs/${jobId}/narration.mp3`, sha256: hashFile(audioFile) },
          manifest: { path: `build/fixtures/${episode}_manifest.json`, sha256: hashFile(manifestFile) },
        },
        protectedChannelProfile: { path: "production/CHANNEL_PROFILE.md", sha256: protectedHash },
      };
      write(`build/qualification/build1-multi-context-s0-s30-v1/${row.id}/seed-receipt.json`, receipt);
      const env = {
        BUILD1_QUALIFICATION_CAMPAIGN_ID: qcampaign.campaignId,
        BUILD1_QUALIFICATION_EPISODE_ID: row.id,
        BUILD1_QUALIFICATION_CANONICAL_EPISODE: episode,
      };
      const context = resolveQualificationPreflightContext({ root: qroot, env });
      assert.equal(context.providerRoute, "fixture-local");
      assert.equal(context.canonicalEpisode, episode);
      assert.equal(context.scenario, row.scenario);
      assert.deepEqual(resolveQualificationItemNameAuthority({ root: qroot, env }), {
        kind: "build1-qualification-fixture-manifest",
        canonicalEpisode: episode,
        rows: [{ n: 1, name: `synthetic display label ${index + 1}` }],
      }, "qualification display-name authority must come from exact scenario rows cross-checked against the bound fixture manifest");
      if (index === 0) {
        const guarded = qualificationNoEgressEnvironment({ root: qroot, env, allowLoopback: true });
        assert.equal(guarded.active, true, "exact seeded qualification identity activates the process no-egress guard");
        assert.equal(guarded.env.BUILD1_QUALIFICATION_NO_EGRESS, "1");
        assert.equal(guarded.env.WASSUP_DOC_NETWORK_GUARD_ALLOW_LOOPBACK, "1");
        const external = spawnSync(process.execPath, ["-e", "fetch('https://example.com')"], { cwd: qroot, env: guarded.env, encoding: "utf8", shell: false, timeout: 10_000 });
        assert.notEqual(external.status, 0, "seeded qualification external fetch must be process-denied");
        assert.match(`${external.stdout || ""}${external.stderr || ""}`, /BUILD1_QUALIFICATION_NETWORK_FORBIDDEN/, "external denial remains typed");
        const localSource = "const fs=require('node:fs'); const cp=require('node:child_process'); if(!fs.existsSync('BUILD1_QUALIFICATION_CAMPAIGN.json')) process.exit(2); const c=cp.spawnSync(process.execPath,['-e',\"require('node:fs').accessSync('BUILD1_QUALIFICATION_CAMPAIGN.json')\"]); process.exit(c.status||0)";
        const local = spawnSync(process.execPath, ["-e", localSource], { cwd: qroot, env: guarded.env, encoding: "utf8", shell: false, timeout: 10_000 });
        assert.equal(local.status, 0, `seeded qualification guard must preserve local FS/child-process work: ${local.stderr || local.stdout}`);
        const inheritedSource = "const cp=require('node:child_process'); const r=cp.spawnSync(process.execPath,['-e',\"fetch('https://example.com')\"],{encoding:'utf8'}); process.stdout.write((r.stdout||'')+(r.stderr||'')); process.exit(r.status===0?9:0)";
        const inherited = spawnSync(process.execPath, ["-e", inheritedSource], { cwd: qroot, env: guarded.env, encoding: "utf8", shell: false, timeout: 10_000 });
        assert.equal(inherited.status, 0, "descendant Node process must inherit the seeded qualification guard through NODE_OPTIONS");
        assert.match(inherited.stdout, /BUILD1_QUALIFICATION_NETWORK_FORBIDDEN/);
        const loopbackSource = "const http=require('node:http'); const s=http.createServer((q,r)=>{r.end('ok')}); s.listen(0,'127.0.0.1',async()=>{try{const p=s.address().port; const r=await fetch('http://127.0.0.1:'+p+'/proof'); const t=await r.text(); console.log('LOOPBACK_'+t.toUpperCase()); s.close(()=>process.exit(0));}catch(e){console.error(e);s.close(()=>process.exit(3));}})";
        const loopback = spawnSync(process.execPath, ["-e", loopbackSource], { cwd: qroot, env: guarded.env, encoding: "utf8", shell: false, timeout: 10_000 });
        assert.equal(loopback.status, 0, `loopback mechanism proof must remain available: ${loopback.stderr || loopback.stdout}`);
        assert.match(loopback.stdout, /LOOPBACK_OK/);
      }
      assert.equal(context.scenarioSha256, scenarioHash, "qualification context must expose the exact seed-bound scenario hash for downstream evidence binding");
      assert.equal(context.channelIntelligence, row.channelIntelligence);
      assert.equal(context.channelIntelligenceSha256, profileHash);
      if (index === 0) {
        const noEgress = build1QualificationFixtureReviewNoEgressEligibility({root: qroot, env, episode});
        assert.equal(noEgress.eligible, true, "a fully seeded qualification may execute S15 through its local fixture reviewer without transmission authority");
        assert.equal(noEgress.mode, "qualification-fixture-local");
        assert.equal(noEgress.providerRoute, "fixture-local");
        assert.equal(noEgress.networkAllowed, false);
        assert.equal(noEgress.providerCalls, 0);
        // A legitimate S14 materialization handoff re-enters llm_review_media in exact-frontier
        // mode.  The local fixture exception is not a seal bypass: publish one deterministic,
        // hash-bound read-only plan for exactly the materialized pair, then prove the fresh
        // workflow identity disappears if those summary bytes drift.
        const reviewDir = path.join(qroot, "assets", "history", "_review");
        fs.mkdirSync(reviewDir, {recursive: true});
        const materializedArtifact = path.join(reviewDir, "materialization-followup.png");
        fs.writeFileSync(materializedArtifact, Buffer.from("qualification materialization follow-up exact artifact\n"));
        const materializedArtifactSha = hashFile(materializedArtifact);
        const allocationId = "materialization_followup_fixture", candidateId = "fixture-local:materialization-followup", substitutedCandidateId = "fixture-local:materialization-followup-substitute";
        const materializedCandidate = {id: candidateId, provider: "fixture-local", providerId: "materialization-followup", mediaType: "image",
          localPreview: path.relative(qroot, materializedArtifact).replaceAll("\\", "/"), rawRights: "cc0", license: "cc0", rightsStatus: "usable"};
        const substitutedCandidate = {...materializedCandidate, id: substitutedCandidateId, providerId: "materialization-followup-substitute"};
        const candidateSheet = {schemaVersion: 2, episode, producerAgent: "qualification-fixture", producerRunId: "materialization-followup",
          plan: "fixture", planSha256: "f".repeat(64), items: {[allocationId]: {beatId: allocationId, allocationId, outcome: "selected", mediaType: "image",
            mustShow: ["fixture product"], mustAvoid: [], visualIntent: "fixture product evidence", actionRequirement: {mode: "none"}, candidates: [materializedCandidate, substitutedCandidate]}}};
        candidateSheet.batchHash = computeBatchHash(candidateSheet);
        materializedCandidate.reviewEvidence = {batchHash: candidateSheet.batchHash, artifactSha256: materializedArtifactSha};
        substitutedCandidate.reviewEvidence = {batchHash: candidateSheet.batchHash, artifactSha256: materializedArtifactSha};
        const candidatesPath = path.join(reviewDir, "candidates.json");
        fs.writeFileSync(candidatesPath, `${JSON.stringify(candidateSheet, null, 2)}\n`);
        const requestPath = path.join(reviewDir, "frontier_expansion.json");
        fs.writeFileSync(requestPath, `${JSON.stringify({schemaVersion: 1, episode, batchHash: candidateSheet.batchHash, requestedAt: new Date().toISOString(), pairs: [{name: allocationId, candidateId}]}, null, 2)}\n`);
        const requestSha256 = hashFile(requestPath);
        const stage = {id: "S15", persistentSupervisor: {materializationRecovery: {stageId: "S14", requestFile: "assets/history/_review/frontier_expansion.json", maxAttempts: 1}}};
        const recovery = {stageId: "S14", batchHash: candidateSheet.batchHash, requestSha256, pairs: [{name: allocationId, candidateId}], attempts: 1, maxAttempts: 1};
        const materializationJob = {episode, jobId: `qualification-materialization-${episode.toLowerCase()}`, state: {}};
        assert.equal(sealQualificationMaterializationFollowup({root: qroot, job: materializationJob, stage,
          recovery: {...recovery, pairs: [{name: allocationId, candidateId: substitutedCandidateId}]}, qualification: noEgress}), null,
          "same-count recovery pair substitution cannot be sealed against a different reread request pair set");
        const sealed = sealQualificationMaterializationFollowup({root: qroot, job: materializationJob, stage, recovery, qualification: noEgress});
        assert.ok(sealed, "exact seeded materialization follow-up must produce a sealed read-only dispatch plan");
        assert.equal(sealed.summary.status, "read-only-plan");
        assert.equal(sealed.summary.transmissionOpened, false);
        assert.equal(sealed.summary.providerCalls, 0);
        assert.equal(sealed.summary.networkRequests, 0);
        assert.deepEqual(sealed.summary.units.map(unit => [unit.allocationId, unit.candidateId, unit.artifactHash]), [[allocationId, candidateId, materializedArtifactSha]],
          "materialization dispatch seal contains only the exact newly materialized hash-bound pair");
        const materializationSummaryUnit = sealed.summary.units[0], materializationActivePair = sealed.scope.activePairs[0];
        assert.ok(materializationSummaryUnit.reviewAdmissibilityManifest && /^[a-f0-9]{64}$/.test(materializationSummaryUnit.reviewAdmissibilityContractSha256),
          "materialization producer seals semantic review identity");
        assert.ok(materializationSummaryUnit.reviewExecutionManifest && /^[a-f0-9]{64}$/.test(materializationSummaryUnit.reviewExecutionContractSha256),
          "materialization producer seals review execution identity");
        assert.ok(materializationSummaryUnit.selectionProjectionManifest && /^[a-f0-9]{64}$/.test(materializationSummaryUnit.selectionProjectionSha256),
          "materialization producer seals selection projection identity");
        assert.deepEqual({
          reviewAdmissibilityManifest: materializationActivePair.reviewAdmissibilityManifest,
          reviewAdmissibilityContractSha256: materializationActivePair.reviewAdmissibilityContractSha256,
          reviewExecutionManifest: materializationActivePair.reviewExecutionManifest,
          reviewExecutionContractSha256: materializationActivePair.reviewExecutionContractSha256,
          selectionProjectionManifest: materializationActivePair.selectionProjectionManifest,
          selectionProjectionSha256: materializationActivePair.selectionProjectionSha256,
        }, {
          reviewAdmissibilityManifest: materializationSummaryUnit.reviewAdmissibilityManifest,
          reviewAdmissibilityContractSha256: materializationSummaryUnit.reviewAdmissibilityContractSha256,
          reviewExecutionManifest: materializationSummaryUnit.reviewExecutionManifest,
          reviewExecutionContractSha256: materializationSummaryUnit.reviewExecutionContractSha256,
          selectionProjectionManifest: materializationSummaryUnit.selectionProjectionManifest,
          selectionProjectionSha256: materializationSummaryUnit.selectionProjectionSha256,
        }, "actual qualification materialization scope preserves the exact frozen-consumer identities");
        const markerPath = path.join(reviewDir, "typed_frontier_review.json");
        const marker = {schemaVersion: 1, mode: "frontier", episode, jobId: materializationJob.jobId, batchHash: candidateSheet.batchHash, names: [allocationId],
          reviewScope: "materialization-follow-up", hydrateLedger: false, recoveryId: sealed.recoveryId, frontierDigest: sealed.frontierDigest,
          dispatchSummaryPath: sealed.summaryPath, dispatchSummarySha256: sealed.summarySha256};
        fs.writeFileSync(markerPath, `${JSON.stringify(marker, null, 2)}\n`);
        assert.equal(readS15MaterializationFollowupDispatch({root: qroot, marker, episode, jobId: materializationJob.jobId, batchHash: candidateSheet.batchHash}).ok, true,
          "consumer admits the exact marker-selected current read-only materialization summary");
        assert.equal(readS15MaterializationFollowupDispatch({root: qroot, marker: {...marker, dispatchSummaryPath: ""}, episode, jobId: materializationJob.jobId, batchHash: candidateSheet.batchHash}).ok, false,
          "consumer refuses a materialization marker with no dispatch summary path");
        assert.equal(readS15MaterializationFollowupDispatch({root: qroot, marker: {...marker, dispatchSummarySha256: ""}, episode, jobId: materializationJob.jobId, batchHash: candidateSheet.batchHash}).ok, false,
          "consumer refuses a materialization marker with no dispatch summary SHA");
        assert.equal(readS15MaterializationFollowupDispatch({root: qroot, marker: {...marker, recoveryId: `${sealed.recoveryId}-foreign`}, episode, jobId: materializationJob.jobId, batchHash: candidateSheet.batchHash}).ok, false,
          "consumer refuses a marker whose recovery identity is foreign to the sealed summary");
        materializationJob.state.materializationRecovery = {stage: "S14", jobId: materializationJob.jobId, batchHash: candidateSheet.batchHash, pairs: 1,
          pairSet: recovery.pairs, requestSha256, attempts: 1, maxAttempts: 1, sparseReviewFile: "assets/history/_review/typed_frontier_review.json", reviewPending: true,
          recoveryId: sealed.recoveryId, recoveryToken: sealed.recoveryToken, frontierDigest: sealed.frontierDigest,
          dispatchSummaryPath: sealed.summaryPath, dispatchSummarySha256: sealed.summarySha256};
        const savedEnv = {campaign: process.env.BUILD1_QUALIFICATION_CAMPAIGN_ID, row: process.env.BUILD1_QUALIFICATION_EPISODE_ID, episode: process.env.BUILD1_QUALIFICATION_CANONICAL_EPISODE};
        Object.assign(process.env, env);
        try {
          assert.equal(materializationFollowupWorkflowToken({root: qroot, job: materializationJob, stage}), sealed.recoveryToken,
            "fresh workflow identity exists only after the exact read-only summary is sealed");
          fs.writeFileSync(path.join(qroot, sealed.summaryPath), `${JSON.stringify({...sealed.summary, status: "draft"}, null, 2)}\n`);
          assert.equal(readS15MaterializationFollowupDispatch({root: qroot, marker, episode, jobId: materializationJob.jobId, batchHash: candidateSheet.batchHash}).ok, false,
            "consumer rehashes summary bytes and rejects drift even after the workflow token was already minted");
          assert.equal(materializationFollowupWorkflowToken({root: qroot, job: materializationJob, stage}), null,
            "changed/unsealed dispatch-summary bytes revoke the materialization follow-up identity before review can run");
          const globalReplacement = {...sealed.summary, kind: "s15-exact-dispatch-summary", status: "read-only-plan"};
          fs.writeFileSync(path.join(qroot, sealed.summaryPath), `${JSON.stringify(globalReplacement, null, 2)}\n`);
          const globalMarker = {...marker, dispatchSummarySha256: hashFile(path.join(qroot, sealed.summaryPath))};
          assert.equal(readS15MaterializationFollowupDispatch({root: qroot, marker: globalMarker, episode, jobId: materializationJob.jobId, batchHash: candidateSheet.batchHash}).ok, false,
            "consumer refuses a global S15 summary replacement even when marker path/SHA are updated to those bytes");
        } finally {
          for (const [key, value] of [["BUILD1_QUALIFICATION_CAMPAIGN_ID", savedEnv.campaign], ["BUILD1_QUALIFICATION_EPISODE_ID", savedEnv.row], ["BUILD1_QUALIFICATION_CANONICAL_EPISODE", savedEnv.episode]]) {
            if (value == null) delete process.env[key]; else process.env[key] = value;
          }
        }
        const inactiveNoEgress = build1QualificationFixtureReviewNoEgressEligibility({root: qroot, env: {}, episode});
        assert.equal(inactiveNoEgress.eligible, false, "a seeded root alone must not grant local S15 execution to an ordinary process");
        assert.equal(inactiveNoEgress.reasonCode, "QUALIFICATION_FIXTURE_REVIEW_INACTIVE");
        const foreignEpisode = `EP${String((Number(episode.slice(2)) + 1) % 1000).padStart(3, "0")}`;
        const foreignNoEgress = build1QualificationFixtureReviewNoEgressEligibility({root: qroot, env, episode: foreignEpisode});
        assert.equal(foreignNoEgress.eligible, false, "a mismatched episode cannot inherit the qualification local-review exception");
        assert.equal(foreignNoEgress.reasonCode, "QUALIFICATION_FIXTURE_REVIEW_IDENTITY_INVALID");
        const candidate = {
          id: "fixture-local:source-note", provider: "fixture-local", providerId: "source-note",
          mediaType: "document", downloadUrl: fixtureSourceFile, previewUrl: fixtureSourceFile,
          width: 1600, height: 1000, rawRights: "cc0", license: "cc0",
          localPreview: `${fixtureMediaDir}/source-note.png`,
          reviewEvidence: {batchHash: "b".repeat(64), sourceSha256: fixtureSourceSha, mediaSha256: fixtureSourceSha, artifactSha256: fixtureSourceSha},
        };
        const negativeRefused = build1QualificationFixtureReview({
          root: qroot, env, episode, sheetEpisode: episode,
          record: {mediaType:"document", mustShow:[fixtureSubject], mustAvoid:["a real-world event presented as fact"], actionRequirement:{mode:"none"}},
          candidate, resolvedArtifact: fixtureSourceFile, contentSha256: fixtureSourceSha,
        });
        assert.equal(negativeRefused.ok, false);
        assert.equal(negativeRefused.errorClass, "qualification-negative-evidence-missing",
          "fixture review must not manufacture verified-absence evidence that the bound semantic audit never established");
        const reviewed = build1QualificationFixtureReview({
          root: qroot, env, episode, sheetEpisode: episode,
          record: {mediaType:"document", mustShow:[fixtureSubject], mustAvoid:[], actionRequirement:{mode:"none"}},
          candidate, resolvedArtifact: fixtureSourceFile, contentSha256: fixtureSourceSha,
        });
        assert.equal(reviewed.ok, false);
        assert.equal(reviewed.errorClass, "qualification-semantic-evidence-incomplete",
          "a generated fixture artifact without a complete current-HEAD semantic review envelope must not synthesize reviewer scores");
        assert.throws(() => build1QualificationFixtureReview({
          root: qroot, env, episode, sheetEpisode: episode,
          record: {mediaType:"document", mustShow:[fixtureSubject], mustAvoid:[], actionRequirement:{mode:"none"}},
          candidate: {...candidate, id:"library:source-note", provider:"library"},
          resolvedArtifact: fixtureSourceFile, contentSha256: fixtureSourceSha,
        }), /refuses non-fixture-local candidate/);
      }

      fs.appendFileSync(activeProfileFile, "tamper");
      assert.throws(() => resolveQualificationPreflightContext({ root: qroot, env }), /profile binding hash mismatch/,
        `${row.id} must fail closed when its active channel intelligence changes after seeding`);
      fs.copyFileSync(profileSourceFile, activeProfileFile);
      if (index === 0) {
        write("build/production_mode.json", { mode: "claude+codex", episode });
        assert.throws(() => resolveQualificationPreflightContext({ root: qroot, env }), /Codex-only/);
        write("build/production_mode.json", { mode: "codex-only", episode });
        assert.throws(() => resolveQualificationPreflightContext({ root: qroot, env: { ...env, BUILD1_QUALIFICATION_EPISODE_ID: "" } }), /partial/);
      }
    }
    assert.equal(observedScenarioHashes.size, 5, "preflight proof must exercise five distinct scenario bindings");
    assert.equal(observedProfileHashes.size, 5, "preflight proof must exercise five distinct profile bindings");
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
