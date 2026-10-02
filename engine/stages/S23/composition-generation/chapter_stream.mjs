import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");

function writeCheckpoint(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { flag: "wx" });
  try { fs.renameSync(temporary, file); }
  catch (error) { fs.rmSync(temporary, { force: true }); throw error; }
}

function readCheckpoint(file, identity) {
  if (!fs.existsSync(file)) return { schemaVersion: 1, identityHash: identity, chapters: {} };
  const value = JSON.parse(fs.readFileSync(file, "utf8"));
  if (value.schemaVersion !== 1 || value.identityHash !== identity || !value.chapters || Array.isArray(value.chapters)) {
    return { schemaVersion: 1, identityHash: identity, chapters: {} };
  }
  return value;
}

/**
 * Produce each S23 chapter under the GPU limit, then start its CPU S24 audit
 * immediately. Durable receipts let a later call reuse only current sealed work.
 */
export async function runChapterStream({
  chapters,
  planIdentity,
  checkpointFile,
  renderChapter,
  auditChapter,
  validateRenderSeal,
  validateAuditSeal,
  finalizeAudit,
  maxGpuRenders = 1,
  maxConcurrentAudits = 2,
} = {}) {
  if (!Array.isArray(chapters) || !chapters.length) throw new Error("chapter stream requires chapters");
  if (!planIdentity || !checkpointFile || typeof renderChapter !== "function" || typeof auditChapter !== "function" ||
      typeof validateRenderSeal !== "function" || typeof validateAuditSeal !== "function" || typeof finalizeAudit !== "function") {
    throw new Error("chapter stream configuration is incomplete");
  }
  if (!Number.isSafeInteger(maxGpuRenders) || maxGpuRenders < 1 || !Number.isSafeInteger(maxConcurrentAudits) || maxConcurrentAudits < 1) {
    throw new Error("chapter stream resource limits must be positive integers");
  }
  const identityHash = sha256(`${planIdentity}\n${chapters.map((row) => `${row.chapterId}:${row.sourceHash}`).join("\n")}`);
  const checkpoint = readCheckpoint(checkpointFile, identityHash);
  const pendingAudits = new Set();
  const auditErrors = [];
  let gpuActive = 0;
  let gpuPeak = 0;

  async function startAudit(chapter, rendered) {
    const prior = checkpoint.chapters[chapter.chapterId];
    if (prior?.render?.sourceHash === chapter.sourceHash && await validateRenderSeal(chapter, prior.render) &&
        prior.audit?.sourceHash === chapter.sourceHash && await validateAuditSeal(chapter, prior.audit)) return;
    const audit = Promise.resolve().then(async () => {
      const receipt = await auditChapter(chapter, rendered);
      if (!receipt || receipt.sourceHash !== chapter.sourceHash) throw new Error(`${chapter.chapterId}: S24 audit receipt does not match its S23 source`);
      checkpoint.chapters[chapter.chapterId] = { render: prior?.render, audit: receipt };
      writeCheckpoint(checkpointFile, checkpoint);
    }).catch((error) => { auditErrors.push(error); }).finally(() => pendingAudits.delete(audit));
    pendingAudits.add(audit);
    if (pendingAudits.size >= maxConcurrentAudits) await Promise.race(pendingAudits);
  }

  for (const chapter of chapters) {
    const prior = checkpoint.chapters[chapter.chapterId];
    let rendered;
    if (prior?.render?.sourceHash === chapter.sourceHash && await validateRenderSeal(chapter, prior.render)) {
      rendered = prior.render;
    } else {
      gpuActive += 1;
      gpuPeak = Math.max(gpuPeak, gpuActive);
      try { rendered = await renderChapter(chapter); }
      finally { gpuActive -= 1; }
      if (!rendered || rendered.sourceHash !== chapter.sourceHash) throw new Error(`${chapter.chapterId}: S23 render seal does not match its chapter source`);
      checkpoint.chapters[chapter.chapterId] = { render: rendered, audit: null };
      writeCheckpoint(checkpointFile, checkpoint);
    }
    await startAudit(chapter, rendered);
    if (auditErrors.length) throw auditErrors[0];
  }
  await Promise.all(pendingAudits);
  if (auditErrors.length) throw auditErrors[0];
  const ordered = chapters.map((chapter) => {
    const sealed = checkpoint.chapters[chapter.chapterId];
    if (!sealed?.render || !sealed?.audit || sealed.render.sourceHash !== chapter.sourceHash || sealed.audit.sourceHash !== chapter.sourceHash) {
      throw new Error(`${chapter.chapterId}: chapter stream is missing current sealed S23/S24 evidence`);
    }
    return { chapterId: chapter.chapterId, render: sealed.render, audit: sealed.audit };
  });
  const final = await finalizeAudit(ordered);
  return { chapters: ordered, final, gpuPeak };
}
