import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { runChapterStream } from "../stages/S23/composition-generation/chapter_stream.mjs";
import { runSliceAndAudit } from "../stages/S24/slice-and-audit/index.mjs";
import {makeTestTempDir, removeTempDirSafe} from "../../build/tools/lib/test_temp.mjs";

const hash = (value) => crypto.createHash("sha256").update(value).digest("hex");
const chapters = Array.from({ length: 4 }, (_, index) => ({
  chapterId: `EP900:scene-${index + 1}`,
  sceneId: `scene-${index + 1}`,
  startFrame: index * 30,
  endFrame: (index + 1) * 30,
  frameCount: 30,
  allocationIds: [`allocation-${index + 1}`],
  sourceHash: hash(`source-${index + 1}`),
}));

function withTemp(run) {
  const root = makeTestTempDir("s23-s24-stream-");
  try { return run(root); }
  finally { removeTempDirSafe(root); }
}

function stream(root, overrides = {}) {
  const calls = { render: [], audit: [], gpu: 0, gpuPeak: 0 };
  const options = {
    chapters,
    planIdentity: "fixture-render-plan-identity",
    checkpointFile: path.join(root, "stream-checkpoint.json"),
    maxGpuRenders: 1,
    maxConcurrentAudits: 2,
    renderChapter: async (chapter) => {
      calls.gpu += 1;
      calls.gpuPeak = Math.max(calls.gpuPeak, calls.gpu);
      calls.render.push(chapter.chapterId);
      await new Promise((resolve) => setTimeout(resolve, 2));
      calls.gpu -= 1;
      return { sourceHash: chapter.sourceHash, outputHash: hash(`render-${chapter.sourceHash}`) };
    },
    auditChapter: async (chapter, rendered) => {
      calls.audit.push(chapter.chapterId);
      assert.equal(rendered.sourceHash, chapter.sourceHash);
      return { sourceHash: chapter.sourceHash, outputHash: hash(`audit-${chapter.sourceHash}`) };
    },
    validateRenderSeal: async (chapter, receipt) => receipt.outputHash === hash(`render-${chapter.sourceHash}`),
    validateAuditSeal: async (chapter, receipt) => receipt.outputHash === hash(`audit-${chapter.sourceHash}`),
    finalizeAudit: async (receipts) => {
      const composition = {
        stageId: "S23", status: "succeeded", runIdentity: "fixture-run", projectIdentity: "fixture-project",
        episodeIdentity: "EP900", expectedHead: "a".repeat(40), actualHead: "a".repeat(40),
        renderPlanHash: hash("render-plan"), chapterSetHash: hash("chapter-set"), chapters: receipts.map(({chapterId, render}) => ({...chapters.find((row) => row.chapterId === chapterId), renderOutputHash: render.outputHash})),
      };
      return runSliceAndAudit({
        stageId: "S24", runIdentity: "fixture-run", projectIdentity: "fixture-project", episodeIdentity: "EP900",
        expectedHead: "a".repeat(40), actualHead: "a".repeat(40), composition,
      });
    },
    ...overrides,
  };
  return { options, calls };
}

test("starts S24 per sealed chapter before S23 has produced the next chapter; final equals batch audit", async () => withTemp(async (root) => {
  const { options, calls } = stream(root);
  const auditStartedBeforeAllRendered = [];
  const renderChapter = options.renderChapter;
  options.renderChapter = async (chapter) => {
    if (calls.audit.length) auditStartedBeforeAllRendered.push(chapter.chapterId);
    return renderChapter(chapter);
  };
  const result = await runChapterStream(options);
  assert.ok(auditStartedBeforeAllRendered.length > 0, "an audit started before S23 rendered all chapters");
  assert.equal(calls.gpuPeak, 1);
  assert.equal(result.gpuPeak, 1);
  const composition = {
    stageId: "S23", status: "succeeded", runIdentity: "fixture-run", projectIdentity: "fixture-project",
    episodeIdentity: "EP900", expectedHead: "a".repeat(40), actualHead: "a".repeat(40),
    renderPlanHash: hash("render-plan"), chapterSetHash: hash("chapter-set"), chapters,
  };
  const batch = runSliceAndAudit({
    stageId: "S24", runIdentity: "fixture-run", projectIdentity: "fixture-project", episodeIdentity: "EP900",
    expectedHead: "a".repeat(40), actualHead: "a".repeat(40), composition,
  });
  assert.deepEqual(result.final, batch, "stream final audit has the same output as the batch S24 path");
}));

test("resumes after an interrupted audit without rerendering sealed chapters", async () => withTemp(async (root) => {
  const first = stream(root);
  let fail = true;
  const originalAudit = first.options.auditChapter;
  first.options.auditChapter = async (chapter, rendered) => {
    if (fail && chapter.chapterId === chapters[1].chapterId) {
      fail = false;
      throw new Error("fixture interruption");
    }
    return originalAudit(chapter, rendered);
  };
  await assert.rejects(runChapterStream(first.options), /fixture interruption/);
  const checkpoint = JSON.parse(fs.readFileSync(first.options.checkpointFile, "utf8"));
  const sealedRenderIds = new Set(Object.entries(checkpoint.chapters).filter(([, value]) => value.render).map(([id]) => id));
  const sealedAuditIds = new Set(Object.entries(checkpoint.chapters).filter(([, value]) => value.audit).map(([id]) => id));
  const resumed = stream(root);
  const result = await runChapterStream(resumed.options);
  assert.deepEqual(resumed.calls.render, chapters.filter((chapter) => !sealedRenderIds.has(chapter.chapterId)).map((chapter) => chapter.chapterId));
  assert.equal(result.chapters.length, chapters.length);
  assert.deepEqual(resumed.calls.audit, chapters.filter((chapter) => !sealedAuditIds.has(chapter.chapterId)).map((chapter) => chapter.chapterId));
}));
