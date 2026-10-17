// Treatment fixture QA (W629 wiring, 2026-10-16): one call per fixture project runs the deterministic HyperFrames check gate over
// every fixture case, then the pinned semantic review per treatment on its full-resolution frames, with the deterministic result
// mandatory and decisive. Both treatment fixtures (render_catalog_adopted_fixture.mjs, render_treatment_fixture.mjs) use it, so
// the gate inputs, grouping and render identity cannot drift between them.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {runTreatmentQaGate} from "./treatment_check_gate.mjs";
import {buildTreatmentRenderIdentity, reviewTreatmentContactSheet} from "./treatment_qa_review.mjs";

const digest = value => crypto.createHash("sha256").update(value).digest("hex");
const canonical = value => Array.isArray(value) ? `[${value.map(canonical).join(",")}]`
  : value && typeof value === "object" ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}` : JSON.stringify(value ?? null);

// ------------------------------------------------------------------------------------------------- content identity
// 2026-10-17 (user: "why isn't it saving its results and only redoing what failed"): the review cache was keyed by the hash of the
// whole qualification tree, so any edit to any renderer re-reviewed all 69 treatments (0 cache hits, ~56 min of review per run).
// A case is now identified by what is actually rendered for it: its section/fragment markup, its timeline, the CSS that can apply to
// it, its staged asset bytes and the shared page shell. Frame pixels are deliberately not used (GPU renders are not bit-identical and
// a perceptual hash could miss a one-frame or one-glyph defect).

/** Top-level CSS blocks (brace-aware; @-blocks such as @font-face/@media are kept whole). */
function cssBlocks(css) {
  const blocks = [];
  let depth = 0, start = 0;
  for (let i = 0; i < css.length; i += 1) {
    if (css[i] === "{") depth += 1;
    else if (css[i] === "}" && --depth === 0) { blocks.push(css.slice(start, i + 1).trim()); start = i + 1; }
  }
  const rest = css.slice(start).trim();
  if (rest) blocks.push(rest);
  return blocks.filter(Boolean);
}

/**
 * The CSS that can affect one treatment: a rule is dropped only when every selector in it names a DIFFERENT treatment's unique
 * root id (`${rootIdPrefix}<otherId>`), because such a rule cannot match an element of this treatment. Everything else is kept,
 * so a change to a shared class rule still invalidates every treatment it touches.
 */
export function identityCss(css, {rootIdPrefix = null, ownId = null} = {}) {
  const text = String(css || "");
  if (!rootIdPrefix || !ownId) return text;
  const idPattern = new RegExp(`${rootIdPrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([A-Za-z0-9_-]+)`, "g");
  return cssBlocks(text).filter(block => {
    if (block.startsWith("@")) return true;
    const selectors = block.slice(0, block.indexOf("{")).split(",").map(part => part.trim()).filter(Boolean);
    const foreign = selectors.every(selector => { const ids = [...selector.matchAll(idPattern)].map(match => match[1]); return ids.length > 0 && ids.every(id => id !== ownId); });
    return !foreign;
  }).join("\n");
}

/** sha256 identity of one rendered case. assets: [{file, sha256?}] relative to assetRoot; bytes are hashed when present. */
export function caseContentSha256({markup, timeline, css, assets = [], assetRoot = null, shellSha256, extra = null}) {
  if (!/^[0-9a-f]{64}$/.test(String(shellSha256 || ""))) throw new Error("case content identity needs the page shell sha256");
  const assetRows = assets.map(asset => {
    const file = assetRoot && asset?.file ? path.resolve(assetRoot, String(asset.file)) : null;
    const bytes = file && fs.existsSync(file) && fs.statSync(file).isFile() ? digest(fs.readFileSync(file)) : null;
    if (!bytes && !asset?.sha256) throw new Error(`case content identity cannot hash asset ${asset?.file || "(no file)"}`);
    return {file: String(asset.file || ""), sha256: bytes || String(asset.sha256)};
  }).sort((a, b) => a.file.localeCompare(b.file));
  return digest(canonical({markup: String(markup || ""), timeline: String(timeline || ""), css: String(css || ""), assets: assetRows, shellSha256, extra}));
}

// ------------------------------------------------------------------------------------------------- fixture evidence store
// A fixture unit (one treatment with all its variants) that fully passed - pixel/DOM checks, deterministic gate and semantic review -
// stores its evidence rows under a key of its cases' content identities plus everything else that decides the result (the caller's
// context: producer hash, gate tool, reviewer fingerprint, the unit's QA profile and registry row). An incremental fixture run renders
// only units without a matching stored PASS and merges the stored rows for the rest (rule treatment-qualification-reuse). Failures are
// never stored; a stored PASS expires after the 7-day validate-once ceiling.
export const FIXTURE_EVIDENCE_DIR = "build/runtime/treatment_fixture_evidence";
export const FIXTURE_EVIDENCE_SCHEMA = 1;
export const FIXTURE_EVIDENCE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const safeUnit = value => { if (!/^[a-z0-9][a-z0-9-]*$/.test(String(value || ""))) throw new Error(`fixture evidence unit id is not a safe name: ${value}`); return value; };
const unitDir = (root, fixture, unitId) => path.join(root, FIXTURE_EVIDENCE_DIR, safeUnit(fixture), safeUnit(unitId));

export function fixtureEvidenceKey({fixture, unitId, cases, context}) {
  if (!Array.isArray(cases) || !cases.length || cases.some(item => !/^[0-9a-f]{64}$/.test(String(item?.contentSha256 || "")))) throw new Error(`fixture evidence key for ${unitId} needs every case's content identity`);
  return digest(canonical({schemaVersion: FIXTURE_EVIDENCE_SCHEMA, fixture, unitId,
    cases: cases.map(item => ({caseId: String(item.caseId), contentSha256: item.contentSha256})).sort((a, b) => a.caseId.localeCompare(b.caseId)), context}));
}

