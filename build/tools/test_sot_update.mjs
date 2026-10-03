import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseYtDlpSha256Sums, resolveLatestYtDlpRelease, updateYtDlp } from "./lib/media_toolchain.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const binary = Buffer.from("synthetic verified yt-dlp executable");
const hash = crypto.createHash("sha256").update(binary).digest("hex");
const tag = "2026.08.19";
const releaseUrl = "https://github.com/yt-dlp/yt-dlp/releases/download/" + tag + "/";
const release = {
  tag_name: tag, draft: false, prerelease: false, html_url: "https://github.com/yt-dlp/yt-dlp/releases/tag/" + tag,
  assets: [
    { name: "yt-dlp.exe", size: binary.length, browser_download_url: releaseUrl + "yt-dlp.exe" },
    { name: "SHA2-256SUMS", size: 90, browser_download_url: releaseUrl + "SHA2-256SUMS" },
  ],
};
function fetchMock({ badSums = false } = {}) {
  return async url => {
    if (String(url).includes("/releases/latest") || String(url).includes("/releases/tags/")) return new Response(JSON.stringify(release), { status: 200, headers: { "content-type": "application/json" } });
    if (String(url).endsWith("/SHA2-256SUMS")) return new Response((badSums ? "0".repeat(64) : hash) + "  yt-dlp.exe\n", { status: 200 });
    if (String(url).endsWith("/yt-dlp.exe")) return new Response(binary, { status: 200, headers: { "content-length": String(binary.length) } });
    throw new Error("unexpected mocked URL " + url);
  };
}

assert.equal(parseYtDlpSha256Sums(hash + " *yt-dlp.exe\n").get("yt-dlp.exe"), hash);
const resolved = await resolveLatestYtDlpRelease({ fetchImpl: fetchMock(), version: tag });
assert.equal(resolved.version, tag);
assert.equal(resolved.executable.sha256, hash);

const tempRoot = makeTestTempDir("sot-yt-dlp-update-");
try {
  const dry = await updateYtDlp(tempRoot, {
    fetchImpl: fetchMock(), version: tag, dryRun: true, platform: "win32", arch: "x64",
    smokeImpl: binaryPath => ({ ok: true, stage: "complete", version: tag, metadata: { id: "demo" } }),
  });
  assert.equal(dry.ok, true);
  assert.equal(dry.dryRun, true);
  assert.equal(dry.installed, false);
  assert.equal(dry.sha256, hash);
  assert.equal(fs.existsSync(path.join(tempRoot, "build", "runtime", "bin", "yt-dlp.exe")), false);

  await assert.rejects(updateYtDlp(tempRoot, {
    fetchImpl: fetchMock({ badSums: true }), version: tag, dryRun: true, platform: "win32", arch: "x64",
    smokeImpl: () => ({ ok: true }),
  }), /checksum mismatch/);

  const executable = path.join(tempRoot, "build", "runtime", "bin", "yt-dlp.exe");
  fs.mkdirSync(path.dirname(executable), { recursive: true });
  fs.writeFileSync(executable, "old pinned executable");
  let smokeCalls = 0;
  await assert.rejects(updateYtDlp(tempRoot, {
    fetchImpl: fetchMock(), version: tag, dryRun: false, platform: "win32", arch: "x64",
    smokeImpl: () => {
      smokeCalls++;
      return smokeCalls === 1 ? { ok: true, stage: "complete" } : { ok: false, stage: "metadata", error: "simulated metadata failure" };
    },
  }), /installed yt-dlp failed smoke/);
  assert.equal(fs.readFileSync(executable, "utf8"), "old pinned executable");
  assert.equal(fs.readFileSync(executable + ".previous", "utf8"), "old pinned executable");
  assert.equal(fs.existsSync(path.join(tempRoot, "build", "runtime", "yt-dlp-active.json")), false);
} finally { removeTempDirSafe(tempRoot); }

console.log("test_sot_update: checksum pass/fail and rollback assertions passed");
