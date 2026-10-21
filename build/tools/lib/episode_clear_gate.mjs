import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const digest = value => crypto.createHash("sha256").update(value).digest("hex");
const digestFile=file=>{const hash=crypto.createHash("sha256"),fd=fs.openSync(file,"r"),buffer=Buffer.allocUnsafe(1024*1024);try{for(;;){const bytes=fs.readSync(fd,buffer,0,buffer.length,null);if(!bytes)break;hash.update(buffer.subarray(0,bytes));}}finally{fs.closeSync(fd);}return hash.digest("hex");};
export const clearRecordPath = episode => `build/runtime/episode_clear/${episode}.json`;
function containedNoLinks(root, relative) {
  const base=path.resolve(root),absolute=path.resolve(base,relative);
  if(absolute===base||!absolute.startsWith(`${base}${path.sep}`))throw new Error(`unsafe episode clear path: ${relative}`);
  let cursor=base;
  for(const part of path.relative(base,absolute).split(path.sep)){
    cursor=path.join(cursor,part);
    try{if(fs.lstatSync(cursor).isSymbolicLink())throw new Error(`unsafe episode clear link: ${cursor}`);}
    catch(error){if(error.code!=="ENOENT")throw error;}
  }
  return absolute;
}

export function episodeClearKeepPaths(root, episode) {
  if (!/^EP\d{3}$/.test(episode || "")) throw new TypeError("episode must be EP###");
  const relatives = [
    `videos/${episode}/${episode}_FINAL.mp4`, `videos/${episode}/YOUTUBE.md`,
    `videos/${episode}/chapters.json`, `videos/${episode}/youtube_metadata.json`,
    `videos/${episode}/metadata.json`, `videos/${episode}/project_close.json`,
    `videos/${episode}/rights/rights_packet.json`, `videos/${episode}/thumbnails/package.json`, "build/delivery_complete.json",
    "build/delivery_verification.json", "build/youtube_meta_pass.json",
    "build/project_close.json", `build/retention/receipts/${episode}.json`,
    clearRecordPath(episode), retireRecordPath(episode),
  ];
  const packageFile = path.resolve(root, `videos/${episode}/thumbnails/package.json`);
  if (fs.existsSync(packageFile)) {
    const doc = JSON.parse(fs.readFileSync(packageFile, "utf8"));
    if (doc.episode !== episode || !Array.isArray(doc.thumbnails)) throw new Error("thumbnail package is malformed for clear");
    for (const row of doc.thumbnails) if (typeof row.path === "string") relatives.push(row.path);
  }
  const base = path.resolve(root);
  return [...new Set(relatives)].filter(relative => {
    const absolute = containedNoLinks(base, relative);
    return relative === clearRecordPath(episode) || fs.existsSync(absolute);
  });
}

/** Reset's contained, link-safe deletion primitive. A kept descendant splits a directory sweep. */
export function removeEpisodeTarget({root, target, keepPaths, dryRun, reason, removed}) {
  const base = path.resolve(root), value = path.resolve(target);
  if (value === base || !value.startsWith(`${base}${path.sep}`)) throw new Error(`unsafe reset target: ${target}`);
  let stat;
  try { stat = fs.lstatSync(value); } catch (error) { if (error.code === "ENOENT") return; throw error; }
  let cursor = base;
  for (const part of path.relative(base, value).split(path.sep)) {
    cursor = path.join(cursor, part);
    if (fs.lstatSync(cursor).isSymbolicLink()) throw new Error(`unsafe reset link: ${cursor}`);
  }
  const kept = new Set(keepPaths.map(relative => path.resolve(base, relative)));
  if (kept.has(value)) return;
  if (stat.isDirectory() && [...kept].some(file => file.startsWith(`${value}${path.sep}`))) {
    for (const child of fs.readdirSync(value)) removeEpisodeTarget({root: base, target: path.join(value, child), keepPaths, dryRun, reason, removed});
    return;
  }
  removed.push({path: path.relative(base, value), reason, bytes: stat.isFile() ? stat.size : 0});
  if (!dryRun) fs.rmSync(value, {recursive: true, force: true});
}

