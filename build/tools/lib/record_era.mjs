// Record-date era gate (W707 Finding A, DECISIONS 2026-10-23): a calendar date or dated event in a beat is satisfied only by the
// source record, never by pixels. EP001 P05 2026-10-23 marked 140 exact dates SATISFIED from visual evidence alone
// ("June 6, 1933 :: historical photograph from the 1930s"). The catalogue date comes from the provider record (P04
// record-evidence, hash-bound to the candidate's provenance.rawRecordHash); build/config/record_date_semantics.json says what
// each provider's date means.
import fs from "node:fs";
import {fileURLToPath} from "node:url";

export const RECORD_ERA_GATE_VERSION = "record-era-v1";
export const RECORD_DATE_SEMANTICS_FILE = fileURLToPath(new URL("../../config/record_date_semantics.json", import.meta.url));
const KINDS = new Set(["original", "loose", "published"]);
const MONTHS = "january|february|march|april|may|june|july|august|september|october|november|december";
const fail = (code, message) => Object.assign(new Error(message), {code});

const SEMANTICS = new Map();
export function loadRecordDateSemantics(file = RECORD_DATE_SEMANTICS_FILE) {
  if (!SEMANTICS.has(file)) SEMANTICS.set(file, readSemantics(file));
  return SEMANTICS.get(file);
}
function readSemantics(file) {
  const value = JSON.parse(fs.readFileSync(file, "utf8"));
  if (value?.schemaVersion !== 1 || !value.providers || typeof value.providers !== "object" || Object.values(value.providers).some(kind => !KINDS.has(kind)))
    throw fail("SCHEMA_MISMATCH", "record_date_semantics.json must map providers to original|loose|published");
  return value;
}

/** Years and precision named by a catalogue date or a beat's era term; null when the text names no year. */
export function parseRecordYears(text) {
  const value = String(text ?? "").trim();
  if (!value) return null;
  const years = [];
  for (const match of value.matchAll(/\b(1[5-9]\d0|20\d0)s\b/g)) years.push(Number(match[1]), Number(match[1]) + 9);
  for (const match of value.replace(/\b(1[5-9]\d0|20\d0)s\b/g, " ").matchAll(/\b(1[5-9]\d\d|20\d\d)\b/g)) years.push(Number(match[1]));
  if (!years.length) return null;
  const iso = value.match(/\b(1[5-9]\d\d|20\d\d)-(\d{2})-(\d{2})\b/);
  const named = value.match(new RegExp(`\\b(${MONTHS})\\s+(\\d{1,2}),?\\s+(1[5-9]\\d\\d|20\\d\\d)\\b`, "i"));
  const day = iso ? Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]))
    : named ? Date.UTC(Number(named[3]), MONTHS.split("|").indexOf(named[1].toLowerCase()), Number(named[2])) : null;
  return {fromYear: Math.min(...years), toYear: Math.max(...years), precision: Number.isFinite(day) && years.length === 1 ? "day" : "year", dayMs: Number.isFinite(day) ? day : null};
}

const overlaps = (a, b) => a.fromYear <= b.toYear && b.fromYear <= a.toYear;
const DAY_TOLERANCE_MS = 31 * 86400000;
function eraOf(requirement) {
  const era = requirement?.visualPlan?.era;
  return Number.isSafeInteger(era?.fromYear) && Number.isSafeInteger(era?.toYear) ? {fromYear: era.fromYear, toYear: era.toYear, precision: "year", dayMs: null} : null;
}
/** What the record says about one era span: CONFIRMS, CONTRADICTS or SILENT. */
function judgeSpan(record, kind, span) {
  if (!record || !span) return "SILENT";
  if (kind === "published") return record.toYear < span.fromYear ? "CONTRADICTS" : "SILENT";
  if (record.toYear < span.fromYear) return "CONTRADICTS";
  if (record.fromYear > span.toYear) return kind === "original" ? "CONTRADICTS" : "SILENT";
  if (!overlaps(record, span)) return "SILENT";
  if (span.precision === "day") return record.precision === "day" && Math.abs(record.dayMs - span.dayMs) <= DAY_TOLERANCE_MS ? "CONFIRMS" : "SILENT";
  return record.fromYear >= span.fromYear && record.toYear <= span.toYear ? "CONFIRMS" : "SILENT";
}

/**
 * Re-grade one visual assessment against the candidate's catalogue date. Era terms keep SATISFIED only when the record confirms
 * them; a contradicting record marks them VIOLATED; otherwise they are UNKNOWN (pixels show consistency, not a date). An accept
 * whose record contradicts the beat's era is rejected.
 */
export function applyRecordEraGate({assessment, candidate, requirement, evidence = null, semantics}) {
  if (!assessment?.grade) return assessment;
  const kind = semantics?.providers?.[candidate?.providerId] || null;
  const record = evidence && evidence.rawRecordHash === candidate?.provenance?.rawRecordHash ? parseRecordYears(evidence.date) : null;
  const beat = eraOf(requirement), beatOutcome = kind ? judgeSpan(record, kind, beat) : "SILENT";
  const recordDate = record ? String(evidence.date).slice(0, 120) : null;
  let next = {...assessment};
  const pc = assessment.protectedContextAssessment;
  if (Array.isArray(pc?.eras) && pc.eras.length) {
    const eras = pc.eras.map(row => {
      // A record inside the beat era illustrates it even when it misses an exact dated term (a June 1933 photo of the flowing
      // tunnels for the November 1932 diversion): the term is then unconfirmed, not violated.
      const span = parseRecordYears(row.term) || beat, raw = kind ? judgeSpan(record, kind, span) : "SILENT";
      const outcome = raw === "CONTRADICTS" && beat && beatOutcome !== "CONTRADICTS" ? "SILENT" : raw;
      if (outcome === "CONFIRMS") return {...row, verdict: "SATISFIED", evidence: `catalogue date ${recordDate} confirms ${row.term}`.slice(0, 500)};
      if (outcome === "CONTRADICTS") return {...row, verdict: "VIOLATED", evidence: `catalogue date ${recordDate} is outside ${row.term}`.slice(0, 500)};
      return row.verdict === "SATISFIED" ? {...row, verdict: "UNKNOWN", evidence: `no catalogue date confirms ${row.term}; visual evidence shows consistency only`.slice(0, 500)} : row;
    });
    next = {...next, protectedContextAssessment: {...pc, eras}};
  }
  if (beatOutcome === "CONTRADICTS" && assessment.grade !== "REJECT") {
    const reason = `catalogue date ${recordDate} is outside the beat era ${beat.fromYear}-${beat.toYear} (judged ${assessment.grade})`;
    next = {...next, verdict: "MISMATCH", grade: "REJECT", score: Math.min(59, Number(assessment.score) || 0), violated: [...(assessment.violated || []), reason]};
  }
  return next;
}