/** The stored evidence payload for this unit and key, or null (absent, other key, not a PASS, expired, or a stored file is missing). */
export function readFixtureEvidence(root, fixture, unitId, key, {now = Date.now()} = {}) {
  try {
    const dir = unitDir(root, fixture, unitId);
    const stored = JSON.parse(fs.readFileSync(path.join(dir, "evidence.json"), "utf8"));
    if (stored?.schemaVersion !== FIXTURE_EVIDENCE_SCHEMA || stored.key !== key || stored.passed !== true || !(now - Date.parse(stored.storedAt) <= FIXTURE_EVIDENCE_MAX_AGE_MS)) return null;
    for (const file of Object.values(stored.files || {})) if (digest(fs.readFileSync(path.join(dir, file.name))) !== file.sha256) return null;
    return {...stored, dir};
  } catch { return null; }
}

/** Store a passed unit's evidence (files: {label: absolutePath} copied beside it). Never stores a failure. */
export function writeFixtureEvidence(root, fixture, unitId, key, payload, files = {}) {
  const dir = unitDir(root, fixture, unitId);
  fs.mkdirSync(dir, {recursive: true});
  const stored = {};
  for (const [label, source] of Object.entries(files)) {
    const name = `${safeUnit(label)}${path.extname(source)}`;
    fs.copyFileSync(source, path.join(dir, name));
    stored[label] = {name, sha256: digest(fs.readFileSync(path.join(dir, name)))};
  }
  const file = path.join(dir, "evidence.json"), temp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify({schemaVersion: FIXTURE_EVIDENCE_SCHEMA, key, unitId, passed: true, storedAt: new Date().toISOString(), files: stored, payload}, null, 2)}\n`, {flag: "wx"});
  fs.renameSync(temp, file);
}

async function mapWithConcurrency(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => { for (let i = next++; i < items.length; i = next++) out[i] = await fn(items[i], i); };
  await Promise.all(Array.from({length: Math.max(1, Math.min(limit, items.length))}, worker));
  return out;
}
export const REVIEW_CONCURRENCY = 6;

// Gate result reuse (2026-10-17, rule treatment-qualification-reuse): a case's deterministic gate PASS is stored under its content
// identity, its gate descriptor and the gate tool identity (treatmentGateToolSha); an unchanged case under an unchanged gate is not
// re-checked. Only PASS is stored (a failure is always re-run), and a stored PASS expires after the 7-day validate-once ceiling.
export const GATE_RESULT_DIR = "build/runtime/treatment_gate_results";
export const GATE_RESULT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const gateDescriptor = (item, projectDir) => ({
  id: item.caseId, family: item.family, motionKind: item.motionKind, rootSelector: item.rootSelector, startSec: item.startSec,
  durationSec: item.durationSec, projectDir, params: item.params, numeric: item.numeric, marker: item.marker, transition: item.transition,
  overlaySelectors: item.overlaySelectors, decorativeSelectors: item.decorativeSelectors,
});
export function gateResultKey({gateToolSha, contentSha256, descriptor}) {
  // Where the case sits in this run's composition (project, start, scene root id) is not part of the key: the content identity is
  // composed at t=0, so the same case placed elsewhere in a smaller incremental composition keeps its stored result.
  const {projectDir, startSec, rootSelector, ...portable} = descriptor;
  return digest(canonical({schemaVersion: 1, gateToolSha, contentSha256, descriptor: portable}));
}
function readGateResult(root, key, now = Date.now()) {
  try {
    const stored = JSON.parse(fs.readFileSync(path.join(root, GATE_RESULT_DIR, `${key}.json`), "utf8"));
    if (stored?.schemaVersion === 1 && stored.key === key && stored.result?.passed === true && now - Date.parse(stored.storedAt) <= GATE_RESULT_MAX_AGE_MS) return stored;
  } catch { /* absent or unreadable: re-check */ }
  return null;
}
function writeGateResult(root, key, {gateVersion, hyperframesVersion, result}) {
  const file = path.join(root, GATE_RESULT_DIR, `${key}.json`);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify({schemaVersion: 1, key, storedAt: new Date().toISOString(), gateVersion, hyperframesVersion, result}, null, 2)}
`, {flag: "wx"});
  fs.renameSync(temp, file);
}

