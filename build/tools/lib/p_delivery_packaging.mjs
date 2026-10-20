import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {buildCaptionPackage, buildYouTubeChapters, buildEndScreenPlan, buildDeliveryRightsPacket, validateDeliveryRightsPacket, formatDeliveryRightsMarkdown} from "./youtube_packaging.mjs";
import {buildSourcesCreditsSection} from "./clip_credits.mjs";
import {atomicJson} from "./delivery_integrity.mjs";

const sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const digestFile = file => sha(fs.readFileSync(file));
const safeFile = (root, relative) => {
  if (typeof relative !== "string" || !relative || path.isAbsolute(relative) || path.win32.isAbsolute(relative) || relative.replaceAll("\\", "/").split("/").some(part => !part || part === "." || part === "..")) throw new Error("unsafe P12 package path");
  const base = path.resolve(root), file = path.resolve(base, relative);
  if (!file.startsWith(`${base}${path.sep}`)) throw new Error("P12 package path escapes the project root");
  return file;
};

function packageInputs(context, args, services) {
  const collect = services?.collectDeliveryPackageInputs;
  if (typeof collect !== "function") throw Object.assign(new Error("P12 current title, rights, approved thumbnail research, source credits, and channel standards inputs are unavailable"), {code: "MISSING_FIELD"});
  return collect({context, ...args});
}

