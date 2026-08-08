// Cross-episode, cross-run media review ledger (2026-07-29, user-directed): "everytime we do
// fetches we basically 'map' the api's locally so that we know what each media we did pull is...
// even when another project searches it knows to immediately use those candidates as they already
// match perfectly or to skip them because they don't... intelligently checks our own 'media log'
// and compares -- saving on time and quotas". We do not keep the media file itself (episode-scoped
// media is deleted on reset) -- only the review VERDICT, keyed so a future beat with materially the
// SAME requirements against the SAME candidate can reuse it instead of spending a fresh Gemini call.
//
// Storage: assets/history/media_review_ledger.json, alongside history_manifest.json -- outside
// build/ (wiped every reset_episode.mjs run) and not in reset_episode.mjs's manifestRelatives
// prune list, so it is purely additive and survives every reset untouched.
//
// Reuse is intentionally conservative: the lookup key binds provider+providerId (or, as a fallback,
// the artifact's content sha256 -- see ledgerKey) to a normalized signature of the REQUIREMENTS it was
// judged against (mediaType + sorted mustShow + sorted mustAvoid), not just the candidate identity
// alone. The same stock clip can legitimately pass one beat's requirements and fail another's --
// reusing a verdict is only safe when the requirements it was judged against are the same. A beat
// with even slightly different mustShow/mustAvoid text gets a fresh, real review.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export function ledgerPath(root) {
  return path.join(root, "assets", "history", "media_review_ledger.json");
}

function normalizedList(list) {
  return [...new Set((Array.isArray(list) ? list : []).map((s) => String(s).trim().toLowerCase()).filter(Boolean))].sort();
}

// RUBRIC_VERSION (2026-07-30): bump this whenever llm_review_media.mjs's scoring prompt or
// lib/review.mjs's floor/tolerance math changes in a way that would give the SAME candidate a
// DIFFERENT verdict than before -- otherwise every ledger hit silently replays a stale verdict scored
// under the old rubric forever, since mediaType/mustShow/mustAvoid alone don't change when only the
// scoring behavior does. Bumped 1->2 for the tolerant-tier + accurate-semantic-rubric fix (the exact
// fix this comment is protecting): without this bump, all 186 items that failed under the old harsh
// semantic scoring would keep replaying that same "semantic:0" verdict from the ledger forever,
// masking whether the fix actually worked.
// Bumped 2->3 (2026-07-31): llm_review_media.mjs's mustShowEvidence/mustAvoidEvidence writing changed
// to re-zip the model's evidence text onto the real mustShow/mustAvoid arrays by position instead of
// trusting the model's own copy of the requirement/exclusion label -- a genuine schema-shape fix
// (same-scoring candidate, different selection.mustShowEvidence[].requirement string), not a scoring
// change, but the ledger caches the whole selection object, so it needed the same version bump to stop
// replaying pre-fix typo'd requirement text (confirmed live: item03_shot001_stock kept replaying
// "Oroweat White Wheat" from the ledger after the fix landed and a fresh --all rerun, because most of
// its shortlist's OTHER candidates weren't ledger hits, silently masking that the picked winner still
// was one).
// Bumped 3->4 (2026-08-05, P4 audit fix): llm_review_media.mjs's scoring prompt used to anchor a
// scale for "semantic" only -- the other five scorecard dimensions (action/tone/audienceFit/
// editability/quality, 70% of the composite weight) were bare field names with no defined scale,
// confirmed as the cause of both failure modes seen in production: near-total rejection under one
// prompt revision and an inert all-strict/all-8+ distribution under another. All six dimensions now
// carry an explicit anchored scale. Without this bump, every ledger hit would keep replaying a
// verdict scored under the old undefined-scale prompt forever.
const RUBRIC_VERSION = 4;

// Deterministic across runs/episodes -- same requirements text always yields the same signature,
// regardless of insertion order or which beat/episode authored them.
export function intentSignature(record) {
  const payload = JSON.stringify({
    rubricVersion: RUBRIC_VERSION,
    mediaType: String(record?.mediaType || "").trim().toLowerCase(),
    mustShow: normalizedList(record?.mustShow),
    mustAvoid: normalizedList(record?.mustAvoid),
  });
  return crypto.createHash("sha256").update(payload).digest("hex");
}

// CANDIDATE IDENTITY MUST INCLUDE CONTENT WHEN CONTENT IS KNOWN (2026-08-07).
//
// This was `providerId ? id : sha` -- an either/or, and the id branch won whenever an id existed. A
// provider id is only a durable identity if that id always denotes the same bytes. For an
// ENUMERABLE LOCAL provider it does not: the fixture corpus swap earlier today kept every fixtureId
// while replacing the bytes behind them (placeholder .png -> real Pexels .jpg), which under the old
// key would have replayed every verdict passed on the placeholders onto entirely different media.
// That is the same fail-open class as the corpus-fingerprint bug in fetch_history_media.mjs, one
// layer down, and it is the specific hole that would have let a frozen golden survive a media
// change it should have been invalidated by.
//
// Binding BOTH is strictly stronger and costs nothing: the id keeps distinguishing two candidates
// that happen to share bytes, and the hash keeps distinguishing two byte-sets that share an id. The
// sha-only fallback is retained for candidates reviewed before materialization, and the id-only
// branch survives only when no content hash is known at all -- never as a preference.
function ledgerKey({ provider, providerId, contentSha256, signature }) {
  const identity = contentSha256
    ? `id:${provider}:${providerId || ""}|sha:${contentSha256}`
    : `id:${provider}:${providerId}`;
  return crypto.createHash("sha256").update(`${identity}|${signature}`).digest("hex");
}

