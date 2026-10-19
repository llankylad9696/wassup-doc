import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const stableValue = value => Array.isArray(value) ? value.map(stableValue) : value && typeof value === "object"
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stableValue(value[key])])) : value;
const stableJson = value => JSON.stringify(stableValue(value));
const digest = value => crypto.createHash("sha256").update(stableJson(value)).digest("hex");

function fileFor(root, channelId) {
  const channel = String(channelId || "").trim().toLowerCase();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(channel)) throw new TypeError("episode signature channelId must be a channel slug");
  if (typeof root !== "string" || !root.trim()) throw new TypeError("episode signature root is required");
  const base = path.resolve(root), file = path.resolve(base, "research", channel, "episode_signatures.jsonl");
  if (!file.startsWith(`${base}${path.sep}`)) throw new TypeError("episode signature path escapes the project root");
  return file;
}

function readRows(file) {
  if (!fs.existsSync(file)) return [];
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("episode signature ledger is not a regular file");
  return fs.readFileSync(file, "utf8").split(/\r?\n/u).filter(Boolean).map((line, index) => {
    let row;
    try { row = JSON.parse(line); } catch { throw new Error(`malformed episode signature row ${index + 1}`); }
    const {eventHash, ...body} = row || {};
    if (row?.schemaVersion !== 1 || typeof row.episodeId !== "string" || !row.episodeId || typeof row.runId !== "string" || !row.runId ||
        !row.signature || typeof row.signature !== "object" || Array.isArray(row.signature) || !/^[a-f0-9]{64}$/.test(eventHash || "") || digest(body) !== eventHash) {
      throw new Error(`invalid or changed episode signature row ${index + 1}`);
    }
    return row;
  });
}

/** Read the newest hash-verified signatures for one channel in append order. */
export function readEpisodeSignatures({root, channelId, limit = Number.MAX_SAFE_INTEGER} = {}) {
  if (!Number.isInteger(limit) || limit < 0) throw new TypeError("episode signature limit must be a non-negative integer");
  const rows = readRows(fileFor(root, channelId));
  return (limit === 0 ? [] : rows.slice(-limit)).map(({eventHash: _eventHash, schemaVersion: _schemaVersion, ...row}) => row);
}

/** Append a delivered P12 signature once for each episode/run identity. */
export function appendEpisodeSignature({root, channelId, episodeId, runId, signature} = {}) {
  if (typeof episodeId !== "string" || !episodeId.trim() || typeof runId !== "string" || !runId.trim() ||
      !signature || typeof signature !== "object" || Array.isArray(signature)) throw new TypeError("episode signature append requires episodeId, runId, and a signature object");
  const file = fileFor(root, channelId), prior = readRows(file), existing = prior.find(row => row.episodeId === episodeId && row.runId === runId);
  if (existing) {
    if (stableJson(existing.signature) !== stableJson(signature)) throw new Error(`episode signature identity already exists with different content: ${episodeId}/${runId}`);
    return 0;
  }
  const body = {schemaVersion: 1, episodeId, runId, signature: structuredClone(signature)};
  const row = {...body, eventHash: digest(body)};
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.appendFileSync(file, `${JSON.stringify(row)}\n`, {encoding: "utf8", flag: "a"});
  return 1;
}
