// Cross-project media review knowledge ledger.
//
// The first implementation stored a 15 MB JSON object inside each checkout. Every lookup parsed
// the whole file and every verdict/reuse counter rewrote it. At the current 4,256 rows that adds
// more than a minute of pure JSON parsing to a large S15 run and turns a fresh review batch into
// gigabytes of logical rewriting. It also prevents two projects from sharing review knowledge.
//
// SQLite is metadata-only: no media bytes, previews, base64, credentials, or signed download URLs
// enter this database. The legacy JSON is imported transactionally and then left untouched for
// rollback/audit. Legacy rows lack the exact prompt+payload identity required across channels, so
// every imported row is historical-only; fresh exact reviews heal useful entries into schema 2.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

let DatabaseSync;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}

const RUBRIC_VERSION = 4;
const DB_SCHEMA_VERSION = 2;
const MODULE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const connections = new Map();
const pendingReuse = new Map();
const pendingReuseTotals = new Map();
const REUSE_FLUSH_THRESHOLD = 64;
let sqliteUnavailableReported = false;

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function normalizedList(list) {
  return [...new Set((Array.isArray(list) ? list : [])
    .map((value) => String(value).trim().toLowerCase()).filter(Boolean))].sort();
}

function requiredDuration(record) {
  const duration = Number(record?.timelineEndSec) - Number(record?.timelineStartSec);
  return Number.isFinite(duration) && duration > 0 ? Number(duration.toFixed(3)) : null;
}

// New rows bind every beat property that can change the meaning or usability of a visual verdict.
// This is intentionally stricter than the legacy signature. More misses are safe; replaying a
// judgement onto a materially different action/duration/context is not.
export function intentSignature(record) {
  return sha256(JSON.stringify({
    signatureVersion: 2,
    rubricVersion: RUBRIC_VERSION,
    mediaType: String(record?.mediaType || "").trim().toLowerCase(),
    mustShow: normalizedList(record?.mustShow),
    mustAvoid: normalizedList(record?.mustAvoid),
    actionMode: String(record?.actionRequirement?.mode || "").trim().toLowerCase() || null,
    requiredDurationSec: requiredDuration(record),
    reviewTier: String(record?.reviewTier || "strict").trim().toLowerCase(),
    productionClass: String(record?.productionClass || "").trim().toLowerCase() || null,
    intendedUse: String(record?.intendedUse || "").trim().toLowerCase() || null,
  }));
}

function legacyIntentSignature(record) {
  return sha256(JSON.stringify({
    rubricVersion: RUBRIC_VERSION,
    mediaType: String(record?.mediaType || "").trim().toLowerCase(),
    mustShow: normalizedList(record?.mustShow),
    mustAvoid: normalizedList(record?.mustAvoid),
  }));
}

function ledgerKey({ provider, providerId, contentSha256, signature }) {
  const identity = contentSha256
    ? `id:${provider}:${providerId || ""}|sha:${contentSha256}`
    : `id:${provider}:${providerId}`;
  return sha256(`${identity}|${signature}`);
}

function legacyLedgerPath(root) {
  return path.join(root, "assets", "history", "media_review_ledger.json");
}

export function ledgerPath(root = process.cwd()) {
  const explicit = String(process.env.WASSUP_DOC_DATA_DIR || "").trim();
  if (explicit) return path.resolve(explicit, "media-knowledge", "ledger.sqlite3");

  // Unit/fixture roots must never touch the user's real cross-project store. Production tools run
  // with cwd === root; tests pass an isolated root and therefore get an isolated database.
  if (path.resolve(root) !== MODULE_ROOT && path.resolve(root) !== path.resolve(process.cwd())) {
    return path.join(root, "assets", "history", "media_review_ledger.sqlite3");
  }

  const base = String(process.env.LOCALAPPDATA || process.env.APPDATA || "").trim()
    || path.join(os.homedir(), ".wassup-doc");
  return path.join(base, "WassupDoc", "media-knowledge", "ledger.sqlite3");
}

