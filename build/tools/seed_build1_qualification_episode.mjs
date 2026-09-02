#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import ffmpegPath from "ffmpeg-static";
import { prepareEpisodeIntake } from "./lib/episode_intake.mjs";

const ROOT = process.cwd();
const CAMPAIGN_PATH = path.join(ROOT, "BUILD1_QUALIFICATION_CAMPAIGN.json");
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const sha256File = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const put = (file, value) => {
  const target = path.join(ROOT, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, value);
  return target;
};

function argValue(args, name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : null;
}

function loadCampaign() {
  return JSON.parse(fs.readFileSync(CAMPAIGN_PATH, "utf8"));
}

export function qualificationChannelProfile(row) {
  return `# Channel profile\n\n- Name: Build-1 Qualification Documentary\n- Context: ${row.context}\n- Profile: ${row.profile}\n- Format: evidence-led source-heavy documentary\n- Market: qualification fixture\n- Primary audience: general documentary audience\n- Runtime: 8-12 minutes\n- Voice: factual, source-aware, visually varied\n- Qualification boundary: dummy integration-readiness run only; never production proof\n`;
}

export function assertCommittedQualificationProfile(root, row) {
  const profilePath = path.join(root, "production", "CHANNEL_PROFILE.md");
  const expected = qualificationChannelProfile(row);
  if (!fs.existsSync(profilePath) || fs.readFileSync(profilePath, "utf8") !== expected) {
    throw new Error("qualification channel profile is not the committed protected profile for this campaign episode");
  }
  return profilePath;
}

function qualificationScript(row, episode) {
  return `# ${episode} — Build-1 source-heavy qualification episode\n\nThis dummy episode stress-tests the reusable autonomous video pipeline across intake, sourcing, planning, media review, narration, timing, rendering, QA, recovery, and delivery. It is deliberately written as a source-heavy documentary about how cities keep drinking water moving during extreme heat. The episode must distinguish verified facts from illustrative material, preserve provenance, reject stale or mismatched assets, and remain portable across channel profiles.\n\nThe story begins with a simple question: when a heat wave pushes demand upward, what prevents a city water system from failing? The episode follows the chain from reservoirs and treatment plants through pumps, storage tanks, pressure zones, maintenance crews, and household taps. It requires a mix of archival or rights-cleared public infrastructure imagery, generated explanatory visuals, maps, simple data graphics, ambient sound, narration, captions, and final loudness and timing checks.\n\nEvery visual must be bound to the current ${episode} job and must not reuse another episode's mutable state. Source-heavy shots should prefer clearly attributable public-domain or rights-cleared infrastructure material. Generated visuals should be used for concepts that are hard to source directly, such as pressure-zone diagrams, underground pipe cutaways, and simplified pump-flow explanations. Any unavailable provider route must fail closed or use a declared safe fallback rather than fabricate evidence.\n\nThe final assembly should demonstrate coherent pacing, source attribution, readable text, caption synchronization, stable audio, no clipping, no unexplained silence, no stale cache reuse, and a machine-reviewable final QA packet. This qualification script is intentionally longer than a minimal fixture so downstream timing and planning contracts receive nontrivial input.\n`;
}

function generateQualificationAudio(target, durationSeconds = 90) {
  if (!ffmpegPath || !fs.existsSync(ffmpegPath)) throw new Error("project ffmpeg-static binary is unavailable");
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const result = spawnSync(ffmpegPath, [
    "-hide_banner", "-loglevel", "error", "-y",
    "-f", "lavfi", "-i", `sine=frequency=220:sample_rate=48000:duration=${durationSeconds}`,
    "-filter:a", "volume=0.035",
    "-ac", "1", "-ar", "48000", "-codec:a", "libmp3lame", "-b:a", "128k",
    target,
  ], { encoding: "utf8", shell: false });
  if (result.status !== 0 || !fs.existsSync(target) || fs.statSync(target).size < 1024) {
    throw new Error(`qualification audio generation failed: ${String(result.stderr || result.stdout || result.error?.message || "unknown error").trim()}`);
  }
  return target;
}

