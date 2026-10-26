#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

const POLICY = "build/config/platform_compliance_policy.json";
const SNAPSHOTS = "build/config/youtube_policy_snapshots.json";
const RUNTIME_SNAPSHOTS = "build/runtime/maintenance/youtube_policy_snapshots.json";
const ORDERS = "build/runtime/maintenance/youtube_policy_orders.json";
const sha256 = value => `sha256:${crypto.createHash("sha256").update(value).digest("hex")}`;
const day = date => date.toISOString().slice(0, 10);

function readJson(root, relative, fallback = null) {
  try { return JSON.parse(fs.readFileSync(path.join(root, ...relative.split("/")), "utf8")); }
  catch (error) { if (fallback !== null && error.code === "ENOENT") return fallback; throw error; }
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temporary = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, {flag: "wx"});
  fs.renameSync(temporary, file);
}

export const VOLATILE_TOKEN_LINE = /^\d{12,}$/;
// Without a language preference Google serves a locale per request (2026-10-27: the Data API reference flipped Polish -> English,
// a 947-line false "change"). Policy sources are compared in English.
export const POLICY_FETCH_HEADERS = Object.freeze({"user-agent": "WassupDoc-PolicyWatch/1.0", "accept-language": "en-US,en;q=0.9"});

export function normalizePolicyPage(value) {
  const text = String(value || "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg)[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<\/(p|div|section|article|h[1-6]|li|tr|br|blockquote|main|header|footer)\s*>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/&quot;|&#34;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, number) => String.fromCodePoint(Number(number)))
    .replace(/&#x([0-9a-f]+);/gi, (_, number) => String.fromCodePoint(parseInt(number, 16)));
  // 2026-10-27: every Google Help page renders one bare per-request number (e.g. 6263531690988025489), so 15 sources "changed" on
  // every fetch. A policy line is never a lone long number; such lines are dropped before hashing.
  return text.split(/\r?\n/).map(line => line.replace(/\s+/g, " ").trim()).filter(line => line && !VOLATILE_TOKEN_LINE.test(line)).join("\n").normalize("NFKC");
}

function diffLines(previous, current, limit = 80) {
  const before = String(previous || "").split("\n").filter(Boolean), after = String(current || "").split("\n").filter(Boolean);
  const afterSet = new Set(after), beforeSet = new Set(before);
  const removed = before.filter(line => !afterSet.has(line)), added = after.filter(line => !beforeSet.has(line));
  return {removed: removed.slice(0, limit), added: added.slice(0, limit), removedCount: removed.length, addedCount: added.length,
    truncated: removed.length > limit || added.length > limit};
}

function affectedPolicyRows(url) {
  const source = String(url || "").toLowerCase();
  if (source.includes("1311392")) return [
    "build/config/platform_compliance_policy.json:templating",
    "build/config/channel_freshness_policy.json:dimensions",
    "build/schemas/ChannelProfileV3.schema.json:formatMenu",
  ];
  if (source.includes("6162278")) return [
    "build/config/platform_compliance_policy.json:sensitive",
    "build/tools/author_script.mjs:sensitive-topic-standards",
    "P12:advertiser-friendly-readiness",
  ];
  if (source.includes("14328491")) return [
    "build/config/platform_compliance_policy.json:synthetic",
    "P12:synthetic-disclosure",
  ];
  return ["policy-source-set:director-classification-required"];
}

async function pageFor({url, fetchImpl, fixturePages, timeoutMs}) {
  if (fixturePages) {
    if (!Object.hasOwn(fixturePages, url)) throw Object.assign(new Error(`offline policy fixture has no page for ${url}`), {code: "YOUTUBE_POLICY_FIXTURE_MISSING"});
    return String(fixturePages[url]);
  }
  let response;
  try { response = await fetchImpl(url, {method: "GET", headers: {...POLICY_FETCH_HEADERS}, signal: AbortSignal.timeout(timeoutMs)}); }
  catch (error) { throw Object.assign(new Error(`policy page fetch failed for ${url}: ${error.message}`), {code: "YOUTUBE_POLICY_FETCH_FAILED"}); }
  if (!response?.ok) throw Object.assign(new Error(`policy page fetch returned HTTP ${response?.status || "unknown"} for ${url}`), {code: "YOUTUBE_POLICY_FETCH_FAILED"});
  return response.text();
}

/** Fetch the locked policy-source set, persist normalized hash snapshots, and open a review order on changes. */
export async function runYoutubePolicyWatch({root = process.cwd(), now = new Date(), fetchImpl = globalThis.fetch, fixturePages = null, timeoutMs = 15000} = {}) {
  const policy = readJson(root, POLICY);
  const snapshotConfig = readJson(root, SNAPSHOTS);
  const priorState = readJson(root, RUNTIME_SNAPSHOTS, snapshotConfig);
  if (policy?.schemaVersion !== "PlatformCompliancePolicyV1" || !Array.isArray(policy.sources) || !policy.sources.length ||
      snapshotConfig?.schemaVersion !== 1 || !Array.isArray(snapshotConfig.sources) || priorState?.schemaVersion !== 1 || !Array.isArray(priorState.sources))
    throw Object.assign(new Error("YouTube policy watch inputs are malformed"), {code: "YOUTUBE_POLICY_WATCH_INPUT_INVALID"});
  const policyUrls = policy.sources.map(row => row?.url).sort(), snapshotUrls = snapshotConfig.sources.map(row => row?.url).sort();
  if (policyUrls.length !== snapshotUrls.length || policyUrls.some((url, index) => url !== snapshotUrls[index]))
    throw Object.assign(new Error("YouTube policy snapshot sources do not match the locked compliance policy source set"), {code: "YOUTUBE_POLICY_WATCH_INPUT_INVALID"});
  const previousByUrl = new Map(priorState.sources.filter(row => row?.url).map(row => [row.url, row]));
  const checkedAt = now.toISOString(), snapshotDate = day(now), snapshots = [], changes = [];
  for (const source of policy.sources) {
    if (typeof source?.url !== "string" || !/^https:\/\//i.test(source.url))
      throw Object.assign(new Error("YouTube policy source URL is missing or not HTTPS"), {code: "YOUTUBE_POLICY_WATCH_INPUT_INVALID"});
    const page = await pageFor({url: source.url, fetchImpl, fixturePages, timeoutMs});
    const normalizedText = normalizePolicyPage(page);
    if (!normalizedText) throw Object.assign(new Error(`normalized policy page is empty for ${source.url}`), {code: "YOUTUBE_POLICY_PAGE_EMPTY"});
    const contentHash = sha256(normalizedText), previous = previousByUrl.get(source.url);
    const changed = Boolean(previous?.sha256 && previous.sha256 !== contentHash);
    const row = {url: source.url, snapshotDate, checkedAt, sha256: contentHash, status: changed ? "changed" : previous?.sha256 ? "current" : "baseline-established", normalizedText};
    snapshots.push(row);
    if (changed) changes.push({url: source.url, from: {snapshotDate: previous.snapshotDate || null, sha256: previous.sha256},
      to: {snapshotDate, sha256: contentHash}, diff: diffLines(previous.normalizedText, normalizedText)});
  }
  const nextState = {schemaVersion: 1, checkedAt, sources: snapshots};
  writeJsonAtomic(path.join(root, RUNTIME_SNAPSHOTS), nextState);
  let orders = readJson(root, ORDERS, {schemaVersion: 1, checkedAt, orders: []});
  if (orders?.schemaVersion !== 1 || !Array.isArray(orders.orders)) orders = {schemaVersion: 1, checkedAt, orders: []};
  if (changes.length) {
    const orderHash = sha256(JSON.stringify(changes));
    const orderId = `youtube-policy-change-${snapshotDate}-${orderHash.slice(7, 23)}`;
    if (!orders.orders.some(order => order.orderId === orderId)) orders.orders.push({orderId, type: "youtube-policy-change-review", status: "OPEN", openedAt: checkedAt,
      sourceCount: changes.length, changes, affectedPolicyRows: changes.map(change => ({url: change.url, rows: affectedPolicyRows(change.url)})),
      nextAction: "Director reviews the policy-page diff and named affected rows, then decides whether approved compliance rules or checks need an update."});
  }
  orders.checkedAt = checkedAt;
  writeJsonAtomic(path.join(root, ORDERS), orders);
  return {schemaVersion: 1, checkedAt, snapshotDate, status: changes.length ? "CHANGE_DETECTED" : "CURRENT", sourceCount: snapshots.length,
    changedSourceCount: changes.length, snapshotsPath: RUNTIME_SNAPSHOTS, ordersPath: changes.length ? ORDERS : null, changes};
}

async function main(argv) {
  let fixturePages = null;
  const fixtureIndex = argv.indexOf("--offline-fixtures");
  if (fixtureIndex >= 0) {
    const filename = argv[fixtureIndex + 1];
    if (!filename) throw new Error("--offline-fixtures requires a JSON file path");
    fixturePages = JSON.parse(fs.readFileSync(path.resolve(filename), "utf8"));
  }
  const report = await runYoutubePolicyWatch({fixturePages});
  process.stdout.write(`${JSON.stringify({status: report.status, sourceCount: report.sourceCount, changedSourceCount: report.changedSourceCount, ordersPath: report.ordersPath})}\n`);
}

const invoked = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) main(process.argv.slice(2)).catch(error => { process.stderr.write(`${error.code || "YOUTUBE_POLICY_WATCH_FAILED"}: ${error.message}\n`); process.exitCode = 1; });