/**
 * cases: [{caseId, treatmentId, contentSha256, rootSelector, startSec, durationSec, family?, motionKind?, params, numeric?, marker?, transition?,
 *          overlaySelectors?, decorativeSelectors?, frames: [{label: "10%", file, timeSec}]}]
 * treatments: {[treatmentId]: {qaProfile, profile: {checks, completenessFrame, legibilityFrames}, rendererModule,
 *              contactSheetFile?, contactSheetRelative?, contactSheetSha256?}}
 * Returns {gate, rows} where rows are the per-treatment semantic review rows (each carries .deterministic).
 */
export async function runTreatmentFixtureQa({
  root, projectDir, episode, cases, treatments, qaProfileSha256, hyperframesRoot = null, gateToolSha = null,
  runGate = runTreatmentQaGate, runReview = reviewTreatmentContactSheet, skipSemantic = false, reviewConcurrency = REVIEW_CONCURRENCY,
} = {}) {
  if (!Array.isArray(cases) || !cases.length) throw new Error("treatment fixture QA needs at least one case");
  const seen = new Set();
  for (const item of cases) {
    if (!item?.caseId || seen.has(item.caseId)) throw new Error(`treatment fixture QA case id is missing or duplicated: ${item?.caseId}`);
    seen.add(item.caseId);
    if (!treatments?.[item.treatmentId]) throw new Error(`treatment fixture QA has no treatment entry for ${item.treatmentId}`);
    if (!/^[0-9a-f]{64}$/.test(String(item.contentSha256 || ""))) throw new Error(`treatment fixture QA case ${item.caseId} has no content identity (caseContentSha256)`);
  }
  const gateStarted = Date.now();
  const descriptors = cases.map(item => gateDescriptor(item, projectDir));
  const keys = new Map(gateToolSha ? cases.map((item, index) => [item.caseId, gateResultKey({gateToolSha, contentSha256: item.contentSha256, descriptor: descriptors[index]})]) : []);
  const reused = new Map();
  for (const [caseId, key] of keys) { const stored = readGateResult(root, key); if (stored) reused.set(caseId, stored); }
  const pending = descriptors.filter(descriptor => !reused.has(descriptor.id));
  const fresh = pending.length ? await runGate({root, fixtureDir: projectDir, hyperframesRoot, treatments: pending})
    : {gateVersion: [...reused.values()][0].gateVersion, hyperframesVersion: [...reused.values()][0].hyperframesVersion, passed: true, results: [], projects: []};
  for (const row of fresh.results) if (row.passed === true && keys.has(row.treatmentId)) writeGateResult(root, keys.get(row.treatmentId), {gateVersion: fresh.gateVersion, hyperframesVersion: fresh.hyperframesVersion, result: row});
  const gate = {...fresh, passed: fresh.passed && [...reused.values()].every(stored => stored.result.passed === true)};
  const gateMs = Date.now() - gateStarted, reviewStarted = Date.now();
  const byCase = new Map([...[...reused].map(([caseId, stored]) => [caseId, {...stored.result, cacheHit: true}]), ...fresh.results.map(row => [row.treatmentId, row])]);
  const groups = new Map();
  for (const item of cases) groups.set(item.treatmentId, [...(groups.get(item.treatmentId) || []), item]);
  // Treatments are independent reviews: run them concurrently (3 votes each) instead of one after another.
  const rows = await mapWithConcurrency([...groups], reviewConcurrency, async ([treatmentId, group]) => {
    const results = group.map(item => byCase.get(item.caseId) || {passed: false, summary: `${item.caseId}: no gate result`, identitySha256: null});
    const deterministic = {
      passed: results.every(row => row.passed === true),
      summary: results.map((row, index) => (group.length > 1 ? `${group[index].caseId}: ` : "") + row.summary).join(" | "),
      identitySha256: digest(JSON.stringify(results.map(row => row.identitySha256))),
      findings: results.flatMap((row, index) => (row.findings || []).map(finding => ({caseId: group[index].caseId, ...finding}))),
    };
    const entry = treatments[treatmentId];
    if (skipSemantic) return {treatmentId, qaProfile: entry.qaProfile, deterministic, verdict: deterministic.passed ? "NOT-RUN" : "FAIL", passed: false, semantic: "not-run"};
    const frames = group.flatMap(item => item.frames || []);
    const renderIdentity = buildTreatmentRenderIdentity({
      root, rendererModule: entry.rendererModule,
      params: group.length === 1 ? group[0].params : {variants: group.map(item => ({caseId: item.caseId, params: item.params}))},
      fixturePayload: group.map(item => ({caseId: item.caseId, startSec: item.startSec, durationSec: item.durationSec})),
      sampleTimesSec: frames.map(frame => frame.timeSec), hyperframesVersion: gate.hyperframesVersion || "unknown",
      // The rendered content of exactly this treatment's cases, not the whole qualification tree (see caseContentSha256).
      engineTreeSha256: digest(group.map(item => item.contentSha256).join("|")),
    });
    // Per-profile identity (the review falls back to the hash of this treatment's own profile), so editing one profile does not
    // re-review every treatment. The summary-level whole-file profiles hash is still checked by publish.
    const row = await runReview({
      root, episode, treatmentId, qaProfile: entry.qaProfile, profile: entry.profile, qaProfileSha256: null,
      contactSheetFile: entry.contactSheetFile || null, contactSheetRelative: entry.contactSheetRelative || null,
      contactSheetSha256: entry.contactSheetSha256 || null, frames, deterministic, renderIdentity,
    });
    return {...row, deterministic: {...row.deterministic, findings: deterministic.findings}};
  });
  return {gate: {gateVersion: gate.gateVersion, hyperframesVersion: gate.hyperframesVersion, passed: gate.passed, projects: gate.projects, wallClockMs: gateMs, cases: cases.length, cacheHits: reused.size}, reviewWallClockMs: Date.now() - reviewStarted, rows};
}