function materializeQualificationFixture(episode) {
  const specPath = path.join(ROOT, "build", "fixtures", "countdown_three.json");
  // make_fixture_episode.mjs is protected by stage-context capability checks and must only be
  // reached through the documented npm wrapper. A direct Node spawn bypasses stage_runner's fresh
  // capability/heartbeat/direct-parent binding and correctly fails closed on clean hosted compute.
  const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
  const specArg = path.relative(ROOT, specPath).replaceAll("\\", "/");
  const result = spawnSync(npmCommand, ["run", "fixture", "--", "--spec", specArg, "--episode", episode, "--force"], {
    cwd: ROOT,
    encoding: "utf8",
    shell: false,
    env: { ...process.env, EPISODE_ID: episode },
  });
  const manifestPath = path.join(ROOT, "build", "fixtures", `${episode}_manifest.json`);
  const audioPath = path.join(ROOT, "assets", "fixtures", `${episode}_audio.mp3`);
  if (result.status !== 0 || !fs.existsSync(manifestPath) || !fs.existsSync(audioPath)) {
    throw new Error(`qualification fixture materialization failed: ${String(result.stderr || result.stdout || result.error?.message || "missing fixture outputs").trim()}`);
  }
  return { specPath, manifestPath, audioPath };
}

export function seedQualificationEpisode({ campaignEpisodeId = "B1Q-NEWS-001" } = {}) {
  const campaign = loadCampaign();
  const row = campaign.episodes.find(item => item.id === campaignEpisodeId);
  if (!row) throw new Error(`unknown qualification episode ${campaignEpisodeId}`);
  const episode = row.canonicalEpisode;
  if (!/^EP\d{3}$/.test(String(episode || ""))) throw new Error(`${row.id} has invalid canonicalEpisode`);

  const jobId = `build1-${row.id.toLowerCase()}-${episode.toLowerCase()}`;
  const profileText = qualificationChannelProfile(row);
  const scriptText = qualificationScript(row, episode);

  const profilePath = assertCommittedQualificationProfile(ROOT, row);
  const fixture = materializeQualificationFixture(episode);
  const jobScript = put(`production/jobs/${jobId}/script.md`, scriptText);
  const jobAudio = path.join(ROOT, `production/jobs/${jobId}/narration.mp3`);
  fs.mkdirSync(path.dirname(jobAudio), { recursive: true });
  fs.copyFileSync(fixture.audioPath, jobAudio);

  put(`production/jobs/${jobId}/job.json`, `${JSON.stringify({
    schemaVersion: 1,
    jobId,
    episode,
    channel: "Build-1 Qualification Documentary",
    qualification: {
      campaignId: campaign.campaignId,
      campaignEpisodeId: row.id,
      audioKind: "deterministic-synthetic-valid-mp3",
      truthBoundary: "Dummy qualification only; never a real production episode or PRODUCTION_PROVEN.",
    },
    inputs: { audio: "narration.mp3", script: "script.md" },
  }, null, 2)}\n`);

  put(`production/reservations/${episode}/reservation.json`, `${JSON.stringify({
    schemaVersion: 1,
    episode,
    jobId,
    qualificationCampaignId: campaign.campaignId,
    campaignEpisodeId: row.id,
  }, null, 2)}\n`);

  const profile = {
    path: path.relative(ROOT, profilePath).replaceAll("\\", "/"),
    sha256: sha256(profileText),
    channel: "Build-1 Qualification Documentary",
  };

  prepareEpisodeIntake({
    root: ROOT,
    episode,
    audioSource: jobAudio,
    scriptSource: jobScript,
    channel: profile.channel,
    profile,
    supervisor: {
      jobId,
      sourceAudio: "narration.mp3",
      sourceScript: "script.md",
      engineIdentity: "build1-qualification-seeder-v1",
    },
  });

  const receipt = {
    schemaVersion: 1,
    campaignId: campaign.campaignId,
    campaignEpisodeId: row.id,
    canonicalEpisode: episode,
    jobId,
    context: row.context,
    profile: row.profile,
    channelProfileSha256: profile.sha256,
    scriptSha256: sha256(scriptText),
    audioSha256: sha256File(jobAudio),
    audioBytes: fs.statSync(jobAudio).size,
    fixtureSpec: path.relative(ROOT, fixture.specPath).replaceAll("\\", "/"),
    fixtureManifest: path.relative(ROOT, fixture.manifestPath).replaceAll("\\", "/"),
    fixtureManifestSha256: sha256File(fixture.manifestPath),
    seededAt: new Date().toISOString(),
    truthBoundary: "Dummy integration-readiness qualification only; never a real production episode or PRODUCTION_PROVEN.",
  };
  put(`build/qualification/${campaign.campaignId}/${row.id}/seed-receipt.json`, `${JSON.stringify(receipt, null, 2)}\n`);
  return receipt;
}

function main(args = process.argv.slice(2)) {
  const campaignEpisodeId = argValue(args, "--episode-id") || "B1Q-NEWS-001";
  const receipt = seedQualificationEpisode({ campaignEpisodeId });
  process.stdout.write(`${JSON.stringify(receipt, null, 2)}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); }
  catch (error) { console.error(error?.stack || error?.message || String(error)); process.exitCode = 1; }
}