/** Produce and hash-bind the P12 local delivery package from measured P artifacts. */
export async function producePDeliveryPackage({context, assembly, chapterAudit, chapterReview, independentReview, audioEvidence, services = {}} = {}) {
  if (!context || context.stageId !== "P12" || !assembly || assembly.episodeId !== context.episode || assembly.runId !== context.runId ||
      !chapterAudit || chapterAudit.episodeId !== context.episode || chapterAudit.runId !== context.runId ||
      chapterReview?.verdict !== "PASS" || independentReview?.verdict !== "PASS") throw Object.assign(new Error("P12 package requires current assembly, chapter audit, and independent media reviews"), {code: "QA_BLOCK"});
  if (!audioEvidence || audioEvidence.status !== "PASS" || audioEvidence.measured !== true || audioEvidence.finalSha256 !== assembly.finalHash) throw Object.assign(new Error("P12 package requires measured audio evidence bound to the assembled final"), {code: "MISSING_FIELD"});
  const input = await packageInputs(context, {assembly, chapterAudit, chapterReview, independentReview, audioEvidence}, services);
  if (!input || input.episodeId !== context.episode || input.runId !== context.runId || input.finalSha256 !== assembly.finalHash ||
      !input.alignment || !input.chapterManifest || !input.metadataDraft || !input.thumbnailManifest || !input.patterns || !input.profile ||
      !Array.isArray(input.clipUseRecords) || !input.musicManifest || !input.sfxManifest || !input.mixAttestation || !input.manifestBindings) {
    throw Object.assign(new Error("P12 delivery package inputs are incomplete or stale"), {code: "MISSING_FIELD"});
  }
  const caption = buildCaptionPackage({alignment: input.alignment, scriptText: input.scriptText});
  const manifestRows = input.chapterManifest.chapters;
  if (!Array.isArray(manifestRows) || !manifestRows.length || manifestRows.some(row => typeof row?.id !== "string" || !row.id.trim()) || new Set(manifestRows.map(row => row.id)).size !== manifestRows.length) {
    throw Object.assign(new Error("P12 chapter manifest must contain unique nonempty source chapter ids"), {code: "QA_BLOCK"});
  }
  const manifestIds = manifestRows.map(row => row.id), rendered = input.renderedChapters;
  if (!Array.isArray(rendered) || rendered.length !== manifestIds.length || rendered.some((row, index) => row?.id !== manifestIds[index])) {
    throw Object.assign(new Error("P12 rendered chapter ids must exactly match the ordered chapter manifest"), {code: "QA_BLOCK"});
  }
  const chapters = buildYouTubeChapters({renderedChapters: input.renderedChapters});
  const sourceIds = chapters.chapters.flatMap(row => Array.isArray(row?.sourceChapterIds) ? row.sourceChapterIds : []);
  if (sourceIds.length !== manifestIds.length || sourceIds.some((id, index) => id !== manifestIds[index])) {
    throw Object.assign(new Error("P12 grouped YouTube chapters do not preserve exact ordered source coverage"), {code: "QA_BLOCK"});
  }
  const durationSec = Number(input.finalDurationSec);
  if (!Number.isFinite(durationSec) || durationSec <= 0) throw Object.assign(new Error("P12 measured chapter timing does not cover the current rendered chapter set"), {code: "QA_BLOCK"});
  const endScreen = buildEndScreenPlan({episode: context.episode, finalSha256: assembly.finalHash, durationSec, chapters: chapters.chapters});
  const rightsPacket = buildDeliveryRightsPacket({episode: context.episode, finalSha256: assembly.finalHash, clipRecords: input.clipUseRecords,
    musicManifest: input.musicManifest, sfxManifest: input.sfxManifest, ambienceManifest: input.ambienceManifest || input.audioPlan?.ambience,
    dataItems: Array.isArray(input.dataItems) && input.dataItems.length ? input.dataItems : input.dataCredits || [],
    mixAttestation: input.mixAttestation, manifestBindings: input.manifestBindings});
  validateDeliveryRightsPacket(rightsPacket);
  const sources = buildSourcesCreditsSection(input.clipUseRecords);
  const prepared = services?.writeDeliveryPackageArtifacts;
  if (typeof prepared !== "function") throw Object.assign(new Error("P12 metadata, thumbnail review, standards audit, watchthrough, upload-master, and document producers are unavailable"), {code: "MISSING_FIELD"});
  const generated = await prepared({context, assembly, chapterAudit, chapterReview, independentReview, audioEvidence, input,
    caption, chapters, endScreen, rightsPacket, rightsMarkdown: formatDeliveryRightsMarkdown(rightsPacket), sources});
  if (!generated || !Array.isArray(generated.artifacts) || !generated.metadata || generated.metadata.status !== "PASS" ||
      generated.metadata.episode !== context.episode || generated.metadata.pipelineRunId !== context.runId || generated.metadata.finalSha256 !== assembly.finalHash) {
    throw Object.assign(new Error("P12 packaging producer did not return a current metadata package and artifact manifest"), {code: "QA_BLOCK"});
  }
  const artifacts = {};
  for (const row of generated.artifacts) {
    if (!row || typeof row.role !== "string" || typeof row.path !== "string" || typeof row.sha256 !== "string") throw Object.assign(new Error("P12 package artifact binding is malformed"), {code: "SCHEMA_MISMATCH"});
    const file = safeFile(context.root, row.path);
    if (!fs.existsSync(file) || !fs.lstatSync(file).isFile() || fs.lstatSync(file).isSymbolicLink() || digestFile(file) !== row.sha256) throw Object.assign(new Error(`P12 package artifact is missing, unsafe, or stale: ${row.role}`), {code: "STALE_CHECKPOINT"});
    if (artifacts[row.role]) throw Object.assign(new Error(`P12 package repeats artifact role ${row.role}`), {code: "SCHEMA_MISMATCH"});
    artifacts[row.role] = {path: row.path, sha256: row.sha256};
  }
  const required = ["metadata", "chapters", "thumbnails", "standards", "captionsSrt", "captionsVtt", "endScreen", "cards", "youtubeMetadata", "platformComplianceReceipt", "rightsJson", "rightsMarkdown", "creditsMarkdown", "creditsDocx", "pinnedCommentDraft", "finalWatchthrough", "finalWatchthroughReview", "uploadMaster"];
  const missing = required.filter(role => !artifacts[role]);
  if (missing.length) throw Object.assign(new Error(`P12 delivery package lacks required artifacts: ${missing.join(", ")}`), {code: "MISSING_FIELD"});
  const packageDoc = {schemaVersion: "P12DeliveryPackageV1", episodeId: context.episode, runId: context.runId, stageRunId: context.stageRunId,
    finalSha256: assembly.finalHash, assemblyRunId: assembly.assemblyRunId, chapterAuditHash: `sha256:${sha(JSON.stringify(chapterAudit))}`,
    reviewIds: [chapterReview.reviewId, independentReview.reviewId], audioEvidenceHash: `sha256:${sha(JSON.stringify(audioEvidence))}`,
    artifacts, createdAt: new Date().toISOString()};
  const relative = `build/runtime/pipeline/${context.episode}/runs/${context.runId}/delivery/package.json`;
  atomicJson(context.root, relative, packageDoc);
  return packageDoc;
}
