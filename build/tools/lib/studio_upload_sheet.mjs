import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const sha256 = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const text = value => typeof value === "string" && value.trim() ? value : null;
const has = (value, key) => Object.prototype.hasOwnProperty.call(value || {}, key);

function fail(field, detail = "is missing or invalid") {
  throw new Error(`${field} ${detail}`);
}

function packageFile(root, relative, field) {
  if (typeof relative !== "string" || !relative.trim() || path.isAbsolute(relative) || path.win32.isAbsolute(relative) ||
      relative.replaceAll("\\", "/").split("/").some(part => !part || part === "." || part === "..")) {
    fail(`${field}.path`, "is unsafe");
  }
  const base = path.resolve(root), file = path.resolve(base, relative);
  if (!file.startsWith(`${base}${path.sep}`)) fail(`${field}.path`, "escapes the project root");
  let current = base;
  for (const part of path.relative(base, file).split(path.sep)) {
    current = path.join(current, part);
    let stat;
    try { stat = fs.lstatSync(current); } catch (error) { if (error?.code === "ENOENT") fail(`${field}.path`); throw error; }
    if (stat.isSymbolicLink() || (current === file ? !stat.isFile() : !stat.isDirectory())) fail(`${field}.path`, "is not a contained regular file");
  }
  return file;
}

function readBoundArtifact({root, packageDoc, role, format = "json"}) {
  const field = `artifacts.${role}`;
  const binding = packageDoc?.artifacts?.[role];
  if (!binding || typeof binding !== "object") fail(field);
  const file = packageFile(root, binding.path, field);
  const bytes = fs.readFileSync(file);
  const actual = sha256(bytes), expected = String(binding.sha256 || "").replace(/^sha256:/u, "");
  if (!/^[a-f0-9]{64}$/u.test(expected) || actual !== expected) fail(`${field}.sha256`, "does not match the verified package binding");
  if (format === "text") return {value: bytes.toString("utf8"), path: binding.path, sha256: actual};
  let value;
  try { value = JSON.parse(bytes.toString("utf8")); } catch { fail(field, "is not valid JSON"); }
  return {value, path: binding.path, sha256: actual};
}

/** Read only hash-bound values from the immutable P12 package. */
export function resolvePackageArtifacts({root, episode, packageDoc} = {}) {
  if (typeof root !== "string" || !root.trim()) fail("root");
  if (typeof episode !== "string" || !episode.trim()) fail("episode");
  if (packageDoc?.schemaVersion !== "P12DeliveryPackageV1" || packageDoc.episodeId !== episode ||
      typeof packageDoc.runId !== "string" || !packageDoc.runId || !/^[a-f0-9]{64}$/u.test(String(packageDoc.finalSha256 || "").replace(/^sha256:/u, ""))) {
    fail("packageDoc identity");
  }
  const jsonRoles = ["chapters", "thumbnails", "endScreen", "cards", "youtubeMetadata", "platformComplianceReceipt", "rightsJson"];
  const textRoles = ["captionsSrt", "captionsVtt", "pinnedCommentDraft", "creditsMarkdown"];
  const verifiedArtifacts = {};
  for (const role of jsonRoles) verifiedArtifacts[role] = readBoundArtifact({root, packageDoc, role});
  for (const role of textRoles) verifiedArtifacts[role] = readBoundArtifact({root, packageDoc, role, format: "text"});
  const final = packageDoc.verifiedFinal;
  if (!final || typeof final.path !== "string" || typeof final.sha256 !== "string" ||
      final.sha256.replace(/^sha256:/u, "") !== packageDoc.finalSha256.replace(/^sha256:/u, "")) fail("verifiedFinal");
  const finalFile = packageFile(root, final.path, "verifiedFinal");
  if (sha256(fs.readFileSync(finalFile)) !== final.sha256.replace(/^sha256:/u, "")) fail("verifiedFinal.sha256", "does not match the P12 delivery verification");
  verifiedArtifacts.final = {path: final.path, sha256: final.sha256.replace(/^sha256:/u, "")};

  const thumbnailPackage = verifiedArtifacts.thumbnails.value;
  const thumbnails = thumbnailPackage.thumbnails || thumbnailPackage.variants;
  if (!Array.isArray(thumbnails) || thumbnails.length !== 3) fail("thumbnails.thumbnails", "must contain exactly three Test & Compare variants");
  verifiedArtifacts.thumbnailsList = thumbnails.map((row, index) => {
    const field = `thumbnails.thumbnails[${index}]`;
    const file = packageFile(root, row?.path, field);
    const actual = sha256(fs.readFileSync(file));
    if (!/^[a-f0-9]{64}$/u.test(String(row?.sha256 || "")) || actual !== row.sha256) fail(`${field}.sha256`, "does not match the thumbnail bytes");
    return {variantId: text(row.variantId) || text(row.concept) || `Variant ${index + 1}`, path: row.path, sha256: actual};
  });
  return {...packageDoc, verifiedArtifacts};
}

