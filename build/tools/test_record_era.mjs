#!/usr/bin/env node
// W707 (DECISIONS 2026-10-23): a dated beat is satisfied only by the catalogue record, never by pixels. EP001 P05 2026-10-23
// marked 140 exact dates SATISFIED from images alone ("June 6, 1933 :: historical photograph from the 1930s").
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {parseRecordYears, applyRecordEraGate, loadRecordDateSemantics} from "./lib/record_era.mjs";
import {recordEvidenceRows} from "./lib/provider_frontier.mjs";
import {sha256} from "./lib/provider_contracts.mjs";

const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const semantics = loadRecordDateSemantics();
assert.equal(semantics.providers.nara, "original");
assert.equal(semantics.providers["internet-archive"], "loose");
assert.equal(semantics.providers.pexels, "published");

// Dates as archives publish them.
assert.deepEqual(parseRecordYears("1933-06-20"), {fromYear: 1933, toYear: 1933, precision: "day", dayMs: Date.UTC(1933, 5, 20)});
assert.deepEqual(parseRecordYears("November 14, 1932"), {fromYear: 1932, toYear: 1932, precision: "day", dayMs: Date.UTC(1932, 10, 14)});
assert.deepEqual(parseRecordYears("ca. 1931-1936"), {fromYear: 1931, toYear: 1936, precision: "year", dayMs: null});
assert.deepEqual(parseRecordYears("1930s"), {fromYear: 1930, toYear: 1939, precision: "year", dayMs: null});
assert.equal(parseRecordYears("undated"), null);
assert.equal(parseRecordYears(null), null);

const raw = {providerId: "nara-293890", title: "Looking upstream toward Boulder dam site", date: "1933-06-20"};
const candidate = provider => ({candidateId: `${provider}:fixture`, providerId: provider, provenance: {rawRecordHash: sha256(raw)}});
const requirement = {visualPlan: {era: {fromYear: 1932, toYear: 1935, label: "Diversion through the tunnels"}}};
const assessment = (grade, eras) => ({schemaVersion: "VisualAssessmentV1", verdict: grade === "IDEAL" ? "MATCH" : "PARTIAL", grade, score: 90, violated: [],
  protectedContextAssessment: {schemaVersion: "PProtectedContextAssessmentV1", eras: eras.map(term => ({term, verdict: "SATISFIED", evidence: "historical photograph from the 1930s"}))}});
const evidence = date => ({rawRecordHash: sha256(raw), date, title: raw.title});

// The P04 record evidence comes from the raw adapter row whose hash the candidate carries; other rows are ignored.
assert.deepEqual(recordEvidenceRows([candidate("nara")], [{raw}, {raw: {date: "2001"}}]),
  [{providerId: "nara", candidateId: "nara:fixture", rawRecordHash: sha256(raw), date: "1933-06-20", title: raw.title}]);
assert.deepEqual(recordEvidenceRows([candidate("nara")], [{raw: {date: "2001"}}]), [], "no raw row with the candidate's hash");
assert.deepEqual(recordEvidenceRows([candidate("nara")], null), []);

// Pixels alone never satisfy a date: no record -> UNKNOWN, grade kept.
{const gated = applyRecordEraGate({assessment: assessment("IDEAL", ["June 6, 1933", "1933"]), candidate: candidate("nara"), requirement, evidence: null, semantics});
  assert.equal(gated.grade, "IDEAL");
  assert.deepEqual(gated.protectedContextAssessment.eras.map(row => row.verdict), ["UNKNOWN", "UNKNOWN"], "pixels alone never satisfy a date");
  assert.match(gated.protectedContextAssessment.eras[0].evidence, /no catalogue date confirms/);}

// A record confirms its year; an exact day needs a record within a month of it.
{const gated = applyRecordEraGate({assessment: assessment("IDEAL", ["June 6, 1933", "1933", "November 14, 1932"]), candidate: candidate("nara"), requirement, evidence: evidence("1933-06-20"), semantics});
  assert.deepEqual(gated.protectedContextAssessment.eras.map(row => row.verdict), ["SATISFIED", "SATISFIED", "UNKNOWN"]);
  assert.match(gated.protectedContextAssessment.eras[0].evidence, /catalogue date 1933-06-20 confirms June 6, 1933/);
  assert.equal(gated.grade, "IDEAL");}

// A near-period record (a 1930 photo for a 1932-1935 beat) is never rejected for its year: IDEAL is capped at SUBSTITUTE so a
// record-confirmed in-era shot ranks first, the term is UNKNOWN (never VIOLATED), and SUBSTITUTE/GENERIC are unchanged.
{const gated = applyRecordEraGate({assessment: assessment("IDEAL", ["1933"]), candidate: candidate("nara"), requirement, evidence: evidence("1930"), semantics});
  assert.equal(gated.grade, "SUBSTITUTE", "a near-period image stays usable");assert.equal(gated.verdict, "PARTIAL");assert(gated.score >= 70 && gated.score <= 84);
  assert.equal(gated.protectedContextAssessment.eras[0].verdict, "UNKNOWN");assert.match(gated.protectedContextAssessment.eras[0].evidence, /near-period image, not the dated moment/);
  assert.equal(Object.hasOwn(gated, "recordEra"), false, "VisualAssessmentV1 shape is unchanged");}
assert.equal(applyRecordEraGate({assessment: assessment("SUBSTITUTE", ["1933"]), candidate: candidate("nara"), requirement, evidence: evidence("1952"), semantics}).grade, "SUBSTITUTE");
assert.equal(applyRecordEraGate({assessment: assessment("GENERIC", ["1933"]), candidate: candidate("nara"), requirement, evidence: evidence("1952"), semantics}).grade, "GENERIC");

// A loose date after the era may be a scan date: no effect; a loose date before the era caps IDEAL.
assert.equal(applyRecordEraGate({assessment: assessment("IDEAL", ["1933"]), candidate: candidate("internet-archive"), requirement, evidence: evidence("2009-04-01"), semantics}).grade, "IDEAL");
assert.equal(applyRecordEraGate({assessment: assessment("IDEAL", ["1933"]), candidate: candidate("internet-archive"), requirement, evidence: evidence("1925"), semantics}).grade, "SUBSTITUTE");
// A published (upload) date only bounds from above.
assert.equal(applyRecordEraGate({assessment: assessment("IDEAL", ["2022"]), candidate: candidate("pexels"), requirement: {visualPlan: {era: {fromYear: 2022, toYear: 2023}}}, evidence: evidence("2019-03-02T10:00:00Z"), semantics}).grade, "SUBSTITUTE");
assert.equal(applyRecordEraGate({assessment: assessment("IDEAL", ["1933"]), candidate: candidate("pexels"), requirement, evidence: evidence("2019-03-02T10:00:00Z"), semantics}).grade, "IDEAL");
// Evidence bound to another raw record is ignored; a REJECT stays a REJECT.
assert.equal(applyRecordEraGate({assessment: assessment("IDEAL", ["1933"]), candidate: candidate("nara"), requirement, evidence: {...evidence("1952"), rawRecordHash: hash("other")}, semantics}).grade, "IDEAL");
assert.equal(applyRecordEraGate({assessment: assessment("REJECT", ["1933"]), candidate: candidate("nara"), requirement, evidence: evidence("1952"), semantics}).grade, "REJECT");
console.log("test_record_era: PASS");
