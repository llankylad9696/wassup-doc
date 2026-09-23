import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

// BOUNDED_REPAIR_ONLY w06-evidence-repair-01. Do not import, reuse, or generalize.
const root = "C:/Users/munya/Desktop/TQP hyper/Wassup Doc";
const reportRel = ".codex/overhaul-prep/w06-canonical/W06_CANONICAL_INTEGRATION_REPORT_w06-canonical-integration-01r1.json";
const checkpointRel = ".codex/overhaul-prep/w06-canonical/W06_CANONICAL_CHECKPOINT_w06-canonical-integration-01r1.json";
const exactHead = "e895fd5f551b0e07cc92b6d7897843780f8dd8bc";
const expectedReportSha = "06b9ea4c18bdd42bc085166019bba7d40feb8d1ad2aeaa556f4e4f45bd35a354";
const expectedCheckpointSha = "4880fb9aedb364df812cce09daa97f4084f0c1b579d4fd6fa7193f744e90db1e";
const expectedReportBytes = 10675;
const expectedCheckpointBytes = 7315;
const emptySha = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const malformedSha = "e3b0c44298fc1c149afbf4c8996fb92427e41e4649b934ca495991b7852b855";
const offsets = [8564, 8751, 8939];
const pointerIndexes = [5, 6, 7];
const candidateExpected = [
  ["engine/contracts/stage_contract.mjs", "c822db2b00a111f4e8f3c3afdc556d989991f7afe984fd3b9d0753bb1cfcbbad", 5671],
  ["engine/contracts/index.mjs", "70987eb420a9a9decbf0f7fcd2b9e28a7022059bb6a88ef782ef2efd5c35bc73", 191],
  ["engine/registry/stage_registry.mjs", "e74286771566d74f4e77f463c35249ab12770de0b5960cf1297b8dfe02c29cfe", 3440],
  ["engine/registry/stage_registry.json", "5929edd12e9db1c6e1784e16f3a7041ba0bfcb8155a966a984553ad55692bf1a", 37458],
  ["engine/runtime/dag_runner.mjs", "3fcdf8f06507eae0ea54e6d37164dff9e0acfd4e4229515ab04124969e96b343", 14543],
  ["engine/runtime/noop_adapters.mjs", "662cb3b02d0b0dad9fb8cadc03444766d350fc232de9bf55dd5749263ad91188", 1898],
  ["engine/runtime/index.mjs", "59472756af211ff74d1ebc366434ad3fa539ebb71f838738adeaceb632c86583", 321],
  ["engine/guards/ownership_guard.mjs", "09d1b90e1995b014276c91cc5773ab77726ae94a66fa40ca423856f7943565a6", 7516],
  ["engine/guards/artifact_binding.mjs", "76916ea868adb8aca425ad31e8680785cea071562e9ff652f65fdef69a91f510", 6021],
  ["engine/guards/index.mjs", "d04e6d3d269a245510c507c6d41891d7bc8910e9bb15ec30c0d7974e38c54c0f", 406],
  ["engine-tests/test_engine_foundation.mjs", "ef1e9860d93d35864c9a64d35938dfd7f2e6c8c724f39f363d7d1e26ab444251", 1125],
  [".codex/overhaul-prep/w06-functional/test_w06_current_head_functional.mjs", "99c1d257adf3e8d6677cb7f757ee5e6c8a4c44a1045fe11f98591144052df607", 13239],
];

const sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const absolute = rel => path.join(root, rel);
const fail = message => { throw new Error(message); };
const modeArg = process.argv.find(arg => arg.startsWith("--mode="));
const mode = modeArg?.slice("--mode=".length);
if (!new Set(["dry-run", "apply"]).has(mode)) fail("mode must be dry-run or apply");
const expectedReportArg = process.argv.find(arg => arg.startsWith("--expect-report-sha="))?.slice("--expect-report-sha=".length);
const expectedCheckpointArg = process.argv.find(arg => arg.startsWith("--expect-checkpoint-sha="))?.slice("--expect-checkpoint-sha=".length);
if (expectedReportArg !== expectedReportSha || expectedCheckpointArg !== expectedCheckpointSha) fail("expected hash arguments do not match the bounded order");
if (execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim() !== exactHead) fail("HEAD mismatch before repair");