function schemaSql() {
  return `
    CREATE TABLE IF NOT EXISTS reviews (
      ledger_key TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      provider_id TEXT,
      content_sha256 TEXT,
      signature TEXT NOT NULL,
      media_type TEXT,
      verdict_json TEXT NOT NULL,
      authored_by_json TEXT,
      review_eligible INTEGER NOT NULL DEFAULT 0 CHECK(review_eligible IN (0,1)),
      first_recorded_at TEXT NOT NULL,
      last_recorded_at TEXT NOT NULL,
      episode_ids_json TEXT NOT NULL DEFAULT '[]',
      reuse_count INTEGER NOT NULL DEFAULT 0,
      last_reused_at TEXT,
      legacy INTEGER NOT NULL DEFAULT 0 CHECK(legacy IN (0,1))
    );
    CREATE INDEX IF NOT EXISTS reviews_lookup
      ON reviews(provider, provider_id, content_sha256, signature, review_eligible);
    CREATE TABLE IF NOT EXISTS imports (
      source_sha256 TEXT PRIMARY KEY,
      source_path TEXT NOT NULL,
      source_rows INTEGER NOT NULL,
      eligible_rows INTEGER NOT NULL,
      rejected_rows INTEGER NOT NULL DEFAULT 0,
      imported_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS metadata (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );`;
}

