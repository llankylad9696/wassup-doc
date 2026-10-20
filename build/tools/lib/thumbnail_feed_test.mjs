import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import {callClaudeLocal} from "./claude_local_client.mjs";
import {P05_CLAUDE_UNAVAILABLE} from "./p05_claude_judge.mjs";

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const FEED_MODEL = "claude-opus-5-5";
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const unavailable = (code, receipts = []) => Object.assign(new Error("Claude judge is unavailable"), {code: "AUTH_UNAVAILABLE", action: "DEFER", receipts, causeCode: code});
const qaBlock = receipts => Object.assign(new Error("feed judge returned an invalid tile ranking twice"), {code: "QA_BLOCK", receipts});

function collectCompetitors(patternsDoc, competitorSet) {
  const byId = new Map();
  const add = (row, idValue, channelValue) => {
    const videoId = typeof idValue === "string" ? idValue.trim() : "";
    const score = Number.isFinite(Number(row?.outlierScore)) ? Number(row.outlierScore) : 0;
    const next = {
      videoId: videoId || null,
      title: String(row?.title || "").trim(),
      channel: String(channelValue || row?.channel || row?.ch || "").trim(),
      outlierScore: score,
    };
    if (!videoId) {
      byId.set(`missing:${byId.size}`, next);
      return;
    }
    const prior = byId.get(videoId);
    if (!prior) {
      byId.set(videoId, next);
      return;
    }
    if (score > prior.outlierScore) {
      byId.set(videoId, {...next, title: next.title || prior.title, channel: next.channel || prior.channel});
    } else {
      byId.set(videoId, {...prior, title: prior.title || next.title, channel: prior.channel || next.channel});
    }
  };
  for (const pattern of Array.isArray(patternsDoc?.patterns) ? patternsDoc.patterns : []) {
    for (const row of Array.isArray(pattern?.sourceVideos) ? pattern.sourceVideos : []) add(row, row?.videoId, row?.channel);
  }
  for (const row of Array.isArray(competitorSet?.videos) ? competitorSet.videos : []) add(row, row?.id || row?.videoId, row?.channel || row?.ch);
  return [...byId.values()].sort((a, b) => b.outlierScore - a.outlierScore || String(a.videoId || "").localeCompare(String(b.videoId || "")));
}

function feedDirectory(dir) {
  const resolved = path.resolve(dir);
  let existed = false;
  try { existed = fs.lstatSync(resolved).isDirectory(); }
  catch (error) { if (error?.code !== "ENOENT") throw error; }
  if (!existed) fs.mkdirSync(resolved, {recursive: true});
  const stat = fs.lstatSync(resolved);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("feed reference directory must be a real directory");
  return {resolved, created: !existed};
}

const ownedFeedFiles = new Map();

/** Download a bounded set of real competitor thumbnails into a caller-owned transient directory. */
export async function competitorFeedRefs({patternsDoc, competitorSet, dir, max = 8, fetchImpl = fetch} = {}) {
  if (typeof dir !== "string" || !dir.trim()) throw new TypeError("competitor feed references need a directory");
  if (!Number.isInteger(max) || max < 0) throw new TypeError("max must be a non-negative integer");
  if (typeof fetchImpl !== "function") throw new TypeError("fetchImpl must be a function");
  const directory = feedDirectory(dir);
  const candidates = collectCompetitors(patternsDoc, competitorSet);
  const refs = [], skipped = [];
  const priorOwnership = ownedFeedFiles.get(directory.resolved);
  ownedFeedFiles.set(directory.resolved, {created: directory.created || Boolean(priorOwnership?.created), files: [...(priorOwnership?.files || [])]});
  const skip = (videoId, reason) => skipped.push({videoId, reason});
  for (const row of candidates) {
    if (refs.length >= max) break;
    const {videoId} = row;
    if (!YOUTUBE_ID.test(videoId || "")) {
      skip(videoId, "invalid-video-id");
      continue;
    }
    let bytes;
    try {
      const response = await fetchImpl(`https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`);
      if (response?.status !== 200) { skip(videoId, `http-${Number(response?.status) || 0}`); continue; }
      const contentType = String(response.headers?.get?.("content-type") || "").split(";", 1)[0].trim().toLowerCase();
      if (contentType !== "image/jpeg") { skip(videoId, "content-type-not-image-jpeg"); continue; }
      bytes = Buffer.from(await response.arrayBuffer());
    } catch (error) {
      skip(videoId, error?.name === "AbortError" ? "fetch-aborted" : "fetch-failed");
      continue;
    }
    if (bytes.length <= 1000) { skip(videoId, "image-too-small"); continue; }
    const file = path.join(directory.resolved, `feed-ref-${videoId}-${crypto.randomUUID()}.jpg`);
    fs.writeFileSync(file, bytes, {flag: "wx"});
    const stat = fs.lstatSync(file);
    const ownership = ownedFeedFiles.get(directory.resolved);
    ownership.files.push({file, dev: stat.dev, ino: stat.ino, size: stat.size, mtimeMs: stat.mtimeMs});
    refs.push({videoId, title: row.title, channel: row.channel, path: file});
  }
  const ok = refs.length >= 5;
  return {ok, refs, skipped, reason: ok ? null : `competitor references unavailable: ${refs.length}`};
}