export function clearAuthorization({root = process.cwd(), episode} = {}) {
  if (!/^EP\d{3}$/.test(episode || "")) throw new TypeError("episode clear requires EP### identity");
  const base = path.resolve(root), relative = clearRecordPath(episode), file = containedNoLinks(base, relative);
  const final = containedNoLinks(base, `videos/${episode}/${episode}_FINAL.mp4`);
  let record;
  try {
    if (!fs.lstatSync(file).isFile() || fs.lstatSync(file).isSymbolicLink()) throw new Error("unsafe record");
    record = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch { return {authorized: false, code: "NOT_AUTHORIZED", reason: `missing or invalid ${relative}`}; }
  if (record.schemaVersion !== 1 || record.episode !== episode || typeof record.statement !== "string" ||
      !/\bsafe to clear\b/i.test(record.statement) || digest(record.statement) !== record.statementSha256 ||
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/.test(record.confirmedAt || "") ||
      !/^[a-f0-9]{64}$/.test(record.finalVideoSha256 || ""))
    return {authorized: false, code: "NOT_AUTHORIZED", reason: "clear record identity or statement is invalid"};
  try {
    if (!fs.lstatSync(final).isFile() || fs.lstatSync(final).isSymbolicLink() || digestFile(final) !== record.finalVideoSha256)
      throw new Error("final video differs from confirmation");
  } catch { return {authorized: false, code: "NOT_AUTHORIZED", reason: "final video missing or changed"}; }
  return {authorized: true, record};
}

export function requireClearAuthorization(options) {
  const result = clearAuthorization(options);
  if (!result.authorized) throw Object.assign(new Error(`NOT_AUTHORIZED: ${result.reason}`), {code: "NOT_AUTHORIZED"});
  return result.record;
}

export function writeClearAuthorization({root = process.cwd(), episode, statement} = {}) {
  if (typeof statement !== "string" || !/\bsafe to clear\b/i.test(statement) || !statement.trim())
    throw Object.assign(new Error("NOT_AUTHORIZED: verbatim user statement must say safe to clear"), {code: "NOT_AUTHORIZED"});
  if (!/^EP\d{3}$/.test(episode || "")) throw new TypeError("episode must be EP###");
  const base = path.resolve(root), final = containedNoLinks(base, `videos/${episode}/${episode}_FINAL.mp4`);
  if (!fs.lstatSync(final).isFile() || fs.lstatSync(final).isSymbolicLink()) throw new Error("clear requires a regular final video");
  const record = {schemaVersion: 1, episode, statement, statementSha256: digest(statement), finalVideoSha256: digestFile(final), confirmedAt: new Date().toISOString()};
  const file = containedNoLinks(base, clearRecordPath(episode));
  fs.mkdirSync(path.dirname(file), {recursive: true});
  if (fs.existsSync(file)) {
    const existing = clearAuthorization({root: base, episode});
    if (!existing.authorized || existing.record.statementSha256 !== record.statementSha256)
      throw Object.assign(new Error("NOT_AUTHORIZED: existing clear record differs from the supplied statement or final video"), {code: "NOT_AUTHORIZED"});
    return existing.record;
  }
  fs.writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`, {flag: "wx"});
  return record;
}

// Retiring an UNDELIVERED episode (an abandoned attempt the user restarts from the beginning): the same verbatim "safe to clear"
// statement, but there is no final video to bind, so the record is single-use and short-lived instead. It authorises only
// reset_episode, only while no final video and no delivery completion exist for the episode, only within RETIRE_RECORD_TTL_MS
// of the statement, and episode_clear consumes it right after the reset so it can never authorise deleting later work.
export const retireRecordPath = episode => `build/runtime/episode_clear/${episode}.retire.json`;
export const RETIRE_RECORD_TTL_MS = 60 * 60 * 1000;

function episodeDelivered(base, episode) {
  const final = containedNoLinks(base, `videos/${episode}/${episode}_FINAL.mp4`);
  if (fs.existsSync(final)) return "a final video exists";
  const completionFile = containedNoLinks(base, "build/delivery_complete.json");
  if (fs.existsSync(completionFile)) {
    let completion = null;
    try { completion = JSON.parse(fs.readFileSync(completionFile, "utf8")); } catch { return "delivery completion is unreadable"; }
    if (String(completion?.episode || "").toUpperCase() === episode) return "the episode has a delivery completion record";
  }
  return null;
}

export function writeRetireAuthorization({root = process.cwd(), episode, statement, now = Date.now()} = {}) {
  if (typeof statement !== "string" || !/\bsafe to clear\b/i.test(statement) || !statement.trim())
    throw Object.assign(new Error("NOT_AUTHORIZED: verbatim user statement must say safe to clear"), {code: "NOT_AUTHORIZED"});
  if (!/^EP\d{3}$/.test(episode || "")) throw new TypeError("episode must be EP###");
  const base = path.resolve(root), delivered = episodeDelivered(base, episode);
  if (delivered) throw Object.assign(new Error(`NOT_AUTHORIZED: ${episode} cannot be retired as undelivered: ${delivered}; use the delivered clear`), {code: "NOT_AUTHORIZED"});
  const file = containedNoLinks(base, retireRecordPath(episode));
  if (fs.existsSync(file)) throw Object.assign(new Error(`NOT_AUTHORIZED: an unconsumed retire record already exists: ${retireRecordPath(episode)}`), {code: "NOT_AUTHORIZED"});
  const record = {schemaVersion: 1, kind: "undelivered-retire", episode, statement, statementSha256: digest(statement), finalVideoSha256: null, confirmedAt: new Date(now).toISOString()};
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`, {flag: "wx"});
  return record;
}