function createSchema(db) {
  // Read before any write-capable pragma. An older checkout must not reset or otherwise touch a
  // newer shared store merely by opening it.
  let version=Number(db.prepare("PRAGMA user_version").get()?.user_version||0);
  if(version>DB_SCHEMA_VERSION)throw new Error(`media knowledge schema ${version} is newer than this engine supports (${DB_SCHEMA_VERSION}); database was left unchanged`);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
  `);
  if(version===0){
    immediateTransaction(db,()=>{db.exec(schemaSql());db.exec(`PRAGMA user_version = ${DB_SCHEMA_VERSION}`);});
    version=DB_SCHEMA_VERSION;
  }else if(version===1){
    immediateTransaction(db,()=>{
      const columns=new Set(db.prepare("PRAGMA table_info(imports)").all().map(column=>column.name));
      if(!columns.has("rejected_rows"))db.exec("ALTER TABLE imports ADD COLUMN rejected_rows INTEGER NOT NULL DEFAULT 0");
      // The v1 preview briefly made context-poor legacy rows reusable. Schema 2 permanently
      // demotes them before any lookup can occur.
      db.exec("UPDATE reviews SET review_eligible = 0 WHERE legacy = 1");
      db.exec(`PRAGMA user_version = ${DB_SCHEMA_VERSION}`);
    });
    version=DB_SCHEMA_VERSION;
  }else{
    db.exec(schemaSql());
  }
  if (version !== DB_SCHEMA_VERSION) throw new Error(`unsupported media knowledge schema ${version}; expected ${DB_SCHEMA_VERSION}`);
}

function parseJson(value, fallback = null) {
  try { return JSON.parse(value); } catch { return fallback; }
}

function busyOrLocked(error) {
  return /SQLITE_(BUSY|LOCKED)|database is (locked|busy)/i.test(`${error?.code || ""} ${error?.message || ""}`);
}

function waitMs(milliseconds) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}

function retryBusy(operation, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  let attempt = 0;
  for (;;) {
    try {
      return operation();
    } catch (error) {
      if (!busyOrLocked(error) || Date.now() >= deadline) throw error;
      attempt += 1;
      waitMs(Math.min(25 * attempt, 250));
    }
  }
}

function immediateTransaction(db, operation) {
  const deadline = Date.now() + 10_000;
  let attempt = 0;
  for (;;) {
    try {
      db.exec("BEGIN IMMEDIATE");
      const value = operation();
      db.exec("COMMIT");
      return value;
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch { /* the transaction may not have begun */ }
      if (!busyOrLocked(error) || Date.now() >= deadline) throw error;
      attempt += 1;
      waitMs(Math.min(25 * attempt, 250));
    }
  }
}

function importLegacy(db, root) {
  const source = legacyLedgerPath(root);
  if (!fs.existsSync(source)) return;
  const bytes = fs.readFileSync(source);
  const sourceSha = sha256(bytes);
  const doc = parseJson(bytes.toString("utf8"));
  if (!doc || typeof doc !== "object" || !doc.entries || typeof doc.entries !== "object") return;
  const entries = Object.entries(doc.entries);
  const insert = db.prepare(`
    INSERT OR IGNORE INTO reviews (
      ledger_key, provider, provider_id, content_sha256, signature, media_type,
      verdict_json, authored_by_json, review_eligible, first_recorded_at,
      last_recorded_at, episode_ids_json, reuse_count, last_reused_at, legacy
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `);
  const recordImport = db.prepare(`
    INSERT INTO imports (source_sha256, source_path, source_rows, eligible_rows, rejected_rows, imported_at)
    VALUES (?, ?, ?, 0, ?, ?)
  `);
  const now = new Date().toISOString();
  immediateTransaction(db, () => {
    // Two projects can first-open the same shared DB simultaneously. Recheck under the write lock;
    // only the winner imports and the loser observes its receipt without a UNIQUE failure.
    if(db.prepare("SELECT 1 AS present FROM imports WHERE source_sha256 = ?").get(sourceSha)?.present)return;
    let rejected=0;
    for (const [key, entry] of entries) {
      const provider=String(entry?.provider||""),providerId=entry?.providerId==null?null:String(entry.providerId),contentSha256=entry?.contentSha256||null,signature=entry?.signature||"";
      const structurallyValid=/^[a-f0-9]{64}$/i.test(key)&&/^[a-f0-9]{64}$/i.test(signature)&&(!contentSha256||/^[a-f0-9]{64}$/i.test(contentSha256))&&provider&&Boolean(providerId||contentSha256);
      const bothIdentity=contentSha256?`id:${provider}:${providerId||""}|sha:${contentSha256}`:`id:${provider}:${providerId}`;
      const originalIdentity=providerId?`id:${provider}:${providerId}`:`sha:${contentSha256}`;
      const keyValid=structurallyValid&&(sha256(`${bothIdentity}|${signature}`)===key||sha256(`${originalIdentity}|${signature}`)===key);
      if(!keyValid){rejected+=1;continue;}
      insert.run(
        key, provider, providerId, contentSha256, signature, entry?.mediaType || null,
        JSON.stringify(entry?.verdict ?? null), entry?.authoredBy ? JSON.stringify(entry.authoredBy) : null,
        0, entry?.firstRecordedAt || now, entry?.lastRecordedAt || now,
        JSON.stringify(Array.isArray(entry?.episodeIds) ? entry.episodeIds : []), Number(entry?.reuseCount || 0),
        entry?.lastReusedAt || null,
      );
    }
    recordImport.run(sourceSha,path.resolve(source),entries.length,rejected,now);
  });
}

function openLedger(root) {
  if (!DatabaseSync) {
    if (!sqliteUnavailableReported) {
      sqliteUnavailableReported = true;
      console.warn("MEDIA KNOWLEDGE LEDGER DEGRADED: this Node runtime has no node:sqlite support; falling through to fresh review");
    }
    return null;
  }
  const file = ledgerPath(root);
  if (connections.has(file)) return connections.get(file);
  let db=null;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    db = new DatabaseSync(file);
    retryBusy(() => {
      createSchema(db);
      importLegacy(db, root);
    });
    connections.set(file, db);
    return db;
  } catch (error) {
    try{db?.close();}catch{/* preserve the original open/schema failure */}
    // Corruption/unavailable storage is a cache miss, never permission to delete or replace the DB.
    // Fresh independent review remains the safe fallback.
    console.warn(`MEDIA KNOWLEDGE LEDGER DEGRADED: ${error.message}; falling through to fresh review`);
    return null;
  }
}

function rowToEntry(row) {
  if (!row || Number(row.review_eligible) !== 1) return null;
  const authoredBy = parseJson(row.authored_by_json);
  if (!authoredBy?.model) return null;
  return {
    provider: row.provider,
    providerId: row.provider_id,
    contentSha256: row.content_sha256,
    reviewInputSha256: row.signature,
    mediaType: row.media_type,
    verdict: parseJson(row.verdict_json),
    authoredBy,
    firstRecordedAt: row.first_recorded_at,
    lastRecordedAt: row.last_recorded_at,
    episodeIds: parseJson(row.episode_ids_json, []),
    reuseCount: Number(row.reuse_count || 0),
    lastReusedAt: row.last_reused_at || null,
    ledgerKey: row.ledger_key,
    legacy: Number(row.legacy) === 1,
  };
}

export function lookupLedgerVerdict(root, { provider, providerId, contentSha256, reviewInputSha256 }) {
  if (!provider || (!providerId && !contentSha256) || !/^[a-f0-9]{64}$/i.test(String(contentSha256||"")) || !/^[a-f0-9]{64}$/i.test(String(reviewInputSha256||""))) return null;
  const db = openLedger(root);
  if (!db) return null;
  try {
    const key = ledgerKey({ provider, providerId, contentSha256, signature:reviewInputSha256 });
    const statement = db.prepare("SELECT * FROM reviews WHERE ledger_key = ? AND review_eligible = 1");
    return rowToEntry(statement.get(key));
  } catch {
    return null;
  }
}

// Recovery-only compatibility lookup for a reviewer orchestration change. The exact normal
// lookup remains keyed by reviewInputSha256 (which includes the contract); this path is narrower:
// it requires the same provider identity, exact reviewed bytes, and the exact prompt hash that
// was sent to the model. A routing/checkpoint refactor can therefore recover an already-authored
// verdict without retransmitting media, while a changed prompt still misses safely. Callers must
// opt in explicitly and use it only for a current-batch, ledger-only migration.
export function lookupLedgerVerdictByPrompt(root, {
  provider, providerId, contentSha256, promptSha256, mediaType,
}) {
  if (!provider || (!providerId && !contentSha256) || !/^[a-f0-9]{64}$/i.test(String(contentSha256 || "")) || !/^[a-f0-9]{64}$/i.test(String(promptSha256 || ""))) return null;
  const db = openLedger(root);
  if (!db) return null;
  try {
    const rows = db.prepare(`
      SELECT * FROM reviews
      WHERE provider = ? AND provider_id IS ? AND content_sha256 = ? AND review_eligible = 1
      ORDER BY last_recorded_at DESC
    `).all(String(provider), providerId == null ? null : String(providerId), String(contentSha256));
    for (const row of rows) {
      if (mediaType && row.media_type && String(row.media_type) !== String(mediaType)) continue;
      const authoredBy = parseJson(row.authored_by_json);
      if (String(authoredBy?.promptSha256 || "").toLowerCase() !== String(promptSha256).toLowerCase()) continue;
      const entry = rowToEntry(row);
      if (entry) return entry;
    }
  } catch {
    return null;
  }
  return null;
}

// Return only current, reusable rows for an exact provider/content identity. The caller owns
// contract-specific provenance validation; keeping that policy outside the storage layer avoids
// teaching the ledger about S15 recovery manifests while still preventing legacy promotion.
export function lookupLedgerVerdictsByContent(root, {
  provider, providerId, contentSha256, mediaType,
}) {
  if (!provider || (!providerId && !contentSha256) || !/^[a-f0-9]{64}$/i.test(String(contentSha256 || ""))) return [];
  const db = openLedger(root);
  if (!db) return [];
  try {
    const rows = db.prepare(`
      SELECT * FROM reviews
      WHERE provider = ? AND provider_id IS ? AND content_sha256 = ?
        AND review_eligible = 1 AND legacy = 0
      ORDER BY last_recorded_at DESC
    `).all(String(provider), providerId == null ? null : String(providerId), String(contentSha256));
    return rows
      .filter(row => !mediaType || !row.media_type || String(row.media_type) === String(mediaType))
      .map(rowToEntry)
      .filter(Boolean);
  } catch {
    return [];
  }
}

// A transport-only retry may encounter a producer rebind that changes descriptive candidate
// metadata (query/title) without changing the reviewed bytes or the beat's actual requirements.
// The exact prompt key above must remain the normal cross-channel authority, so this deliberately
// narrower recovery lookup is exposed only for a current-batch transport checkpoint. It requires
// the same provider identity and bytes, the same episode provenance, media type, and verbatim
// mustShow/mustAvoid evidence labels recorded in the prior verdict. It is never used by ordinary
// review/cache paths and cannot promote legacy rows or cross an episode boundary.
export function lookupLedgerVerdictForTransportRecovery(root, {
  provider, providerId, contentSha256, episodeId, mediaType, mustShow = [], mustAvoid = [],
}) {
  if (!provider || (!providerId && !contentSha256) || !/^[a-f0-9]{64}$/i.test(String(contentSha256 || "")) || !episodeId) return null;
  const db = openLedger(root);
  if (!db) return null;
  const sameLabels = (value, expected, field) => {
    if (!Array.isArray(value) || value.length !== expected.length) return false;
    return value.every((row, index) => String(row?.[field] || "") === String(expected[index] || ""));
  };
  try {
    const rows = db.prepare(`
      SELECT * FROM reviews
      WHERE provider = ? AND provider_id IS ? AND content_sha256 = ? AND review_eligible = 1
      ORDER BY last_recorded_at DESC
    `).all(String(provider), providerId == null ? null : String(providerId), String(contentSha256));
    for (const row of rows) {
      if (row.media_type && mediaType && String(row.media_type) !== String(mediaType)) continue;
      const episodes = parseJson(row.episode_ids_json, []);
      if (!Array.isArray(episodes) || !episodes.includes(String(episodeId))) continue;
      const verdict = parseJson(row.verdict_json);
      const selection = verdict?.selection;
      if (!selection || !sameLabels(selection.mustShowEvidence, mustShow, "requirement") || !sameLabels(selection.mustAvoidEvidence, mustAvoid, "exclusion")) continue;
      const entry = rowToEntry(row);
      if (entry) return entry;
    }
  } catch {
    return null;
  }
  return null;
}

export function recordLedgerVerdict(root, { provider, providerId, contentSha256, reviewInputSha256, mediaType, verdict, episodeId, authoredBy }) {
  if (!provider || (!providerId && !contentSha256) || !/^[a-f0-9]{64}$/i.test(String(contentSha256||"")) || !/^[a-f0-9]{64}$/i.test(String(reviewInputSha256||""))) return;
  const db = openLedger(root);
  if (!db) return;
  const key = ledgerKey({ provider, providerId, contentSha256, signature:reviewInputSha256 });
  const now = new Date().toISOString();
  try {
    immediateTransaction(db, () => {
      const prior = db.prepare("SELECT first_recorded_at, episode_ids_json, reuse_count, authored_by_json FROM reviews WHERE ledger_key = ?").get(key);
      const episodes = [...new Set([...(parseJson(prior?.episode_ids_json, []) || []), episodeId].filter(Boolean))];
      const effectiveAuthoredBy = authoredBy || parseJson(prior?.authored_by_json);
      db.prepare(`
        INSERT INTO reviews (
          ledger_key, provider, provider_id, content_sha256, signature, media_type,
          verdict_json, authored_by_json, review_eligible, first_recorded_at,
          last_recorded_at, episode_ids_json, reuse_count, legacy
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
        ON CONFLICT(ledger_key) DO UPDATE SET
          verdict_json=excluded.verdict_json,
          authored_by_json=COALESCE(excluded.authored_by_json, reviews.authored_by_json),
          review_eligible=excluded.review_eligible,
          last_recorded_at=excluded.last_recorded_at,
          episode_ids_json=excluded.episode_ids_json
      `).run(
        key, String(provider), providerId == null ? null : String(providerId), contentSha256 || null,
        reviewInputSha256, mediaType || null, JSON.stringify(verdict ?? null),
        effectiveAuthoredBy ? JSON.stringify(effectiveAuthoredBy) : null, effectiveAuthoredBy?.model ? 1 : 0,
        prior?.first_recorded_at || now, now, JSON.stringify(episodes), Number(prior?.reuse_count || 0),
      );
    });
  } catch (error) {
    console.warn(`MEDIA KNOWLEDGE LEDGER WRITE SKIPPED: ${error.message}; this verdict will require fresh review next time`);
  }
}

export function markLedgerReused(root, ledgerKeyValue) {
  if (!ledgerKeyValue) return;
  const db = openLedger(root);
  if (!db) return;
  const file = ledgerPath(root);
  let entries = pendingReuse.get(file);
  if (!entries) {
    entries = new Map();
    pendingReuse.set(file, entries);
  }
  const prior = entries.get(ledgerKeyValue);
  entries.set(ledgerKeyValue, {
    count: Number(prior?.count || 0) + 1,
    lastReusedAt: new Date().toISOString(),
  });
  pendingReuseTotals.set(file, Number(pendingReuseTotals.get(file) || 0) + 1);
  if (pendingReuseTotals.get(file) >= REUSE_FLUSH_THRESHOLD) flushPendingReuse(file);
}

function flushPendingReuse(file) {
  const entries = pendingReuse.get(file);
  const db = connections.get(file);
  if (!entries?.size || !db) return;
  pendingReuse.delete(file);
  pendingReuseTotals.delete(file);
  try {
    immediateTransaction(db, () => {
      const update = db.prepare(`
        UPDATE reviews
        SET reuse_count = reuse_count + ?, last_reused_at = ?
        WHERE ledger_key = ? AND review_eligible = 1
      `);
      for (const [ledgerKeyValue, entry] of entries) {
        update.run(entry.count, entry.lastReusedAt, ledgerKeyValue);
      }
    });
  } catch {
    const retained = pendingReuse.get(file) || new Map();
    for (const [ledgerKeyValue, entry] of entries) {
      const prior = retained.get(ledgerKeyValue);
      retained.set(ledgerKeyValue, {
        count: Number(prior?.count || 0) + entry.count,
        lastReusedAt: prior?.lastReusedAt || entry.lastReusedAt,
      });
    }
    pendingReuse.set(file, retained);
    let total = 0;
    for (const entry of retained.values()) total += entry.count;
    pendingReuseTotals.set(file, total);
  }
}

export function flushLedgerReuse(root = process.cwd()) {
  const file = ledgerPath(root);
  if (!connections.has(file)) openLedger(root);
  flushPendingReuse(file);
}

export function closeLedger(root = process.cwd()) {
  const file = ledgerPath(root);
  flushPendingReuse(file);
  const db = connections.get(file);
  if (db) {
    try { db.close(); } catch { /* preserve the caller's cleanup path */ }
    connections.delete(file);
  }
  pendingReuse.delete(file);
  pendingReuseTotals.delete(file);
}

export function ledgerStats(root = process.cwd()) {
  const db = openLedger(root);
  if (!db) return { available: false, path: ledgerPath(root) };
  flushLedgerReuse(root);
  const rows = db.prepare(`
    SELECT COUNT(*) AS total,
           SUM(CASE WHEN review_eligible = 1 THEN 1 ELSE 0 END) AS eligible,
           SUM(CASE WHEN legacy = 1 THEN 1 ELSE 0 END) AS legacy,
           SUM(reuse_count) AS reuses
    FROM reviews
  `).get();
  const imports=db.prepare("SELECT COUNT(*) AS sources, COALESCE(SUM(rejected_rows),0) AS rejected FROM imports").get();
  return {
    available: true,
    path: ledgerPath(root),
    total: Number(rows.total || 0),
    eligible: Number(rows.eligible || 0),
    historicalOnly: Number(rows.total || 0) - Number(rows.eligible || 0),
    legacy: Number(rows.legacy || 0),
    reuses: Number(rows.reuses || 0),
    importSources:Number(imports.sources||0),
    rejectedLegacyRows:Number(imports.rejected||0),
  };
}