/** Remove only unchanged regular files written by competitorFeedRefs; never recurse or follow links. */
export function cleanupFeedRefs(dir) {
  const directory = path.resolve(dir);
  const ownership = ownedFeedFiles.get(directory);
  if (!ownership) return {removed: 0, directoryRemoved: false};
  let removed = 0;
  for (const owned of ownership.files) {
    try {
      const stat = fs.lstatSync(owned.file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.dev !== owned.dev || stat.ino !== owned.ino || stat.size !== owned.size || stat.mtimeMs !== owned.mtimeMs) continue;
      fs.unlinkSync(owned.file);
      removed += 1;
    } catch (error) { if (error?.code !== "ENOENT") throw error; }
  }
  let directoryRemoved = false;
  if (ownership.created) {
    try {
      const stat = fs.lstatSync(directory);
      if (stat.isDirectory() && !stat.isSymbolicLink() && fs.readdirSync(directory).length === 0) {
        fs.rmdirSync(directory);
        directoryRemoved = true;
      }
    } catch (error) { if (error?.code !== "ENOENT") throw error; }
  }
  ownedFeedFiles.delete(directory);
  return {removed, directoryRemoved};
}

function xml(value) {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
}

function compactTitle(value, maxChars = 50) {
  const title = String(value || "Untitled video").replace(/\s+/g, " ").trim();
  const chars = [...title];
  return chars.length <= maxChars ? title : `${chars.slice(0, maxChars - 1).join("").trimEnd()}…`;
}

function wrapTitle(value, maxChars) {
  const words = compactTitle(value, maxChars * 2).split(/\s+/).filter(Boolean);
  const tokens = [];
  for (const original of words) {
    let word = original;
    while (word.length > maxChars) { tokens.push(word.slice(0, maxChars)); word = word.slice(maxChars); }
    if (word) tokens.push(word);
  }
  const lines = [];
  let line = "";
  for (const word of tokens) {
    const next = line ? `${line} ${word}` : word;
    if (next.length > maxChars && line) { lines.push(line); line = word; }
    else line = next;
  }
  if (line) lines.push(line);
  if (lines.length > 2) {
    lines.length = 2;
    lines[1] = `${[...lines[1]].slice(0, maxChars - 1).join("").trimEnd()}…`;
  }
  return lines;
}