export function retireAuthorization({root = process.cwd(), episode, now = Date.now()} = {}) {
  if (!/^EP\d{3}$/.test(episode || "")) throw new TypeError("episode retire requires EP### identity");
  const base = path.resolve(root), relative = retireRecordPath(episode), file = containedNoLinks(base, relative);
  let record;
  try {
    if (!fs.lstatSync(file).isFile() || fs.lstatSync(file).isSymbolicLink()) throw new Error("unsafe record");
    record = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch { return {authorized: false, code: "NOT_AUTHORIZED", reason: `missing or invalid ${relative}`}; }
  const confirmedMs = Date.parse(record?.confirmedAt || "");
  if (record?.schemaVersion !== 1 || record.kind !== "undelivered-retire" || record.episode !== episode || typeof record.statement !== "string" ||
      !/\bsafe to clear\b/i.test(record.statement) || digest(record.statement) !== record.statementSha256 || record.finalVideoSha256 !== null || !Number.isFinite(confirmedMs))
    return {authorized: false, code: "NOT_AUTHORIZED", reason: "retire record identity or statement is invalid"};
  if (now - confirmedMs < 0 || now - confirmedMs > RETIRE_RECORD_TTL_MS) return {authorized: false, code: "NOT_AUTHORIZED", reason: "retire record has expired"};
  const delivered = episodeDelivered(base, episode);
  if (delivered) return {authorized: false, code: "NOT_AUTHORIZED", reason: `episode is no longer undelivered: ${delivered}`};
  return {authorized: true, record};
}

/** reset_episode only: a delivered clear record, or a fresh unconsumed undelivered-retire record. */
export function requireResetAuthorization(options) {
  const clear = clearAuthorization(options);
  if (clear.authorized) return clear.record;
  const retire = retireAuthorization(options);
  if (retire.authorized) return retire.record;
  throw Object.assign(new Error(`NOT_AUTHORIZED: ${clear.reason}; ${retire.reason}`), {code: "NOT_AUTHORIZED"});
}

/** Rename the retire record out of the authorising path after the reset (kept as an audit record). */
export function consumeRetireAuthorization({root = process.cwd(), episode, now = Date.now()} = {}) {
  const base = path.resolve(root), file = containedNoLinks(base, retireRecordPath(episode));
  const consumed = containedNoLinks(base, `build/runtime/episode_clear/${episode}.retire.consumed-${new Date(now).toISOString().replace(/[:.]/g, "-")}.json`);
  fs.renameSync(file, consumed);
  return path.relative(base, consumed).replaceAll("\\", "/");
}