const reportPath = absolute(reportRel);
const checkpointPath = absolute(checkpointRel);
const reportBefore = fs.readFileSync(reportPath);
const checkpointBefore = fs.readFileSync(checkpointPath);
if (reportBefore.length !== expectedReportBytes || sha(reportBefore) !== expectedReportSha) fail("report preimage mismatch");
if (checkpointBefore.length !== expectedCheckpointBytes || sha(checkpointBefore) !== expectedCheckpointSha) fail("checkpoint preimage mismatch");
const reportJson = JSON.parse(reportBefore.toString("utf8"));
const checkpointJson = JSON.parse(checkpointBefore.toString("utf8"));
if (reportJson.commandResults.length !== 11 || checkpointJson.commandResults.length !== 11) fail("unexpected command result count");
for (const index of pointerIndexes) {
  const reportEntry = reportJson.commandResults[index];
  const checkpointEntry = checkpointJson.commandResults[index];
  if (reportEntry.command !== checkpointEntry.command) fail(`command mismatch at index ${index}`);
  if (checkpointEntry.outputSha256 !== emptySha || !/^[0-9a-f]{64}$/.test(checkpointEntry.outputSha256)) fail(`checkpoint digest invalid at index ${index}`);
}
for (const offset of offsets) {
  if (reportBefore.subarray(offset, offset + malformedSha.length).toString("utf8") !== malformedSha) fail(`malformed report preimage mismatch at byte ${offset}`);
}
for (const [rel, expected, bytes] of candidateExpected) {
  const actualBytes = fs.readFileSync(absolute(rel));
  if (actualBytes.length !== bytes || sha(actualBytes) !== expected) fail(`candidate hash/bytes mismatch: ${rel}`);
}

const changedPointers = pointerIndexes.map(index => `/commandResults/${index}/outputSha256`);
const reportSegments = [];
let reportCursor = 0;
for (const offset of offsets) {
  reportSegments.push(reportBefore.subarray(reportCursor, offset));
  reportSegments.push(Buffer.from(emptySha, "utf8"));
  reportCursor = offset + malformedSha.length;
}
reportSegments.push(reportBefore.subarray(reportCursor));
const reportAfter = Buffer.concat(reportSegments);
if (reportAfter.length !== 10678) fail("unexpected repaired report byte length");

const checkpointTextBefore = checkpointBefore.toString("utf8");
const oldReportShaToken = `"sha256": "${expectedReportSha}"`;
const oldReportBytesToken = `"bytes": ${expectedReportBytes}`;
if ((checkpointTextBefore.match(new RegExp(oldReportShaToken.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) || []).length !== 1) fail("report binding sha token count mismatch");
if ((checkpointTextBefore.match(new RegExp(oldReportBytesToken.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) || []).length !== 1) fail("report binding byte token count mismatch");
const newReportSha = sha(reportAfter);
const checkpointTextAfter = checkpointTextBefore.replace(oldReportShaToken, `"sha256": "${newReportSha}"`).replace(oldReportBytesToken, `"bytes": ${reportAfter.length}`);
const checkpointAfter = Buffer.from(checkpointTextAfter, "utf8");
JSON.parse(reportAfter.toString("utf8"));
JSON.parse(checkpointAfter.toString("utf8"));
for (const index of pointerIndexes) {
  if (!/^[0-9a-f]{64}$/.test(JSON.parse(reportAfter.toString("utf8")).commandResults[index].outputSha256)) fail(`repaired report digest invalid at index ${index}`);
}
const postCheckpointJson = JSON.parse(checkpointAfter.toString("utf8"));
for (const index of pointerIndexes) if (!/^[0-9a-f]{64}$/.test(postCheckpointJson.commandResults[index].outputSha256)) fail(`post checkpoint digest invalid at index ${index}`);

const pre = { report: { path: reportRel, sha256: expectedReportSha, bytes: reportBefore.length }, checkpoint: { path: checkpointRel, sha256: expectedCheckpointSha, bytes: checkpointBefore.length }, head: exactHead };
if (mode === "apply") {
  const reportTmp = `${reportPath}.${process.pid}.tmp`;
  const checkpointTmp = `${checkpointPath}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(reportTmp, reportAfter, { flag: "wx" });
    fs.writeFileSync(checkpointTmp, checkpointAfter, { flag: "wx" });
    fs.renameSync(reportTmp, reportPath);
    fs.renameSync(checkpointTmp, checkpointPath);
  } catch (error) {
    for (const tmp of [reportTmp, checkpointTmp]) if (fs.existsSync(tmp)) fs.rmSync(tmp, { force: true });
    throw error;
  }
}
const reportPostBytes = fs.readFileSync(reportPath);
const checkpointPostBytes = fs.readFileSync(checkpointPath);
const reportPost = { path: reportRel, sha256: sha(reportPostBytes), bytes: reportPostBytes.length };
const checkpointPost = { path: checkpointRel, sha256: sha(checkpointPostBytes), bytes: checkpointPostBytes.length };
if (mode === "apply") {
  if (reportPost.bytes !== 10678) fail("post report bytes mismatch");
  if (JSON.parse(reportPostBytes.toString("utf8")).commandResults.some(entry => !/^[0-9a-f]{64}$/.test(entry.outputSha256))) fail("post report output hash assertion failed");
  if (JSON.parse(checkpointPostBytes.toString("utf8")).commandResults.some(entry => !/^[0-9a-f]{64}$/.test(entry.outputSha256))) fail("post checkpoint output hash assertion failed");
  if (execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim() !== exactHead) fail("HEAD changed during repair");
}
const result = { preReport: pre.report, preCheckpoint: pre.checkpoint, postReport: reportPost, postCheckpoint: checkpointPost, changedPointers, candidateHashes: candidateExpected.map(([path, sha256, bytes]) => ({ path, sha256, bytes })), verdict: mode === "apply" ? "applied" : "dry-run-ready" };
process.stdout.write(JSON.stringify(result));