// ------------------------------------------------------------------------------------------------- fixture root ownership
// 2026-10-17: a build-only check wiped the treatment fixture root while a qualification run was rendering into it (render-b output
// directory vanished). A fixture claims its working root before wiping it: <root>.owner.json names the owning pid; a live owner
// other than this process makes the claim fail, a dead owner's claim is taken over. Released when this process exits.
export function claimFixtureRoot(dir) {
  const ownerFile = `${path.resolve(dir)}.owner.json`;
  try {
    const owner = JSON.parse(fs.readFileSync(ownerFile, "utf8"));
    if (owner?.pid && owner.pid !== process.pid) {
      let alive = false;
      try { process.kill(owner.pid, 0); alive = true; } catch (error) { alive = error.code === "EPERM"; }
      if (alive) throw Object.assign(new Error(`fixture root ${dir} is in use by process ${owner.pid} (started ${owner.startedAt}); wait for it or stop it`), {classification: "fixture_root_busy"});
    }
  } catch (error) { if (error.classification === "fixture_root_busy") throw error; }
  fs.mkdirSync(path.dirname(ownerFile), {recursive: true});
  fs.writeFileSync(ownerFile, `${JSON.stringify({pid: process.pid, startedAt: new Date().toISOString()})}\n`);
  process.once("exit", () => { try { if (JSON.parse(fs.readFileSync(ownerFile, "utf8")).pid === process.pid) fs.unlinkSync(ownerFile); } catch { /* already gone */ } });
  return ownerFile;
}
