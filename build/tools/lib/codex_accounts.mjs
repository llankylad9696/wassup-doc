import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const routingPath = new URL("../../config/llm_routing.json", import.meta.url);

export function codexAccounts() {
  const accounts = JSON.parse(fs.readFileSync(routingPath, "utf8")).codexAccounts;
  if (!Array.isArray(accounts) || !accounts.length || accounts[0]?.id !== "codex-a" || accounts[0]?.home !== ".codex" ||
      accounts.some(row => !row || !/^codex-[a-z0-9]+$/.test(row.id) || !/^\.codex(?:-[a-z0-9]+)?$/.test(row.home)) ||
      new Set(accounts.map(row => row.id)).size !== accounts.length ||
      new Set(accounts.map(row => row.home)).size !== accounts.length) {
    throw new Error("Codex account registry is missing or malformed");
  }
  return accounts;
}

export function codexAccountIds() { return codexAccounts().map(row => row.id); }
export function isCodexAccount(accountId) { return codexAccountIds().includes(accountId); }
export function codexAccountHome(accountId, {homeDir = os.homedir()} = {}) {
  const entry = codexAccounts().find(row => row.id === accountId);
  if (!entry) throw new Error("unknown Codex account");
  return path.resolve(homeDir, entry.home);
}
export function codexCooldownMarker(root, accountId, {homeDir = os.homedir()} = {}) {
  const accounts = codexAccounts();
  const entry = accounts.find(row => row.id === accountId);
  if (!entry) throw new Error("unknown Codex account");
  const base = path.join(root, ".tmp", "codex_quota_exhausted_until");
  return entry.id === accounts[0].id ? base : `${base}.${codexAccountHome(accountId, {homeDir}).replace(/[^a-z0-9]/gi, "_")}`;
}

// Cooldown markers are written by plan/tools/lane.sh. Older markers hold GNU `date` output ("Mon Oct 12 16:00:00 SAST 2026"), whose
// zone abbreviation Date.parse rejects; that made one stale marker block every Luna call (2026-10-12). Accept ISO and that form (local time).
export function parseCooldownMarker(text) {
  const raw = String(text || "").trim(), direct = Date.parse(raw);
  if (Number.isFinite(direct)) return direct;
  const gnu = /^[A-Z][a-z]{2} ([A-Z][a-z]{2}) +(\d{1,2}) (\d{2}):(\d{2}):(\d{2}) [A-Z]{2,5} (\d{4})$/.exec(raw);
  if (!gnu) return NaN;
  const month = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"].indexOf(gnu[1]);
  return month < 0 ? NaN : new Date(Number(gnu[6]), month, Number(gnu[2]), Number(gnu[3]), Number(gnu[4]), Number(gnu[5])).getTime();
}