function requireText(value, field) {
  const result = text(value);
  if (result === null) fail(field);
  return result;
}

function fenced(value) {
  const longest = Math.max(0, ...[...value.matchAll(/`+/gu)].map(match => match[0].length));
  const marker = "`".repeat(Math.max(3, longest + 1));
  return `${marker}\n${value}\n${marker}`;
}

function chapterTimestamp(chapter, field) {
  const start = Number(chapter?.startSec);
  const source = text(chapter?.timestamp);
  if (start === 0 && (source === "0:00" || source === "00:00")) return "00:00";
  if (source && /^(?:0|00):00$/u.test(source)) return "00:00";
  fail(field, "must identify the first chapter at 00:00");
}

function firstSentence(value, field) {
  const match = String(value).match(/^[\s\S]*?[.!?](?=\s|$)/u);
  if (!match || !match[0].trim()) fail(field, "must contain a complete first sentence");
  return match[0].trim();
}

function artifactsFor(packageDoc) {
  if (!packageDoc?.verifiedArtifacts || typeof packageDoc.verifiedArtifacts !== "object") fail("verifiedArtifacts");
  return packageDoc.verifiedArtifacts;
}

export function buildStudioSheet({root, episode, packageDoc} = {}) {
  const resolved = packageDoc?.verifiedArtifacts ? packageDoc : resolvePackageArtifacts({root, episode, packageDoc});
  if (resolved.episodeId !== episode) fail("packageDoc.episodeId", "does not match episode");
  const artifacts = artifactsFor(resolved);
  const youtube = artifacts.youtubeMetadata.value;
  const compliance = artifacts.platformComplianceReceipt.value;
  const rightsAssets = artifacts.rightsJson.value?.assets;
  if (!Array.isArray(rightsAssets)) fail("rightsJson.assets");
  const validRightsStatuses = new Set(["recorded", "review-required", "human-review-required"]);
  for (const [index, row] of rightsAssets.entries()) {
    const field = `rightsJson.assets[${index}]`;
    if (!validRightsStatuses.has(row?.status)) fail(`${field}.status`, "is missing or unknown");
    if (!text(row?.rightsBasis) || ["unknown", "unresolved", "none", "review-required", "human-review-required"].includes(String(row.rightsBasis).trim().toLowerCase())) fail(`${field}.rightsBasis`, "is missing or unknown");
    if (["review-required", "human-review-required"].includes(row.status) && (!text(row.reason) || !/^https?:\/\/\S+$/iu.test(String(row.sourceUrl || "").trim()))) fail(field, "needs a review reason and source URL");
  }
  const rightsToConfirm = rightsAssets.filter(row => ["review-required", "human-review-required"].includes(row?.status));
  const rightsConfirmLines = rightsToConfirm.length ? rightsToConfirm.map((row, index) => {
    const asset = requireText(row?.title || row?.id, `rightsJson.assets[${index}].title`);
    const source = requireText(row?.creator || row?.provider || row?.source || row?.sourceUrl, `rightsJson.assets[${index}].source`);
    const basis = requireText(row?.rightsBasis, `rightsJson.assets[${index}].rightsBasis`);
    const reason = requireText(row?.reason, `rightsJson.assets[${index}].reason`);
    const url = requireText(row?.sourceUrl, `rightsJson.assets[${index}].sourceUrl`);
    return `- ${asset} — Source: ${source} — Licence basis: ${basis} — Reason: ${reason} — URL: ${url}`;
  }) : ["None"];
  const chapters = artifacts.chapters.value?.chapters;
  if (!Array.isArray(chapters) || !chapters.length) fail("chapters.chapters");
  const firstTimestamp = chapterTimestamp(chapters[0], "chapters.chapters[0].timestamp");
  const titles = youtube?.titleVariants;
  if (!Array.isArray(titles) || !titles.length) fail("youtubeMetadata.titleVariants");
  const primaryTitle = requireText(typeof titles[0] === "string" ? titles[0] : titles[0]?.text, "youtubeMetadata.titleVariants[0].text");
  const description = requireText(youtube?.description, "youtubeMetadata.description");
  for (const [index, row] of chapters.entries()) {
    const timestamp = requireText(row?.timestamp, `chapters.chapters[${index}].timestamp`);
    const title = requireText(row?.title, `chapters.chapters[${index}].title`);
    if (!description.includes(`${timestamp} ${title}`)) fail("youtubeMetadata.description", "does not include the verified chapter list verbatim");
  }
  if (!Array.isArray(youtube.tags) || !youtube.tags.length || youtube.tags.some(tag => !text(tag))) fail("youtubeMetadata.tags");
  const category = text(youtube.category) || text(youtube.categoryName) || text(youtube.categoryId);
  if (!category) fail("youtubeMetadata.category");
  const language = text(youtube.language) || text(youtube.locale);
  if (!language) fail("youtubeMetadata.language");
  if (!has(compliance, "madeForKids") || typeof compliance.madeForKids !== "boolean") fail("platformComplianceReceipt.madeForKids");
  if (!has(compliance, "containsSyntheticMedia") || typeof compliance.containsSyntheticMedia !== "boolean") fail("platformComplianceReceipt.containsSyntheticMedia");
  const reasons = compliance.syntheticReasons;
  if (compliance.containsSyntheticMedia && (!Array.isArray(reasons) || !reasons.length || reasons.some(row => typeof row !== "string" || !row.trim()))) {
    fail("platformComplianceReceipt.syntheticReasons", "is required when containsSyntheticMedia is true");
  }
  const endScreen = artifacts.endScreen.value;
  const window = endScreen?.window;
  if (!window || !Number.isFinite(Number(window.startSec)) || !Number.isFinite(Number(window.endSec)) || !Array.isArray(endScreen.reservedSlots)) fail("endScreen.window or endScreen.reservedSlots");
  const cards = artifacts.cards.value;
  if (!Array.isArray(cards?.recommended)) fail("cards.recommended");
  const playlist = text(youtube.seriesName) || text(youtube.playlistName) || text(youtube.series?.name) || "choose";
  const pinnedComment = requireText(artifacts.pinnedCommentDraft.value, "pinnedCommentDraft");
  const creditsPath = requireText(resolved.artifacts?.creditsMarkdown?.path, "artifacts.creditsMarkdown.path");
  const srt = resolved.artifacts?.captionsSrt, vtt = resolved.artifacts?.captionsVtt;
  if (!srt?.path || !srt?.sha256) fail("artifacts.captionsSrt");
  if (!vtt?.path || !vtt?.sha256) fail("artifacts.captionsVtt");
  const thumbnailRows = artifacts.thumbnailsList;
  if (!Array.isArray(thumbnailRows) || thumbnailRows.length !== 3) fail("thumbnails.thumbnails");
  const titleLines = [
    `Primary: ${primaryTitle}`,
    ...titles.slice(1).map((row, index) => `${index + 2}. ${requireText(typeof row === "string" ? row : row?.text, `youtubeMetadata.titleVariants[${index + 1}].text`)}`),
  ];
  const endScreenRows = [
    `Window: ${window.startSec}–${window.endSec} seconds`,
    ...endScreen.reservedSlots.map((row, index) => `- ${requireText(row?.slot, `endScreen.reservedSlots[${index}].slot`)}`),
  ];
  const cardRows = cards.recommended.length ? cards.recommended.map((row, index) => {
    if (!Number.isFinite(Number(row?.atSec))) fail(`cards.recommended[${index}].atSec`);
    return `- ${row.atSec}s: ${requireText(row.anchorChapter, `cards.recommended[${index}].anchorChapter`)} (${requireText(row.targetType, `cards.recommended[${index}].targetType`)})`;
  }) : ["No card targets are recommended in the verified package."];
  const reasonLines = compliance.containsSyntheticMedia ? reasons.map(reason => `- ${reason}`) : ["- No synthetic media is declared."];
  const checklist = [
    "Select visibility and schedule",
    "Confirm the audience setting",
    "Answer the altered or synthetic content prompt",
    "Check chapter timestamps",
    "Set end-screen elements and timing",
    "Set cards and destinations",
    "Choose the playlist",
    "Compare the three thumbnails",
    "Upload SRT and VTT captions",
    "Review credits and rights",
    ...rightsToConfirm.map((row, index) => `Confirm rights for ${requireText(row?.title || row?.id, `rightsJson.assets[${index}].title`)}`),
  ];
  const commentFence = fenced(pinnedComment), descriptionFence = fenced(description);
  return [
    `# YouTube Studio upload sheet — ${episode}`,
    "",
    "## Files to upload",
    `- Final MP4: ${artifacts.final.path} (sha256: ${artifacts.final.sha256})`,
    ...thumbnailRows.map(row => `- Test & Compare thumbnail ${row.variantId}: ${row.path} (sha256: ${row.sha256})`),
    `- SRT captions: ${srt.path} (sha256: ${String(srt.sha256).replace(/^sha256:/u, "")})`,
    `- VTT captions: ${vtt.path} (sha256: ${String(vtt.sha256).replace(/^sha256:/u, "")})`,
    "",
    "## Title",
    ...titleLines,
    "",
    "## Description",
    descriptionFence,
    "",
    "## Tags",
    youtube.tags.map(tag => `- ${tag}`).join("\n"),
    "",
    "## Category",
    category,
    "",
    "## Language",
    language,
    "",
    "## Audience: made for kids",
    compliance.madeForKids ? "Yes" : "No",
    "",
    "## Altered or synthetic content",
    compliance.containsSyntheticMedia ? "Yes" : "No",
    ...reasonLines,
    "",
    "## Visibility suggestion",
    "Private, then schedule",
    "",
    "## Chapters check",
    `Count: ${chapters.length}`,
    `First timestamp: ${firstTimestamp}`,
    "",
    "## End screen elements and timing",
    ...endScreenRows,
    "",
    "## Cards",
    ...cardRows,
    "",
    "## Playlist",
    playlist,
    "",
    "## Pinned comment",
    commentFence,
    "",
    "## Credits and rights",
    `See ${creditsPath}.`,
    "",
    "## Rights to confirm before upload",
    ...rightsConfirmLines,
    "",
    "## Checklist",
    ...checklist.map(item => `- [ ] ${item}`),
    "",
  ].join("\n");
}

export function buildCommunityPost({packageDoc} = {}) {
  const artifacts = artifactsFor(packageDoc);
  const youtube = artifacts.youtubeMetadata?.value;
  if (!youtube) fail("youtubeMetadata");
  const title = requireText(typeof youtube.titleVariants?.[0] === "string" ? youtube.titleVariants[0] : youtube.titleVariants?.[0]?.text, "youtubeMetadata.titleVariants[0].text");
  const sentence = firstSentence(requireText(youtube.description, "youtubeMetadata.description"), "youtubeMetadata.description");
  const pinned = requireText(artifacts.pinnedCommentDraft?.value, "pinnedCommentDraft");
  const question = pinned.split(/\r?\n/u).map(row => row.trim()).find(row => row && /\?\s*$/u.test(row));
  if (!question) fail("pinnedCommentDraft.question", "is missing");
  return [
    "# Community post draft",
    "",
    `**${title}**`,
    "",
    sentence,
    "",
    question,
    "",
  ].join("\n");
}