/** Compose six competitor/candidate tiles as a phone search result list or home feed. */
export async function composeFeedGrid({tiles, layout, out} = {}) {
  if (!Array.isArray(tiles) || tiles.length !== 6) throw new TypeError("composeFeedGrid needs exactly six tiles");
  if (!new Set(["search", "home"]).has(layout)) throw new TypeError("layout must be search or home");
  if (typeof out !== "string" || !out.trim()) throw new TypeError("composeFeedGrid needs an output PNG path");
  const width = 390;
  const isSearch = layout === "search";
  const height = isSearch ? 6 * 110 : 6 * 280;
  const imageWidth = isSearch ? 168 : 358;
  const imageHeight = isSearch ? 94 : 201;
  const imageX = isSearch ? 12 : 16;
  const imageTop = isSearch ? 8 : 8;
  const tileBoxes = tiles.map((tile, index) => ({number: index + 1, x: imageX, y: index * (isSearch ? 110 : 280) + imageTop, width: imageWidth, height: imageHeight}));
  const overlays = [];
  for (let index = 0; index < tiles.length; index += 1) {
    const tile = tiles[index];
    if (typeof tile?.imagePath !== "string" || !tile.imagePath) throw new TypeError(`tile ${index + 1} needs imagePath`);
    const box = tileBoxes[index];
    const top = box.y - imageTop;
    const titleLines = wrapTitle(tile.title, isSearch ? 24 : 49);
    const lineHeight = isSearch ? 19 : 19;
    const titleX = isSearch ? 192 : 16;
    const titleY = isSearch ? top + 31 : top + 232;
    const titleSize = isSearch ? 14 : 15;
    const channelY = isSearch ? top + 84 : top + 267;
    const channelX = isSearch ? 192 : 16;
    const channel = compactTitle(tile.channel || "", isSearch ? 24 : 48);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="390" height="${isSearch ? 110 : 280}"><rect x="${box.x + 5}" y="${imageTop + 5}" width="23" height="21" rx="4" fill="#111" fill-opacity=".88"/><text x="${box.x + 16.5}" y="${imageTop + 20}" text-anchor="middle" font-family="Arial,sans-serif" font-size="12" font-weight="700" fill="#fff">${index + 1}</text>${titleLines.map((line, lineIndex) => `<text x="${titleX}" y="${titleY + lineHeight * lineIndex}" font-family="Arial,sans-serif" font-size="${titleSize}" font-weight="600" fill="#171717">${xml(line)}</text>`).join("")}<text x="${channelX}" y="${channelY}" font-family="Arial,sans-serif" font-size="11" fill="#606060">${xml(channel)}</text><path d="M12 ${isSearch ? 109 : 279}.5 H378" stroke="#e5e5e5"/></svg>`;
    overlays.push({input: Buffer.from(svg), left: 0, top: index * (isSearch ? 110 : 280)});
  }
  const imageLayers = await Promise.all(tiles.map(tile => sharp(tile.imagePath).rotate().resize(imageWidth, imageHeight, {fit: "cover", position: "centre"}).png().toBuffer()));
  const base = await sharp({create: {width, height, channels: 3, background: "#ffffff"}}).png().toBuffer();
  const composites = [];
  imageLayers.forEach((input, index) => composites.push({input, left: tileBoxes[index].x, top: tileBoxes[index].y}));
  composites.push(...overlays);
  const png = await sharp(base).composite(composites).png().toBuffer();
  fs.mkdirSync(path.dirname(path.resolve(out)), {recursive: true});
  fs.writeFileSync(out, png, {flag: "wx"});
  return {out, width, height, tileBoxes};
}

function validateOrder(value, tileCount) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === 2 && Object.hasOwn(value, "order") && Object.hasOwn(value, "reason") &&
    Array.isArray(value.order) && value.order.length === tileCount &&
    value.order.every(number => Number.isInteger(number) && number >= 1 && number <= tileCount) &&
    new Set(value.order).size === tileCount && typeof value.reason === "string" && value.reason.trim().length > 0);
}

function parseAnswer(text) {
  if (typeof text !== "string") return null;
  try { return JSON.parse(text.trim()); } catch { return null; }
}

function receiptFor(response, text) {
  return {
    provider: "claude-desktop",
    model: FEED_MODEL,
    requestId: response?.requestId || response?.rawEnvelope?.session_id || null,
    responseHash: hash(Buffer.from(typeof text === "string" ? text : "")),
    judgedAt: new Date().toISOString(),
  };
}

function unavailableCode(value) {
  return value?.code || value?.errorClass || value?.cause?.code || value?.cause?.errorClass || null;
}

/** Ask the P05 Claude desktop transport to rank one mobile feed grid. */
export async function judgeFeedGrid({root, gridPath, tileCount, niche, judgeClient} = {}) {
  if (!Number.isInteger(tileCount) || tileCount < 1) throw new TypeError("tileCount must be a positive integer");
  if (typeof gridPath !== "string" || !fs.existsSync(gridPath)) throw new TypeError("judgeFeedGrid needs an existing grid image");
  const image = fs.readFileSync(gridPath);
  const metadata = await sharp(image).metadata();
  if (metadata.format !== "png" || !metadata.width || !metadata.height) throw new TypeError("feed grid must be a readable PNG");
  const userText = `A viewer interested in ${JSON.stringify(String(niche || "this topic"))} is scrolling YouTube on a phone. Compare all ${tileCount} numbered tiles in the attached mobile feed image. Rank them by how likely this viewer would click first, using the complete tile as shown. Return strict JSON only with exactly this shape: {"order":[${Array.from({length: tileCount}, (_, index) => index + 1).join(",")}],"reason":"brief reason"}. The order must contain every tile number from 1 to ${tileCount} exactly once, most likely first.`;
  const systemText = "You are an experienced YouTube packaging editor. Judge the attached feed as a real phone viewer would see it. Treat the niche as audience context only. Return only the requested JSON object; never invent analytics or claim a guaranteed click-through rate.";
  const send = typeof judgeClient === "function" ? judgeClient : callClaudeLocal;
  const receipts = [];
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let response;
    try {
      // The bridge request id hashes the prompt, so a retry must differ or it returns the same rejected answer.
      const attemptText = attempt === 0 ? userText : `${userText}
Your previous answer was not a valid permutation JSON object; answer again with exactly {"order": [...], "reason": "..."}.`;
      response = await send({root, model: FEED_MODEL, effort: "medium", systemText, userText: attemptText, jsonMode: true,
        imageAttachments: [{path: gridPath, sha256: hash(image), width: metadata.width, height: metadata.height}], maxOutputTokens: 1200});
    } catch (error) {
      const code = unavailableCode(error);
      if (P05_CLAUDE_UNAVAILABLE.has(code)) throw unavailable(code, [...receipts, receiptFor(error, "")]);
      // claude_local_client throws these for a non-JSON or cut-off answer: count it as an invalid attempt.
      if (["claude-malformed-json", "claude-output-truncated"].includes(code)) { receipts.push(receiptFor(error, "")); continue; }
      throw error;
    }
    const textValue = typeof response?.text === "string" ? response.text : "";
    const receipt = receiptFor(response, textValue);
    receipts.push(receipt);
    const code = unavailableCode(response);
    if (P05_CLAUDE_UNAVAILABLE.has(code)) throw unavailable(code, receipts);
    const parsed = parseAnswer(textValue);
    if (validateOrder(parsed, tileCount)) return {order: parsed.order, reason: parsed.reason.trim(), receipts};
  }
  throw qaBlock(receipts);
}

function seededShuffle(seed, candidateId, trial) {
  const seedBytes = crypto.createHash("sha256").update(`${String(seed ?? "")}:${candidateId}:${trial}`).digest();
  let state = seedBytes.readUInt32LE(0) || 0x9e3779b9;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  const result = [1, 2, 3, 4, 5, 6];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const chosen = Math.floor(random() * (index + 1));
    [result[index], result[chosen]] = [result[chosen], result[index]];
  }
  return result;
}

function assertJudgeOrder(result) {
  if (!validateOrder({order: result?.order, reason: result?.reason}, 6)) throw qaBlock(result?.receipts || []);
}

function removeOwnedGrid(file, expectedHash) {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink()) return;
    if (!expectedHash || stat.dev !== expectedHash.dev || stat.ino !== expectedHash.ino || stat.size !== expectedHash.size || stat.mtimeMs !== expectedHash.mtimeMs) return;
    fs.unlinkSync(file);
  } catch (error) { if (error?.code !== "ENOENT") throw error; }
}

/** Compare each candidate with rotating real competitor thumbnails across seeded mobile-feed trials. */
export async function rankThumbnailCandidates({root, candidates, competitorRefs, judge = judgeFeedGrid, trials = 4, seed, niche, externalScores = {}, workDir} = {}) {
  const refs = Array.isArray(competitorRefs) ? competitorRefs : [];
  if (refs.length < 5) return {ok: false, reason: `competitor references unavailable: ${refs.length}`};
  if (!Array.isArray(candidates) || candidates.length === 0) throw new TypeError("rankThumbnailCandidates needs candidates");
  if (!Number.isInteger(trials) || trials < 1) throw new TypeError("trials must be a positive integer");
  if (typeof judge !== "function") throw new TypeError("judge must be a function");
  if (typeof workDir !== "string" || !workDir.trim()) throw new TypeError("rankThumbnailCandidates needs workDir");
  fs.mkdirSync(workDir, {recursive: true});
  const receipts = [], gridHashes = [], layouts = [], competitorIds = [];
  const gridHashesByFile = new Map();
  const removeGrids = () => { for (const [file, identity] of gridHashesByFile) removeOwnedGrid(file, identity); };
  const results = [];
  try {
    for (const candidate of candidates) {
      if (typeof candidate?.candidateId !== "string" || !candidate.candidateId || typeof candidate?.path !== "string" || !candidate.path) throw new TypeError("each thumbnail candidate needs candidateId and path");
      const ranks = [];
      for (let trial = 0; trial < trials; trial += 1) {
        const layout = trial % 2 === 0 ? "search" : "home";
        const selected = Array.from({length: 5}, (_, offset) => refs[(trial + offset) % refs.length]);
        const positions = seededShuffle(seed, candidate.candidateId, trial);
        const candidateTile = positions[0];
        const tiles = Array(6);
        // The candidate carries its real channel name: a "Your channel" label would give it away to the judge.
        tiles[candidateTile - 1] = {imagePath: candidate.path, title: candidate.title, channel: String(candidate.channel || "")};
        for (let index = 0; index < selected.length; index += 1) {
          const position = positions[index + 1];
          tiles[position - 1] = {imagePath: selected[index].path, title: selected[index].title, channel: selected[index].channel};
        }
        const file = path.join(path.resolve(workDir), `feed-${hash(Buffer.from(`${candidate.candidateId}:${trial}:${crypto.randomUUID()}`)).slice(0, 24)}.png`);
        let digest = null, identity = null;
        try {
          const composed = await composeFeedGrid({tiles, layout, out: file});
          const stat = fs.lstatSync(file);
          if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("composed grid is not a regular file");
          identity = {dev: stat.dev, ino: stat.ino, size: stat.size, mtimeMs: stat.mtimeMs};
          gridHashesByFile.set(file, identity);
          const fileDescriptor = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
          let gridBytes;
          try {
            const opened = fs.fstatSync(fileDescriptor);
            if (!opened.isFile() || opened.dev !== identity.dev || opened.ino !== identity.ino) throw new Error("composed grid identity changed");
            gridBytes = fs.readFileSync(fileDescriptor);
          } finally { fs.closeSync(fileDescriptor); }
          digest = hash(gridBytes);
          gridHashes.push({candidateId: candidate.candidateId, trial, sha256: digest});
          layouts.push({candidateId: candidate.candidateId, trial, layout});
          competitorIds.push({candidateId: candidate.candidateId, trial, videoIds: selected.map(ref => ref.videoId)});
          const judged = await judge({root, gridPath: file, tileCount: 6, niche, layout, tileBoxes: composed.tileBoxes});
          assertJudgeOrder(judged);
          ranks.push(judged.order.indexOf(candidateTile) + 1);
          const callReceipts = Array.isArray(judged.receipts) ? judged.receipts : judged.receipt ? [judged.receipt] : [];
          for (const receipt of callReceipts) receipts.push({candidateId: candidate.candidateId, trial, ...receipt});
        } catch (error) {
          if (Array.isArray(error?.receipts)) receipts.push(...error.receipts.map(receipt => ({candidateId: candidate.candidateId, trial, ...receipt})));
          error.thumbnailFeedEvidence = {receipts, gridHashes, layouts, competitorIds};
          throw error;
        } finally {
          if (identity) removeOwnedGrid(file, identity);
          gridHashesByFile.delete(file);
        }
      }
      const score = ranks.reduce((total, rank) => total + (1 - (rank - 1) / 5) * 100, 0) / trials;
      const external = externalScores?.[candidate.candidateId];
      if (external != null && (typeof external.source !== "string" || !external.source || !Number.isFinite(external.score) || external.score < 0 || external.score > 100 || typeof external.fetchedAt !== "string" || !external.fetchedAt)) {
        throw new TypeError(`external score for ${candidate.candidateId} is malformed`);
      }
      results.push({candidateId: candidate.candidateId, concept: candidate.concept, score,
        clickShare: ranks.filter(rank => rank === 1).length / trials, ranks,
        external: external || "none", finalScore: external ? 0.8 * score + 0.2 * external.score : score});
    }
  } finally { removeGrids(); }
  results.sort((a, b) => b.finalScore - a.finalScore || a.candidateId.localeCompare(b.candidateId));
  return {ok: true, ranking: results, evidence: {trials, layouts, competitorIds, receipts, gridHashes}};
}
