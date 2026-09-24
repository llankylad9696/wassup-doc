#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fetchVideoCommentPayloadYtDlp } from "../../../../build/tools/lib/comments_learn.mjs";

const root = process.cwd();
const dir = path.resolve(root, "research/channels/engineering-megaprojects/comments");
const rawPath = path.join(dir, "comments_raw.jsonl");
const partialPath = path.join(dir, "comments_raw.partial.jsonl");
const checkpointPath = path.join(dir, "fetch_checkpoint.json");
const maxComments = 100;
const maxBytes = 5 * 1024 * 1024;
const samples = [
  ["UtGDFEXoyUM", "CONSTRUCT X", "best-outlier"],
  ["gMpJRr5vaSk", "CONSTRUCT X", "best-outlier"],
  ["h3OG5VgcxY0", "Make Tech Future", "best-outlier"],
  ["hAWq04YmHiQ", "Make Tech Future", "best-outlier"],
  ["5jDETzXYhpk", "City Files", "best-outlier"],
  ["pzV1PyMKObA", "Dubai Unfiltered", "best-outlier"],
  ["ZgLG6Sx8-kw", "Mega Engineering", "best-outlier"],
  ["GcSVAyAbjPA", "Kiln Studio", "best-outlier"],
  ["PU4z-1l_Bu0", "Dennis Farley", "best-outlier"],
  ["hfRtmYqdLjM", "Dennis Farley", "best-outlier"],
  ["7bU_16DuBq8", "CONSTRUCT X", "recent-representative"],
  ["QJsJimePKuQ", "Make Tech Future", "recent-representative"],
  ["X_KV1j2eUU8", "City Files", "recent-representative"],
  ["4a0FpuTrj-g", "Mega Engineering", "recent-representative"],
  ["axlroFt8ISw", "Streets & Scars", "recent-representative"],
  ["Zbf-fP6C0BE", "Kiln Studio", "recent-representative"],
  ["HvldzRxnp_o", "Dennis Farley", "recent-representative"],
  ["589lD8a6L9M", "Dubai Unfiltered", "recent-representative"],
  ["KzWSGCNragY", "Fault Line", "recent-representative"],
  ["usDzjpE99yE", "OverBuilt", "recent-representative"],
  ["GcmsAIxLFxA", "Simon Uncovered", "recent-representative"],
  ["GgaGhqsBNPk", "Military Factory", "recent-representative"],
  ["9Plk1J5ROek", "NextGen 2050", "recent-representative"],
  ["7-NfYVeiTuE", "NextGen Manufacturing", "recent-representative"],
  ["NCGID5k1h2A", "Bilal Speaks", "recent-representative"],
].map(([videoId, competitor, sampleType]) => ({ videoId, competitor, sampleType }));

if (new Set(samples.map(row => row.videoId)).size !== samples.length) throw new Error("sample manifest contains duplicate video IDs");
const sourceHead = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
const fetched = [];
const unavailable = [];
let rawBytes = 0;
fs.writeFileSync(partialPath, "", { flag: "w" });

function atomicJson(file, value) {
  const temp = `${file}.${process.pid}.${crypto.randomBytes(5).toString("hex")}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { flag: "wx" });
  fs.renameSync(temp, file);
}
function checkpoint(status, errorClass = null) {
  atomicJson(checkpointPath, {
    schemaVersion: 1,
    workOrderId: "W50-COMMENTS",
    observedAt: new Date().toISOString(),
    sourceHead,
    branch: "codex/astra",
    provider: "repository-pinned yt-dlp 2026.06.09",
    status,
    commentSort: "top",
    maxCommentsPerVideo: maxComments,
    sampleCount: samples.length,
    fetched,
    unavailable,
    pendingVideoIds: samples.slice(fetched.length + unavailable.length).map(row => row.videoId),
    rawPartialPath: path.relative(root, partialPath).replaceAll("\\", "/"),
    rawBytes,
    maxBytes,
    authorFieldsStored: false,
    errorClass,
  });
}

checkpoint("in_progress");
try {
  for (const [index, sample] of samples.entries()) {
    try {
      const payload = fetchVideoCommentPayloadYtDlp(sample.videoId, { root, maxComments });
      const lines = payload.comments.map(row => JSON.stringify({ text: row.text, likes: row.likes, video_id: row.video_id }));
      const bytes = lines.reduce((sum, line) => sum + Buffer.byteLength(`${line}\n`, "utf8"), 0);
      if (rawBytes + bytes > maxBytes) throw new Error("sanitized raw corpus would exceed 5 MB; stop before append");
      if (lines.length) fs.appendFileSync(partialPath, `${lines.join("\n")}\n`, { encoding: "utf8" });
      rawBytes += bytes;
      fetched.push({ ...sample, title: payload.title, channel: payload.channel, commentCount: payload.comments.length });
      checkpoint("in_progress");
      process.stdout.write(`${index + 1}/${samples.length} ${sample.competitor}: ${payload.comments.length} comments\n`);
    } catch (error) {
      if (/comments (?:are )?disabled|commenting is turned off|no comments are available/i.test(String(error?.message || error))) {
        unavailable.push({ ...sample, reason: "comments-disabled" });
        checkpoint("in_progress");
        continue;
      }
      checkpoint(error?.name === "ProviderDeferError" ? "deferred" : "failed", error?.name || "Error");
      throw error;
    }
    if (index + 1 < samples.length) await new Promise(resolve => setTimeout(resolve, 1000));
  }

  const content = fs.readFileSync(partialPath);
  if (content.length > maxBytes) throw new Error("raw corpus exceeded the 5 MB post-write verification");
  const digest = crypto.createHash("sha256").update(content).digest("hex");
  if (fs.existsSync(rawPath)) fs.unlinkSync(rawPath); // replace the earlier encoding-invalid partial only after a full successful fetch
  fs.renameSync(partialPath, rawPath);
  atomicJson(checkpointPath, {
    schemaVersion: 1,
    workOrderId: "W50-COMMENTS",
    observedAt: new Date().toISOString(),
    sourceHead,
    branch: "codex/astra",
    provider: "repository-pinned yt-dlp 2026.06.09",
    status: "complete",
    commentSort: "top",
    maxCommentsPerVideo: maxComments,
    sampleCount: samples.length,
    fetched,
    unavailable,
    rawPath: path.relative(root, rawPath).replaceAll("\\", "/"),
    rawRows: content.toString("utf8").split("\n").filter(Boolean).length,
    rawBytes: content.length,
    rawSha256: digest,
    maxBytes,
    storedKeys: ["text", "likes", "video_id"],
    authorFieldsStored: false,
  });
  process.stdout.write(`complete videos=${fetched.length} unavailable=${unavailable.length} bytes=${content.length} sha256=${digest}\n`);
} catch (error) {
  process.stderr.write(`${error?.name || "Error"}: ${String(error?.message || error).slice(0, 600)}\n`);
  process.exitCode = 1;
}