function readLedger(root) {
  const file = ledgerPath(root);
  if (!fs.existsSync(file)) return { schemaVersion: 1, entries: {} };
  try {
    const doc = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!doc || typeof doc !== "object" || typeof doc.entries !== "object") return { schemaVersion: 1, entries: {} };
    return doc;
  } catch {
    return { schemaVersion: 1, entries: {} };
  }
}

// Look up a prior verdict for this exact candidate identity + requirement signature. Returns null
// on any miss (never throws) -- a ledger miss must always fall through to a real review, never fail
// the run.
export function lookupLedgerVerdict(root, { provider, providerId, contentSha256, record }) {
  if (!provider || (!providerId && !contentSha256)) return null;
  const signature = intentSignature(record);
  const doc = readLedger(root);
  const key = ledgerKey({ provider, providerId, contentSha256, signature });
  const entry = doc.entries[key];
  if (!entry) return null;
  // An entry that cannot say which model judged it is not usable evidence, only a usable answer.
  // Treating it as a miss costs one real review and yields an attributable verdict; serving it
  // would put an unattributable judgement into an attestation that must name its reviewer.
  if (!entry.authoredBy?.model) return null;
  return { ...entry, ledgerKey: key };
}

// Append/overwrite this candidate+requirement verdict. Best-effort: a write failure here must never
// fail the review it is recording -- callers should call this after the real work is already done
// and already flushed to selections.json.
// Both writers below are read-modify-write on one shared file, and llm_review_media.mjs reviews
// candidates concurrently -- without serialization two workers read the same doc, each add their
// own entry, and the second rename discards the first worker's entry entirely (2026-08-06). Same
// mkdir-lock primitive lib/gate_integrity.mjs uses; mkdir is atomic on POSIX and NTFS. The deadline
// is short and throws on expiry, which the callers' existing try/catch turns into "skip this
// ledger write" -- correct for a cache: a missed write costs one extra real review, never a wrong
// verdict.
function withLedgerLock(file, fn) {
  const lockDir = `${file}.lock`;
  fs.mkdirSync(path.dirname(lockDir), { recursive: true });
  const deadline = Date.now() + 5000;
  for (;;) {
    try { fs.mkdirSync(lockDir); break; }
    catch (error) {
      if (error.code !== "EEXIST") throw error;
      if (Date.now() > deadline) throw new Error("media_review_ledger lock busy past 5s");
    }
  }
  try { return fn(); }
  finally { try { fs.rmdirSync(lockDir); } catch { /* best-effort */ } }
}

export function recordLedgerVerdict(root, { provider, providerId, contentSha256, record, verdict, episodeId, authoredBy }) {
  if (!provider || (!providerId && !contentSha256)) return;
  const signature = intentSignature(record);
  const key = ledgerKey({ provider, providerId, contentSha256, signature });
  const file = ledgerPath(root);
  try {
    withLedgerLock(file, () => {
    const doc = readLedger(root);
    const prior = doc.entries[key];
    doc.entries[key] = {
      provider,
      providerId: providerId || null,
      contentSha256: contentSha256 || null,
      signature,
      mediaType: record?.mediaType || null,
      verdict,
      // WHICH MODEL PRODUCED THIS VERDICT (2026-08-08). A replayed verdict is still a model's
      // judgement, and the review attestation has to name the reviewer -- so the identity has to
      // survive caching. Without it a fully-cached run could produce a complete selection that no
      // reviewer could be named for, and history:review rightly refuses that evidence. Entries
      // written before this carry no identity and are treated as a miss by the caller, so they heal
      // into a properly attributed verdict the next time they are actually used.
      authoredBy: authoredBy || prior?.authoredBy || null,
      firstRecordedAt: prior?.firstRecordedAt || new Date().toISOString(),
      lastRecordedAt: new Date().toISOString(),
      episodeIds: [...new Set([...(prior?.episodeIds || []), episodeId].filter(Boolean))],
      reuseCount: prior?.reuseCount || 0,
    };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(doc, null, 2)}\n`);
    fs.renameSync(temp, file);
    });
  } catch {
    /* ledger is a time/quota optimization, not a correctness gate -- never throw from here */
  }
}

// Bump the reuse counter when a ledger hit is actually used, so the ledger file itself shows real
// savings over time (auditable via `reuseCount` per entry) rather than being a write-only log.
export function markLedgerReused(root, ledgerKey) {
  if (!ledgerKey) return;
  const file = ledgerPath(root);
  try {
    withLedgerLock(file, () => {
      const doc = readLedger(root);
      if (!doc.entries[ledgerKey]) return;
      doc.entries[ledgerKey].reuseCount = (doc.entries[ledgerKey].reuseCount || 0) + 1;
      doc.entries[ledgerKey].lastReusedAt = new Date().toISOString();
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const temp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
      fs.writeFileSync(temp, `${JSON.stringify(doc, null, 2)}\n`);
      fs.renameSync(temp, file);
    });
  } catch {
    /* best-effort counter, never throw */
  }
}
