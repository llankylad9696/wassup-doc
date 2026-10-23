#!/usr/bin/env node
// W712: a context beat borrows a section shot only through its own admissible pair judgement (no blind section verdict).
import test from "node:test";
import assert from "node:assert/strict";
import {applySectionBorrows, borrowAdmissible, homeUsable, SECTION_BORROW_RULE} from "./lib/section_borrow.mjs";
import {validateCandidateCheck} from "./lib/candidate_checks.mjs";

const H = ch => ch.repeat(64);
const ref = {kind: "fixture", sha256: H("a"), source: "fixture"};
const row = (type, status, reason = `${type} ${status}`) => ({type, status, reason, evidenceRef: ref});
const rows = ({technical = "PASS", relevance = "PASS"} = {}) => [row("rights", "PASS"), row("technical", technical), row("relevance", relevance), row("capability", "PASS"),
  row("gemini", "NOT_APPLICABLE", "no mandatory observation route applies"), row("adjudication", "NOT_APPLICABLE", "no ambiguity requires editorial adjudication")];
const assessment = ({grade, flags = [], violated = null, score = 75}) => ({schemaVersion: "VisualAssessmentV1", verdict: grade === "REJECT" ? "MISMATCH" : "PARTIAL", score, caption: `${grade} view of the canyon`,
  shotScale: null, violated: grade === "REJECT" ? [...flags, "does not show the required shot"] : [], imageSha256: H("b"), model: "claude-haiku-5-5", requestId: "req-1", grade, flags,
  protectedContextAssessment: {schemaVersion: "PProtectedContextAssessmentV1", entities: [], places: [{term: "Black Canyon", verdict: violated === "places" ? "VIOLATED" : "SATISFIED", evidence: "x"}],
    eras: [{term: "1933", verdict: violated === "eras" ? "VIOLATED" : "UNKNOWN", evidence: "x"}], exclusions: []}});
const check = (requirementId, candidateId, {decision = "ELIGIBLE_FOR_EDITORIAL_REVIEW", grade = "SUBSTITUTE", flags = [], violated = null, candidateHash = H("c"), technical = "PASS", moments} = {}) => ({
  schemaVersion: "CandidateCheckV1", candidateId, candidateHash, requirementId, requirementHash: H("d"), checkContextHash: H("e"),
  checks: rows({technical, relevance: decision === "REJECT" ? "REJECT" : "PASS"}), luna: {score: 90, coverage: 1, matchedTerms: []}, geminiObservationRef: null, geminiStatus: "UNKNOWN",
  opusAdjudicationReceipt: null, decision, visualAssessment: assessment({grade: decision === "REJECT" ? "REJECT" : grade, flags, violated}), ...(moments ? {moments} : {})});
const req = (id, startMs, endMs, {role = "archival", place = "Black Canyon", chapterId = "c1"} = {}) => ({opportunityId: id, kind: "base", chapterId, timing: {startMs, endMs},
  visualPlan: {visualRole: role, era: {fromYear: 1933}}, context: {entities: [], places: [{label: place}]}});
const requirements = [req("home", 0, 6000), req("ctx", 6000, 12000), req("anchor", 12000, 18000, {role: "person"}), req("far", 60000, 66000, {chapterId: "c2"})];
const moments = [{startMs: 18000, endMs: 30000, score: 80, caption: "approved span"}];
const home = check("home", "photo", {candidateHash: H("1"), moments});

test("an admissible literal reject of a same-section shot becomes an auditable borrowed ELIGIBLE record", () => {
  const literal = check("ctx", "photo", {decision: "REJECT", flags: ["wrong-subject"], candidateHash: H("2"), technical: "UNKNOWN"});
  const {checks, borrowed, refused} = applySectionBorrows({checks: [home, literal], requirements});
  assert.deepEqual(borrowed, [{requirementId: "ctx", candidateId: "photo", homeRequirementId: "home"}]);
  assert.deepEqual(refused, {});
  const record = checks[1];
  assert.deepEqual(validateCandidateCheck(record), [], "schema-valid CandidateCheckV1");
  assert.equal(record.decision, "ELIGIBLE_FOR_EDITORIAL_REVIEW");
  assert.ok(homeUsable(record), "P06 usable-row rule holds");
  assert.equal(record.candidateHash, H("1"), "the measured candidate record of the home acceptance");
  assert.equal(record.checks.find(row => row.type === "technical").status, "PASS");
  assert.deepEqual(record.moments, moments, "P10 holds stay inside the footage approved for the shot");
  assert.equal(record.sectionBorrow.rule, SECTION_BORROW_RULE);
  assert.equal(record.sectionBorrow.literalGrade, "REJECT");
  assert.deepEqual(record.sectionBorrow.literalFlags, ["wrong-subject"]);
  assert.equal(record.visualAssessment.grade, "GENERIC");
  assert.equal(checks[0], home, "the home record is untouched");
});

test("never borrowed: hard flags, violated protected terms, other sections, anchors, unusable homes, missing evidence", () => {
  const borrow = (literal, homes = [home]) => applySectionBorrows({checks: [...homes, literal], requirements});
  for (const flag of ["wrong-place", "must-avoid", "ai-or-fabricated", "watermark"]) {
    const result = borrow(check("ctx", "photo", {decision: "REJECT", flags: [flag]}));
    assert.equal(result.borrowed.length, 0, flag);
    assert.equal(result.refused[`hard-flag:${flag}`], 1);
  }
  for (const term of ["places", "eras"]) assert.equal(borrow(check("ctx", "photo", {decision: "REJECT", violated: term})).refused[`violated:${term}`], 1, term);
  assert.equal(borrow(check("far", "photo", {decision: "REJECT"})).borrowed.length, 0, "another chapter's section");
  assert.equal(borrow(check("anchor", "photo", {decision: "REJECT"})).borrowed.length, 0, "an anchor keeps its own exact media");
  const weakHome = {...home, checks: rows({relevance: "REJECT"})};
  assert.equal(borrow(check("ctx", "photo", {decision: "REJECT"}), [weakHome]).borrowed.length, 0, "the home must pass every usable row");
  const noEvidence = check("ctx", "photo", {decision: "REJECT"});
  delete noEvidence.visualAssessment.protectedContextAssessment;
  assert.deepEqual(borrowAdmissible(noEvidence), {ok: false, reason: "no-protected-context-assessment"}, "fails closed");
  assert.equal(borrow(check("ctx", "other-photo", {decision: "REJECT"})).borrowed.length, 0, "only shots accepted in the section");
});
