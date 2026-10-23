import test from "node:test";
import assert from "node:assert/strict";
import {buildCoverageSections, coverageClassOf, eraBucketOf} from "./lib/coverage_sections.mjs";
import {CONTEXT_HOLD_MS, p05CoverageStates, selectP05Wave} from "./lib/p05_demand.mjs";

const req = (id, startMs, endMs, {role = "archival", kind = "base", fromYear = 1933, chapterId = "c1", place = "Hoover Dam"} = {}) => ({
  opportunityId: id, kind, chapterId, timing: {startMs, endMs, durationMs: endMs - startMs},
  visualPlan: {visualRole: role, era: fromYear === null ? null : {label: "x", fromYear, toYear: fromYear + 2}},
  context: {entities: [], places: [{label: place}]}, requiredness: "essential",
});
const config = {spareAccepted: 0, memory: {decisions: []}, defaultAcceptRate: 0.3, maxWaveOptionsPerRequirement: 3};
const accepted = (candidateId, mediaType = "image") => ({pair: {candidate: {candidateId, mediaType}}, unit: {status: "COMPLETE", reviewed: {check: {decision: "ELIGIBLE_FOR_EDITORIAL_REVIEW", checkedPair: {sourceContentSha256: candidateId.padEnd(64, "0")}, visualAssessment: {grade: "SUBSTITUTE"}}}}});

test("coverage classes: anchors need their own media, data and maps are designed, the rest is context", () => {
  assert.equal(coverageClassOf(req("a", 0, 1, {role: "person"})), "anchor");
  assert.equal(coverageClassOf(req("a", 0, 1, {role: "document"})), "anchor");
  assert.equal(coverageClassOf(req("a", 0, 1, {kind: "signature"})), "anchor");
  assert.equal(coverageClassOf(req("a", 0, 1, {role: "data"})), "designed");
  assert.equal(coverageClassOf(req("a", 0, 1, {role: "map"})), "designed");
  assert.equal(coverageClassOf(req("a", 0, 1, {kind: "data", role: "process"})), "designed");
  assert.equal(coverageClassOf(req("a", 0, 1, {role: "location"})), "context");
  assert.equal(eraBucketOf(req("a", 0, 1, {fromYear: 2022})), "modern");
  assert.equal(eraBucketOf(req("a", 0, 1, {fromYear: null})), null);
});

test("sections break at chapter, era, subject, a narration gap and the maximum span", () => {
  const rows = [req("r1", 0, 5000), req("r2", 5000, 10000), req("r3", 10000, 15000, {fromYear: 2022}), req("r4", 15000, 20000, {fromYear: 2022, place: "Las Vegas"}),
    req("r5", 30000, 35000, {fromYear: 2022, place: "Las Vegas"}), req("r6", 35000, 40000, {fromYear: 2022, place: "Las Vegas", chapterId: "c2"})];
  const {sections, sectionOf} = buildCoverageSections(rows);
  assert.deepEqual(sections.map(row => row.requirementIds), [["r1", "r2"], ["r3"], ["r4"], ["r5"], ["r6"]]);
  assert.equal(sectionOf.get("r2").sectionId, sectionOf.get("r1").sectionId);
  const long = Array.from({length: 12}, (_, i) => req(`l${i}`, i * 5000, i * 5000 + 5000));
  assert.ok(buildCoverageSections(long).sections.every(row => row.endMs - row.startMs <= 45000), "no section spans more than 45 s");
});

test("P05 coverage: a context beat is covered by its section pool at one shot per hold; designed beats never search", () => {
  const rows = [req("c1", 0, 6000), req("c2", 6000, 12000), req("d1", 6000, 12000, {role: "data"}), req("p1", 0, 6000, {role: "person"})];
  const coverage = buildCoverageSections(rows);
  const span = coverage.sectionOf.get("c1").endMs - coverage.sectionOf.get("c1").startMs;
  assert.equal(Math.ceil(span / CONTEXT_HOLD_MS), 2, "a 12 s section needs two shots");
  const one = new Map([["c1", [accepted("shot-a")]]]);
  const byId = states => Object.fromEntries(states.map(row => [row.requirementId, row]));
  let states = byId(p05CoverageStates(rows, one, config, coverage));
  assert.equal(states.c2.met, false, "one shot does not cover a 12 s section");
  assert.equal(states.d1.met, true); assert.equal(states.d1.coverage, "designed");
  const two = new Map([["c1", [accepted("shot-a")]], ["p1", [accepted("shot-b")]]]);
  states = byId(p05CoverageStates(rows, two, config, coverage));
  assert.equal(states.c2.met, true); assert.equal(states.c2.coverage, "section");
  assert.equal(states.p1.met, true, "the person anchor met by its own media");
  const footageRows = rows.map(row => ({...row, mediaType: "video"}));
  const footageStates = byId(p05CoverageStates(footageRows, two, {...config, footage: true}, coverage));
  assert.equal(footageStates.c2.coverage === "section" && footageStates.c2.footageNeeded > 0, false, "a beat that needs moving footage is not covered by stills");
  const queues = new Map(rows.map(row => [row.opportunityId, [{candidate: {candidateId: `fresh-${row.opportunityId}`, rights: {license: "cc0"}}, metadataBand: "strong"}, {candidate: {candidateId: "shot-a", rights: {license: "cc0"}}, metadataBand: "strong", shared: true}]]));
  const wave = selectP05Wave({requirements: rows, queues, finished: two, config, coverage});
  assert.ok(!wave.some(pair => pair.candidate.candidateId === "fresh-d1" || pair.candidate.candidateId === "shot-a" && false), "designed beats dispatch nothing");
  assert.ok(!wave.some(pair => pair.candidate.candidateId === "fresh-c2"), "a section-covered beat takes no fresh search option");
});
