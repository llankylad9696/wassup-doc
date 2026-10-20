import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync as nodeSpawnSync } from "node:child_process";
import {withYtDlpJsRuntime} from "./yt_dlp_args.mjs";

const VIDEO_ID = /^[A-Za-z0-9_-]{6,20}$/;
const REQUEST_PATTERNS = [
  /\b(?:please|can you|could you|would you|i(?:'d| would) love to see|i hope you(?:'ll| will))\s+(?:make|do|cover|explain|show|talk about|tell us about)?\s*(?:(?:a|another) video|an episode|one)?\s*(?:about|on|of)?\s+([^.!?\n]{3,100})/i,
  /\b(?:next video|next episode)\s+(?:could be|should be|on|about)?\s*([^.!?\n]{3,100})/i,
  /\bmore videos?\s+(?:about|on)\s+([^.!?\n]{3,100})/i,
  /\b(?:you should cover|please cover|do one on|make one about|would love a video about)\s+([^.!?\n]{3,100})/i,
];

const COMPLAINT_RULES = [
  { id: "ai-voice", label: "AI or robotic voice", re: /(?:\b(?:ai|robotic|robot|synthetic|text[- ]to[- ]speech|tts)\b.{0,44}\b(?:voice|narrat(?:ion|or)|reading|generated)\b|\b(?:voice|narrat(?:ion|or))\b.{0,44}\b(?:ai|robotic|robot|synthetic|text[- ]to[- ]speech|tts)\b|\b(?:sounds?|sounds like) (?:an? )?robot\b|\b(?:wish|want) (?:a )?real human (?:voice|narrat(?:ion|or)|narrated)\b)/i, guidance: "Review narration for natural delivery, varied emphasis, and correct pronunciations before publishing." },
  { id: "factual-error", label: "factual error or disputed claim", re: /\b(?:incorrect|inaccurate|not accurate|fact(?:ual)? error|not true|false claim|misinformation|misrepresented|fabricated)\b|\b(?:that's|that is|this is|you are|you're) (?:wrong|false|incorrect)\b|\b(?:wrong|false) (?:fact|information|claim|date|number|name|location|map|source|history|statement)\b|\b(?:information|facts?|figures?|map|location|date|number|claim) (?:is|are|was|were) wrong\b/i, guidance: "Verify disputed names, dates, quantities, and causal claims against primary sources before narration." },
  { id: "repetition", label: "repetition", re: /\b(?:repetitive|repeats? itself|repeating the same|repeat(?:s|ed)? the same|same footage again|same clip again|recycled footage|looped footage|keeps saying the same|told (?:three|four|five) times|telling (?:three|four|five) times)\b/i, guidance: "Remove repeated claims and recycle a visual only when the narration adds a distinct new point." },
  { id: "clickbait", label: "clickbait or misleading packaging", re: /\b(?:clickbait|misleading title|misleading thumbnail|bait(?:ed)? title|title is wrong|thumbnail is wrong|promised .* but)\b/i, guidance: "Make the title and thumbnail promise match the evidence and payoff delivered in the video." },
  { id: "slow-intro", label: "slow or overlong intro", re: /\b(?:(?:too|so|really) (?:slow|long|boring) (?:intro|opening|beginning|start)|(?:intro|opening|beginning) (?:is |was )?(?:too |so )?(?:slow|long|boring)|takes? too long to get to)\b/i, guidance: "Open on the concrete engineering question or consequence, then earn context without delaying the first payoff." },
  { id: "music-too-loud", label: "music too loud", re: /\b(?:music|soundtrack|background music|score)\b.{0,32}\b(?:too loud|drowns? out|covers? the voice|can't hear|cannot hear|turn (?:it )?down|lower it)\b|\b(?:too loud|drowns? out|covers? the voice)\b.{0,32}\b(?:music|soundtrack|score)\b/i, guidance: "Keep music below narration and check dialogue intelligibility on phone speakers." },
  { id: "wrong-visuals", label: "wrong or mismatched visuals", re: /\b(?:wrong|unrelated|doesn't match|does not match|not the right|fake|inaccurate)\b.{0,36}\b(?:visuals?|images?|footage|clips?|photos?|maps?|scenes?)\b|\b(?:visuals?|images?|footage|clips?|photos?|maps?|scenes?)\b.{0,36}\b(?:wrong|unrelated|don't match|doesn't match|does not match|inaccurate)\b/i, guidance: "Match footage, maps, and diagrams to the named structure and action; label illustrative material clearly." },
  { id: "missing-sources", label: "missing sources or citations", re: /\b(?:no sources?|missing sources?|where are (?:the )?sources?|cite (?:your|the) sources?|source links? (?:are )?missing|needs? citations?|add references?)\b/i, guidance: "Show or link sources for specific figures and historical claims, and distinguish sourced fact from interpretation." },
  { id: "pronunciation", label: "mispronounced names or terms", re: /\b(?:mispronounc(?:ed|iation)|pronounc(?:ed|iation) (?:is )?wrong|you said .* wrong|name is pronounced|wrong pronunciation)\b/i, guidance: "Check names, place names, and technical terms with primary audio or phonetic references before recording." },
  { id: "audio-quality", label: "unclear or poor audio", re: /\b(?:hard|difficult|impossible) to hear\b|\b(?:audio|voice|narration)\b.{0,28}\b(?:muffled|distorted|clipped|too quiet|unclear)\b/i, guidance: "Listen to the final mix on headphones and a phone speaker, then correct intelligibility problems." },
];

const PRAISE_RULES = [
  { id: "clear-explanation", label: "clear explanation", re: /\b(?:clear(?:ly)? explained|easy to understand|finally understand|made (?:it )?make sense|great explanation|helpful explanation|explained (?:it )?well)\b/i, guidance: "Keep step-by-step explanations that make the engineering understandable without dumbing down the mechanism." },
  { id: "visuals", label: "useful visuals", re: /\b(?:great|beautiful|helpful|clear|excellent|love the|loved the|amazing)\b.{0,28}\b(?:visuals?|animation|graphics|maps?|diagrams?|footage)\b|\b(?:visuals?|animation|graphics|maps?|diagrams?)\b.{0,28}\b(?:great|beautiful|helpful|clear|excellent|amazing)\b/i, guidance: "Keep visuals that clarify scale, sequence, location, or failure rather than using them as decoration." },
  { id: "voice", label: "voice or narration", re: /\b(?:great|love|loved|excellent|pleasant|natural|clear)\b.{0,24}\b(?:voice|narration|narrator)\b|\b(?:voice|narration|narrator)\b.{0,24}\b(?:great|excellent|pleasant|natural|clear)\b/i, guidance: "Preserve narration qualities viewers praise while keeping delivery conversational and well paced." },
  { id: "pacing", label: "pacing", re: /\b(?:great|good|perfect|well)[- ]paced|\b(?:pacing|flow)\b.{0,24}\b(?:great|good|engaging|smooth)\b/i, guidance: "Retain the pace viewers call smooth, with a visible or explanatory turn before long stretches settle." },
  { id: "story", label: "story and payoff", re: /\b(?:engaging|compelling|kept me watching|couldn't stop watching|great story|good story|love the story|excellent storytelling|great storytelling)\b/i, guidance: "Build around a clear engineering problem, decision, consequence, and payoff." },
  { id: "sources", label: "research or sources", re: /\b(?:well[- ]sourced|great research|good research|credible sources|sources are helpful|love the sources|well researched)\b/i, guidance: "Preserve visible sourcing and make the evidence trail easy to follow." },
  { id: "subscribe-intent", label: "subscriber intent or requests for more", re: /\b(?:just subscribed|new subscriber|i(?:'ve| have) subscribed|subscribed because|hit subscribe|more like this|keep these coming|looking forward to more)\b/i, guidance: "Carry forward the specific qualities viewers connect to repeat viewing, and make the next related episode easy to find." },
  { id: "depth-detail", label: "depth and useful detail", re: /\b(?:so detailed|great detail|in[- ]depth|thorough|comprehensive|well researched|learned a lot|learned something new|full of information)\b/i, guidance: "Keep enough engineering and historical detail to reward curious viewers while explaining unfamiliar terms." },
  { id: "overall-appreciation", label: "overall appreciation", re: /\b(?:great video|excellent video|fantastic video|amazing video|brilliant video|love this video|loved this video|thank you for (?:this|the video)|thanks for (?:this|the video))\b/i, guidance: "Preserve the combination of topic, clarity, and craft that viewers praise; use more specific feedback to choose what to repeat." },
  { id: "fascinating-subject", label: "fascinating subject and scale", re: /\b(?:fascinating|captivating|incredible|amazing|impressive|astonishing)\b.{0,45}\b(?:engineering|project|scale|story|structure|idea|history|problem|ambition)\b|\b(?:engineering|project|scale|story|structure|history)\b.{0,45}\b(?:fascinating|captivating|incredible|amazing|impressive|astonishing)\b/i, guidance: "Choose projects with a striking scale or surprising engineering question, then connect the numbers to consequences people can picture." },
];

const round = value => Number(Number(value).toFixed(3));
const slug = value => String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");

export function normalizeCommentRows(rows, { videoId = null, maxComments = 500 } = {}) {
  if (!Array.isArray(rows)) return [];
  // Individual fetches are capped at 500, while channel-level aggregation may contain many
  // videos. Keep the aggregate helper bounded without accidentally truncating after 500 total.
  const limit = Math.max(0, Math.min(500000, Math.floor(Number(maxComments) || 0)));
  const normalized = [];
  for (const row of rows) {
    const text = String(row?.textOriginal ?? row?.textDisplay ?? row?.text ?? "").trim();
    const id = String(row?.video_id ?? row?.videoId ?? videoId ?? "").trim();
    if (!text || !VIDEO_ID.test(id)) continue;
    const rawLikes = Number(row?.likes ?? row?.like_count ?? row?.likeCount ?? 0);
    normalized.push({ text, likes: Number.isFinite(rawLikes) ? Math.max(0, Math.floor(rawLikes)) : 0, video_id: id });
    if (normalized.length >= limit) break;
  }
  return normalized;
}

function requestLabel(text) {
  for (const pattern of REQUEST_PATTERNS) {
    const match = String(text).match(pattern);
    if (!match) continue;
    const label = match[1].replace(/^(?:a video|a documentary|an episode|one)\s+(?:about|on)\s+/i, "")
      .replace(/\s+(?:please|next|thanks?)$/i, "")
      .replace(/\s+/g, " ").trim();
    if (label.length >= 4 && !/^(?:it|one|this|that|more|anything)$/i.test(label)) return label.slice(0, 90);
  }
  return null;
}

function commentExamples(rows) {
  return rows.slice().sort((a, b) => b.likes - a.likes || a.video_id.localeCompare(b.video_id))
    .slice(0, 3).map(row => ({ text: row.text.slice(0, 240), likes: row.likes, video_id: row.video_id }));
}

export function analyzeCommentBatch(inputRows, { minimumAdvisoryComments = 2 } = {}) {
  const rows = normalizeCommentRows(inputRows, { maxComments: 500000 });
  const complaintBuckets = new Map(COMPLAINT_RULES.map(rule => [rule.id, { ...rule, rows: [] }]));
  const praiseBuckets = new Map(PRAISE_RULES.map(rule => [rule.id, { ...rule, rows: [] }]));
  const topicBuckets = new Map();
  const questionRows = [];
  const correctionRows = [];

  for (const row of rows) {
    for (const [id, bucket] of complaintBuckets) if (bucket.re.test(row.text)) bucket.rows.push(row);
    for (const [id, bucket] of praiseBuckets) if (bucket.re.test(row.text)) bucket.rows.push(row);
    if (/[?？]/.test(row.text) || /^\s*(?:why|how|what|when|where|who|which|can|could|does|did|is|are|was|were)\b/i.test(row.text)) questionRows.push(row);
    if (/\b(?:one correction|correction[,!:]|correction that|thank you for the correction|i stand corrected)\b|\b(?:incorrectly stated|wrong year|wrong date|wrong number|wrong location|wrong map|not the (?:driest|largest|oldest|first|only|highest|longest))\b|\b(?:is|was|are|were) not (?:the (?:driest|largest|oldest|first|only|highest|longest)|\d{2,4})\b|\bactually\b.{0,60}\bnot\s+(?:\d{2,4}|the (?:driest|largest|oldest|first|only|highest|longest))\b|\b(?:that's|that is|this is) (?:not true|wrong|false|incorrect)\b/i.test(row.text)) correctionRows.push(row);
    const label = requestLabel(row.text);
    if (label) {
      const key = slug(label);
      if (!topicBuckets.has(key)) topicBuckets.set(key, { label, rows: [] });
      topicBuckets.get(key).rows.push(row);
    }
  }

  const categoryRows = buckets => Object.fromEntries([...buckets.entries()].map(([id, bucket]) => [id, {
    label: bucket.label,
    count: bucket.rows.length,
    videoCount: new Set(bucket.rows.map(row => row.video_id)).size,
    likeTotal: bucket.rows.reduce((sum, row) => sum + row.likes, 0),
    examples: commentExamples(bucket.rows),
  }]));
  const complaints = categoryRows(complaintBuckets);
  const praise = categoryRows(praiseBuckets);
  const topicRequests = [...topicBuckets.values()].map(bucket => ({
    topic: bucket.label,
    count: bucket.rows.length,
    videoCount: new Set(bucket.rows.map(row => row.video_id)).size,
    likeTotal: bucket.rows.reduce((sum, row) => sum + row.likes, 0),
    videoIds: [...new Set(bucket.rows.map(row => row.video_id))].sort(),
    examples: commentExamples(bucket.rows),
  })).sort((a, b) => b.count - a.count || b.likeTotal - a.likeTotal || a.topic.localeCompare(b.topic));

  const advisories = [];
  for (const [kind, buckets] of [["complaint", complaintBuckets], ["praise", praiseBuckets]]) {
    for (const [id, bucket] of buckets) {
      const videoCount = new Set(bucket.rows.map(row => row.video_id)).size;
      if (bucket.rows.length < minimumAdvisoryComments) continue;
      const confidence = round(Math.min(1, bucket.rows.length / 10) * Math.min(1, videoCount / 3));
      advisories.push({
        id: `youtube-comments:${kind}:${id}`,
        source: "youtube-comments",
        category: kind,
        pattern: id,
        count: bucket.rows.length,
        sampleVideos: videoCount,
        confidence,
        rankScore: round(bucket.rows.length * confidence),
        message: `Viewer comments mention ${bucket.label} ${bucket.rows.length} times across ${videoCount} video${videoCount === 1 ? "" : "s"}; ${bucket.guidance}`,
      });
    }
  }
  for (const request of topicRequests) {
    if (request.count < minimumAdvisoryComments) continue;
    const confidence = round(Math.min(1, request.count / 10) * Math.min(1, request.videoCount / 3));
    advisories.push({
      id: `youtube-comments:topic-request:${slug(request.topic)}`,
      source: "youtube-comments",
      category: "topic-request",
      pattern: slug(request.topic),
      count: request.count,
      sampleVideos: request.videoCount,
      confidence,
      rankScore: round(request.count * confidence),
      message: `Viewers explicitly requested more coverage of ${request.topic} ${request.count} times across ${request.videoCount} video${request.videoCount === 1 ? "" : "s"}; verify the subject and add it to the channel topic shortlist.`,
    });
  }
  advisories.sort((a, b) => b.rankScore - a.rankScore || a.id.localeCompare(b.id));
  return {
    schemaVersion: 1,
    source: "public-youtube-comments",
    commentCount: rows.length,
    videoCount: new Set(rows.map(row => row.video_id)).size,
    videoIds: [...new Set(rows.map(row => row.video_id))].sort(),
    corpusSha256: sha256(JSON.stringify(rows)),
    complaints,
    praise,
    topicRequests,
    questions: { count: questionRows.length, videoCount: new Set(questionRows.map(row => row.video_id)).size, likeTotal: questionRows.reduce((sum, row) => sum + row.likes, 0), examples: commentExamples(questionRows) },
    factualCorrections: { count: correctionRows.length, videoCount: new Set(correctionRows.map(row => row.video_id)).size, likeTotal: correctionRows.reduce((sum, row) => sum + row.likes, 0), examples: commentExamples(correctionRows) },
    advisories,
  };
}

export function normalizeChannelUrl(value) {
  const input = String(value ?? "").trim();
  if (/^UC[A-Za-z0-9_-]{20,}$/.test(input)) return `https://www.youtube.com/channel/${input}`;
  if (/^@[A-Za-z0-9._-]+$/.test(input)) return `https://www.youtube.com/${input}`;
  let url;
  try { url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`); }
  catch { throw new Error("--channel-url must be a YouTube channel URL, @handle, or UC channel id"); }
  if (!/(^|\.)youtube\.com$/i.test(url.hostname)) throw new Error("--channel-url must use youtube.com");
  const pathName = url.pathname.replace(/\/+$/, "");
  if (!/^\/(?:channel\/UC[A-Za-z0-9_-]{20,}|@[A-Za-z0-9._-]+|user\/[A-Za-z0-9._-]+|c\/[A-Za-z0-9._-]+)(?:\/videos)?$/i.test(pathName)) {
    throw new Error("--channel-url must identify a YouTube channel, not a video or search page");
  }
  return `https://www.youtube.com${pathName.replace(/\/videos$/i, "")}`;
}

function ytDlpBinary(root, env = process.env) {
  const candidates = [env.YT_DLP_PATH, path.join(root, "build", "runtime", "bin", process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp")].filter(Boolean);
  const resolved = candidates.find(candidate => fs.existsSync(candidate));
  if (!resolved) throw new Error("repository-pinned yt-dlp is unavailable; run the approved media-toolchain setup first");
  return resolved;
}

function providerError(message) {
  const error = new Error(message);
  error.name = /\b429\b|captcha|challenge|unusual traffic|verify (?:that )?you are human|not a bot/i.test(message) ? "ProviderDeferError" : "ProviderError";
  return error;
}

export function buildYtDlpCommentArgs(videoId, maxComments = 100) {
  if (!VIDEO_ID.test(String(videoId))) throw new Error("video id is invalid");
  const limit = Math.max(1, Math.min(500, Math.floor(Number(maxComments) || 100)));
  return [
    "--ignore-config", "--no-cache-dir", "--quiet", "--no-warnings", "--skip-download", "--no-progress", "--write-comments",
    "--extractor-args", `youtube:max_comments=${limit};comment_sort=top`,
    "--retries", "0", "--extractor-retries", "0", "--sleep-requests", "1", "--dump-single-json",
    `https://www.youtube.com/watch?v=${videoId}`,
  ];
}

function runYtDlp(args, { root = process.cwd(), env = process.env, spawnSyncImpl = nodeSpawnSync } = {}) {
  const result = spawnSyncImpl(ytDlpBinary(root, env), withYtDlpJsRuntime(args), {
    encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 64 * 1024 * 1024, timeout: 180000,
  });
  if (result.error) throw providerError(`yt-dlp could not complete: ${result.error.message}`);
  if (result.status !== 0) {
    const detail = String(result.stderr || result.stdout || `exit ${result.status}`).slice(-1200);
    throw providerError(`yt-dlp failed: ${detail}`);
  }
  try { return JSON.parse(String(result.stdout || "")); }
  catch { throw new Error("yt-dlp returned invalid JSON; no profile was written"); }
}

export function fetchVideoCommentsYtDlp(videoId, { maxComments = 100, ...options } = {}) {
  return fetchVideoCommentPayloadYtDlp(videoId, { maxComments, ...options }).comments;
}

/** Fetch public video metadata and sanitized comments in one yt-dlp request. */
export function fetchVideoCommentPayloadYtDlp(videoId, { maxComments = 100, ...options } = {}) {
  const video = runYtDlp(buildYtDlpCommentArgs(videoId, maxComments), options);
  if (String(video.id) !== String(videoId)) throw new Error("yt-dlp returned a different video id; no comments were accepted");
  return {
    title: String(video.title || "").trim(),
    channel: String(video.channel || video.uploader || "").trim(),
    comments: normalizeCommentRows(video.comments, { videoId, maxComments }),
  };
}

function apiChannelSelector(channelUrl) {
  const url = new URL(normalizeChannelUrl(channelUrl));
  const segments = url.pathname.split("/").filter(Boolean);
  if (segments[0] === "channel" && /^UC[A-Za-z0-9_-]{20,}$/.test(segments[1] || "")) return { id: segments[1] };
  if ((segments[0] || "").startsWith("@")) return { forHandle: segments[0].slice(1) };
  if (segments[0] === "user" && segments[1]) return { forUsername: segments[1] };
  throw new Error("YouTube Data API supports channel ids, @handles, or /user/ URLs");
}

async function apiJson(endpoint, params, { apiKey, fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== "function") throw new Error("YouTube Data API requires fetch support");
  const query = new URLSearchParams({ ...params, key: apiKey });
  const response = await fetchImpl(`https://www.googleapis.com/youtube/v3/${endpoint}?${query}`, { headers: { accept: "application/json" } });
  let body;
  try { body = await response.json(); } catch { body = {}; }
  if (!response.ok) {
    const reason = body?.error?.errors?.[0]?.reason || body?.error?.status || "api-error";
    const error = new Error(`YouTube Data API ${endpoint} failed with HTTP ${response.status} (${reason})`);
    error.apiReason = reason;
    error.name = response.status === 429 || /quota|rateLimit|userRateLimit/i.test(reason) ? "ProviderDeferError" : "ProviderError";
    throw error;
  }
  return body;
}

export async function fetchChannelVideoIdsDataApi(channelUrl, { apiKey, maxVideos = 100, fetchImpl, sleep = async () => {} } = {}) {
  if (!apiKey) throw new Error("YouTube Data API key is missing");
  const selector = apiChannelSelector(channelUrl);
  const channel = await apiJson("channels", { part: "contentDetails", ...selector }, { apiKey, fetchImpl });
  const uploadsId = channel?.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
  if (!uploadsId) throw new Error("YouTube Data API could not resolve this channel's uploads playlist");
  const ids = [];
  let pageToken = "";
  const limit = Math.max(1, Math.min(1000, Math.floor(Number(maxVideos) || 100)));
  do {
    const params = { part: "contentDetails", playlistId: uploadsId, maxResults: String(Math.min(50, limit - ids.length)) };
    if (pageToken) params.pageToken = pageToken;
    const page = await apiJson("playlistItems", params, { apiKey, fetchImpl });
    for (const item of page.items || []) {
      const id = String(item?.contentDetails?.videoId || "");
      if (VIDEO_ID.test(id)) ids.push(id);
      if (ids.length >= limit) break;
    }
    pageToken = ids.length >= limit ? "" : String(page.nextPageToken || "");
    if (pageToken) await sleep(1000);
  } while (pageToken);
  return [...new Set(ids)];
}

export async function fetchVideoCommentsDataApi(videoId, { apiKey, maxComments = 100, fetchImpl, sleep = async () => {} } = {}) {
  if (!VIDEO_ID.test(String(videoId))) throw new Error("video id is invalid");
  if (!apiKey) throw new Error("YouTube Data API key is missing");
  const limit = Math.max(1, Math.min(500, Math.floor(Number(maxComments) || 100)));
  const rows = [];
  let pageToken = "";
  do {
    const params = { part: "snippet", videoId, order: "relevance", textFormat: "plainText", maxResults: String(Math.min(100, limit - rows.length)) };
    if (pageToken) params.pageToken = pageToken;
    const page = await apiJson("commentThreads", params, { apiKey, fetchImpl });
    for (const item of page.items || []) {
      const comment = item?.snippet?.topLevelComment?.snippet;
      if (comment) rows.push({ text: comment.textDisplay ?? comment.textOriginal ?? "", likes: comment.likeCount ?? 0, video_id: videoId });
      if (rows.length >= limit) break;
    }
    pageToken = rows.length >= limit ? "" : String(page.nextPageToken || "");
    if (pageToken) await sleep(1000);
  } while (pageToken);
  return normalizeCommentRows(rows, { videoId, maxComments: limit });
}

export async function collectChannelComments({ channelUrl, maxVideos = 100, maxComments = 100, apiKey = "", root = process.cwd(), env = process.env, fetchImpl = globalThis.fetch, spawnSyncImpl = nodeSpawnSync, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  const canonicalUrl = normalizeChannelUrl(channelUrl);
  const provider = apiKey ? "youtube-data-api" : "yt-dlp";
  let videoIds;
  if (apiKey) {
    videoIds = await fetchChannelVideoIdsDataApi(canonicalUrl, { apiKey, maxVideos, fetchImpl, sleep });
  } else {
    const url = `${canonicalUrl.replace(/\/+$/, "")}/videos`;
    const args = ["--ignore-config", "--no-cache-dir", "--quiet", "--no-warnings", "--skip-download", "--flat-playlist", "--retries", "0", "--extractor-retries", "0", "--dump-single-json", "--playlist-end", String(Math.max(1, Math.min(1000, Math.floor(Number(maxVideos) || 100)))), url];
    const playlist = runYtDlp(args, { root, env, spawnSyncImpl });
    videoIds = [...new Set((playlist.entries || []).map(row => String(row.id || "")).filter(id => VIDEO_ID.test(id)))];
  }
  const comments = [];
  const unavailableVideoIds = [];
  for (let index = 0; index < videoIds.length; index += 1) {
    const videoId = videoIds[index];
    try {
      const rows = apiKey
        ? await fetchVideoCommentsDataApi(videoId, { apiKey, maxComments, fetchImpl, sleep })
        : fetchVideoCommentsYtDlp(videoId, { root, env, spawnSyncImpl, maxComments });
      comments.push(...rows);
    } catch (error) {
      if (error.apiReason && /commentsDisabled/i.test(error.apiReason)) unavailableVideoIds.push(videoId);
      else if (/comments (?:are )?disabled|commenting is turned off|no comments are available/i.test(String(error?.message || error))) unavailableVideoIds.push(videoId);
      else throw error;
    }
    if (index + 1 < videoIds.length) await sleep(1000);
  }
  return { provider, channelUrl: canonicalUrl, videoIds, unavailableVideoIds, comments: normalizeCommentRows(comments, { maxComments: comments.length || 0 }), commentCount: comments.length };
}
