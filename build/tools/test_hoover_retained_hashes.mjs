import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import config from "../config/w260_baseline.json" with {type: "json"};
import {canonicalizeBaselineReport, computeCanonicalReportHash, sha256File} from "./lib/stage_input_fingerprint.mjs";
import {createRetainedEvidenceManifest, hashRetainedArtifact, renderBaselineReport, validateRetainedEvidenceManifest} from "./lib/w260_baseline.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const repoRoot = makeTestTempDir("w260-retained-");
const fixtureConfig = {
  ...config,
  reportPath: "baseline.md",
  manifestPath: "baseline.json",
  scriptPath: "script.md",
  narrationPath: "narration.mp3",
  transcriptPath: "transcript.json",
  artifactPaths: [
    {stageIds: ["S01"], path: "s01.json", kind: "stage-evidence"},
    {stageIds: ["S02"], path: "script.md", kind: "script"},
    {stageIds: ["S03"], path: "narration.mp3", kind: "narration"},
    {stageIds: ["S04"], path: "transcript.json", kind: "transcript"},
    {stageIds: ["S05"], path: "s05.json", kind: "stage-evidence"},
    {stageIds: ["S06"], path: "s06.json", kind: "stage-evidence"},
    {stageIds: ["S07"], path: "s07.json", kind: "stage-evidence"},
    {stageIds: ["S08"], path: "s08.json", kind: "stage-evidence"},
  ],
};
const engineCommit = "a".repeat(40);
const write = async (relativePath, contents) => {
  const absolute = path.join(repoRoot, relativePath);
  await fs.mkdir(path.dirname(absolute), {recursive: true});
  await fs.writeFile(absolute, contents);
  return absolute;
};
const validate = (manifest, reportText, extra = {}) => validateRetainedEvidenceManifest({
  repoRoot, config: fixtureConfig, manifest, reportText, expectedEngineCommit: engineCommit, ...extra,
});
const render = (manifest, readiness) => renderBaselineReport({...manifest, reportManifestPath: fixtureConfig.manifestPath}, readiness);

try {
  const bytes = Buffer.from("retained bytes");
  const retainedFile = await write("retained.bin", bytes);
  const expectedHash = crypto.createHash("sha256").update(bytes).digest("hex");
  assert.deepEqual(await hashRetainedArtifact({repoRoot, relativePath: "retained.bin"}), {bytes: bytes.length, sha256: expectedHash});
  assert.equal(await sha256File(retainedFile), expectedHash, "sha256File returns only the digest");
  const reportSample = `before\nbaselineReportHash:\t${"b".repeat(64)}  \nafter\n`;
  assert.equal(canonicalizeBaselineReport(reportSample), `before\nbaselineReportHash:\t${"0".repeat(64)}  \nafter\n`);
  assert.equal(computeCanonicalReportHash(reportSample), computeCanonicalReportHash(reportSample.replace("b".repeat(64), "c".repeat(64))));

  await write("script.md", "script");
  await write("narration.mp3", "narration");
  await write("transcript.json", "transcript");
  for (const stage of ["s05.json", "s06.json", "s07.json", "s08.json"]) await write(stage, stage);
  const missingManifest = await createRetainedEvidenceManifest({repoRoot, config: fixtureConfig, engineCommit});
  assert.equal(missingManifest.artifactAvailability, "incomplete");
  assert.equal(missingManifest.artifacts[0].status, "missing");
  assert.equal(missingManifest.artifacts[0].bytes, null);
  assert.equal(missingManifest.artifacts[0].sha256, null);
  const missingReport = render(missingManifest, "no");
  missingManifest.baselineReportHash = computeCanonicalReportHash(missingReport);
  const missingReportFinal = render(missingManifest, "no");
  missingManifest.baselineReportHash = computeCanonicalReportHash(missingReportFinal);
  const missingReportBound = render(missingManifest, "no");
  const validMissing = await validate(missingManifest, missingReportBound);
  assert.equal(validMissing.ok, true, validMissing.errors.join("; "));

  await write("s01.json", "appeared");
  assert.equal((await validate(missingManifest, missingReportBound)).ok, false, "an absent artifact appearing invalidates the baseline");
  const currentManifest = await createRetainedEvidenceManifest({repoRoot, config: fixtureConfig, engineCommit});
  let reportText = render(currentManifest, "no");
  currentManifest.baselineReportHash = computeCanonicalReportHash(reportText);
  reportText = render(currentManifest, "no");
  currentManifest.baselineReportHash = computeCanonicalReportHash(reportText);
  reportText = render(currentManifest, "no");
  assert.equal((await validate(currentManifest, reportText)).ok, true);
  const extraArtifactManifest = {...currentManifest, artifacts: [...currentManifest.artifacts, {...currentManifest.artifacts[0]}]};
  assert.equal((await validate(extraArtifactManifest, reportText)).ok, false, "extra and duplicate inventory rows are rejected");

  await write("s01.json", "changed");
  assert.equal((await validate(currentManifest, reportText)).ok, false, "changed retained bytes invalidate the hash");
  await fs.unlink(path.join(repoRoot, "s01.json"));
  assert.equal((await validate(currentManifest, reportText)).ok, false, "a retained artifact disappearing invalidates the baseline");
  assert.equal((await validate(currentManifest, reportText, {expectedEngineCommit: "c".repeat(40)})).ok, false);

  const otherEpisode = `EP${String(2).padStart(3, "0")}`;
  await fs.mkdir(path.join(repoRoot, "videos", otherEpisode), {recursive: true});
  await write(`videos/${otherEpisode}/audio.json`, "must not become configured episode evidence");
  const scopedManifest = await createRetainedEvidenceManifest({repoRoot, config: fixtureConfig, engineCommit});
  assert.equal(scopedManifest.artifacts.some(row => row.path.includes(otherEpisode)), false, "other-episode records are outside the configured inventory");

  await assert.rejects(() => hashRetainedArtifact({repoRoot, relativePath: "../escape"}), /unsafe/);
  const danglingPath = path.join(repoRoot, "dangling.json");
  try {
    await fs.symlink(path.join(repoRoot, "target-does-not-exist"), danglingPath);
    await assert.rejects(() => hashRetainedArtifact({repoRoot, relativePath: "dangling.json"}), /symlink/);
    const danglingConfig = {...fixtureConfig, artifactPaths: [...fixtureConfig.artifactPaths, {stageIds: ["S08"], path: "dangling.json", kind: "stage-evidence"}]};
    await assert.rejects(() => createRetainedEvidenceManifest({repoRoot, config: danglingConfig, engineCommit}), /symlink/);
  } catch (error) {
    if (["EPERM", "EACCES", "ENOSYS"].includes(error?.code)) process.stdout.write("dangling symlink fixture skipped (symlink creation unavailable)\n");
    else throw error;
  }
  process.stdout.write("test_hoover_retained_hashes: PASS (digest-only hashing, availability drift, content drift, report canonicalization, unsafe paths, and episode scope)\n");
} finally {
  removeTempDirSafe(repoRoot);
}
