import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {loadChannelStandards, resolveChannelStandardsPath, sectionName} from "./channel_standards.mjs";
import {loadPlatformCompliance} from "./platform_compliance.mjs";

const fail = (code, message) => Object.assign(new Error(message), {code});
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const isPlain = v => v !== null && typeof v === "object" && !Array.isArray(v);
const canonical = value => Array.isArray(value) ? `[${value.map(canonical).join(",")}]` : isPlain(value) ? `{${Object.keys(value).sort((a, b) => a < b ? -1 : a > b ? 1 : 0).map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}` : JSON.stringify(value);
const HEX = /^[a-f0-9]{64}$/;
export const SHOT_PACING_SECTIONS = Object.freeze(["hook_0_30s", "build_30_120s", "body", "final_60s"]);
export const SHOT_LENGTH_METRIC_PREFIX = "visual.shotLengthSec.";

export function shotPacingHash(pacing) {
  const {pacingHash: _pacingHash, ...payload} = pacing || {};
  return sha256(canonical(payload));
}

export function validateShotPacing(pacing) {
  if (!isPlain(pacing) || JSON.stringify(Object.keys(pacing).sort()) !== JSON.stringify(["pacingHash", "schemaVersion", "sections", "source"].sort())) return {ok: false, errors: ["shot pacing has an invalid shape"]};
  const errors = [];
  if (pacing.schemaVersion !== "ShotPacingV1") errors.push("shot pacing schemaVersion must be ShotPacingV1");
  if (!isPlain(pacing.source) || JSON.stringify(Object.keys(pacing.source).sort()) !== JSON.stringify(["path", "sha256"].sort()) || typeof pacing.source.path !== "string" || !pacing.source.path || !HEX.test(pacing.source.sha256 || "")) errors.push("shot pacing source binding is invalid");
  if (!isPlain(pacing.sections) || JSON.stringify(Object.keys(pacing.sections).sort()) !== JSON.stringify([...SHOT_PACING_SECTIONS].sort())) { errors.push("shot pacing must declare hook_0_30s, build_30_120s, body and final_60s"); return {ok: false, errors}; }
  for (const section of SHOT_PACING_SECTIONS) {
    const row = pacing.sections[section];
    if (!isPlain(row) || JSON.stringify(Object.keys(row).sort()) !== JSON.stringify(["minMs", "targetMs", "maxMs"].sort()) || ![row.minMs, row.targetMs, row.maxMs].every(Number.isSafeInteger) || row.minMs <= 0 || row.targetMs <= 0 || row.maxMs <= 0 || row.minMs >= row.targetMs || row.targetMs > row.maxMs) errors.push(`shot pacing ${section} band is invalid`);
    else if (row.maxMs < 2 * row.minMs) errors.push(`shot pacing ${section} band cannot split feasibly (maxMs < 2 x minMs)`);
  }
  if (pacing.pacingHash !== shotPacingHash(pacing)) errors.push("shot pacing hash is stale");
  return {ok: errors.length === 0, errors};
}

export function buildShotPacing({standards, sourcePath, sourceSha256} = {}) {
  if (typeof sourcePath !== "string" || !sourcePath || !HEX.test(sourceSha256 || "")) throw fail("MISSING_FIELD", "shot pacing source binding is missing");
  const sections = {};
  for (const section of SHOT_PACING_SECTIONS) {
    const metric = standards?.metrics?.[SHOT_LENGTH_METRIC_PREFIX + section], distribution = metric?.competitorDistribution;
    if (distribution?.status !== "measured" || !Number.isInteger(distribution.n) || distribution.n < 1 || ![distribution.median, distribution.p75, metric?.hardGate?.floor].every(Number.isFinite)) throw fail("SCHEMA_MISMATCH", `channel standards metric ${SHOT_LENGTH_METRIC_PREFIX + section} is missing or not measured`);
    sections[section] = {minMs: Math.round(metric.hardGate.floor * 1000), targetMs: Math.round(distribution.median * 1000), maxMs: Math.round(distribution.p75 * 1000)};
  }
  const pacing = {schemaVersion: "ShotPacingV1", source: {path: sourcePath, sha256: sourceSha256}, sections};
  pacing.pacingHash = shotPacingHash(pacing);
  const check = validateShotPacing(pacing);
  if (!check.ok) throw fail("SCHEMA_MISMATCH", `measured shot pacing is unusable: ${check.errors.join("; ")}`);
  return pacing;
}

export function loadFrozenShotPacing(context) {
  const attachComplianceCeiling = pacing => {
    const frozen = context?.runConfig?.inputHashes?.["build/config/platform_compliance_policy.json"];
    if (!frozen) return pacing;
    if (typeof context.root !== "string" || !context.root) throw fail("MISSING_FIELD", "P03 platform compliance needs the project root");
    const policyFile = path.resolve(context.root, "build/config/platform_compliance_policy.json");
    const bytes = fs.readFileSync(policyFile);
    if (`sha256:${sha256(bytes)}` !== frozen) throw fail("STALE_CHECKPOINT", "P03 platform compliance policy changed after P00");
    const compliance = loadPlatformCompliance({root: context.root, profile: context.profile});
    const maxShotMs = compliance.policy?.originality?.maxThirdPartyShotMs;
    if (!Number.isSafeInteger(maxShotMs) || maxShotMs <= 0) throw fail("SCHEMA_MISMATCH", "P03 platform compliance maxThirdPartyShotMs is invalid");
    const bound = {...pacing};
    Object.defineProperty(bound, "__maxShotMs", {value: maxShotMs, enumerable: false});
    return bound;
  };
  const injected = context?.services?.shotPacing;
  if (injected !== undefined) { const check = validateShotPacing(injected); if (!check.ok) throw fail("SCHEMA_MISMATCH", `injected shot pacing is invalid: ${check.errors.join("; ")}`); return attachComplianceCeiling(injected); }
  const root = context?.root, frozen = context?.runConfig?.inputHashes;
  if (typeof root !== "string" || !root || !isPlain(frozen)) throw fail("MISSING_FIELD", "P03 shot pacing needs the project root and the P00 RunConfig input hashes");
  const verify = (rel, label) => {
    const file = path.resolve(root, rel);
    if (!file.startsWith(path.resolve(root) + path.sep)) throw fail("SCHEMA_MISMATCH", `P03 shot pacing ${label} path escapes the project root`);
    if (!frozen[rel]) throw fail("MISSING_FIELD", `P03 shot pacing ${label} was not frozen by P00: ${rel}`);
    if (!fs.existsSync(file)) throw fail("MISSING_FIELD", `P03 shot pacing ${label} was not found: ${rel}`);
    const bytes = fs.readFileSync(file);
    if (`sha256:${sha256(bytes)}` !== frozen[rel]) throw fail("STALE_CHECKPOINT", `P03 shot pacing ${label} changed after P00: ${rel}`);
    return bytes;
  };
  let profile;
  try { profile = JSON.parse(verify("build/intelligence/channel_profile.json", "channel profile")); } catch (error) { if (error.code) throw error; throw fail("SCHEMA_MISMATCH", "P03 frozen channel profile is not valid JSON"); }
  const standardsFile = resolveChannelStandardsPath(root, profile);
  if (!standardsFile) throw fail("MISSING_FIELD", "P03 shot pacing requires channel standards: the frozen channel profile names no channel_id or channel_standards_file");
  const rel = path.relative(path.resolve(root), standardsFile).replaceAll("\\", "/"), standardsBytes = verify(rel, "channel standards");
  let standards;
  try { standards = loadChannelStandards(root, profile, {required: true}); } catch (error) { throw fail("SCHEMA_MISMATCH", `P03 channel standards are invalid: ${error.message}`); }
  if (standards.__sha256 !== sha256(standardsBytes)) throw fail("STALE_CHECKPOINT", `P03 shot pacing channel standards changed after P00: ${rel}`);
  return attachComplianceCeiling(buildShotPacing({standards, sourcePath: rel, sourceSha256: sha256(standardsBytes)}));
}

export function shotBandFor({shotPacing, presentationStartMs, durationMs} = {}) {
  if (![presentationStartMs, durationMs].every(value => Number.isFinite(value) && value >= 0)) throw fail("SCHEMA_MISMATCH", "shot band inputs are malformed");
  const section = sectionName(presentationStartMs / 1000, durationMs / 1000), row = shotPacing?.sections?.[section];
  if (!row) throw fail("SCHEMA_MISMATCH", `shot pacing has no ${section} band`);
  return {section, minMs: row.minMs, targetMs: row.targetMs, maxMs: row.maxMs};
}

export function planBeatShots({wordStartsMs, presentationStartMs, presentationEndMs, band, maxShotMs = null} = {}) {
  if (!Array.isArray(wordStartsMs) || !wordStartsMs.length || wordStartsMs.some((value, index) => !Number.isSafeInteger(value) || index > 0 && value < wordStartsMs[index - 1]) || !Number.isSafeInteger(presentationStartMs) || !Number.isSafeInteger(presentationEndMs) || presentationStartMs < 0 || presentationStartMs > wordStartsMs[0] || presentationEndMs <= wordStartsMs.at(-1) || ![band?.minMs, band?.targetMs, band?.maxMs].every(Number.isSafeInteger) || band.minMs <= 0 || band.minMs >= band.targetMs || band.targetMs > band.maxMs || band.maxMs < 2 * band.minMs) throw fail("SCHEMA_MISMATCH", "beat shot plan inputs are malformed");
  if (maxShotMs !== null && (!Number.isSafeInteger(maxShotMs) || maxShotMs <= 0)) throw fail("SCHEMA_MISMATCH", "maximum shot duration is malformed");
  if (maxShotMs !== null) {
    const pacingShots = planBeatShots({wordStartsMs, presentationStartMs, presentationEndMs, band});
    const shots = [];
    for (let shotIndex = 0; shotIndex < pacingShots.length; shotIndex++) {
      const pacingShot = pacingShots[shotIndex], endWordIndex = pacingShots[shotIndex + 1]?.firstWordIndex ?? wordStartsMs.length;
      let firstWordIndex = pacingShot.firstWordIndex, startMs = pacingShot.presentationStartMs;
      while (pacingShot.presentationEndMs - startMs > maxShotMs) {
        const ceiling = startMs + maxShotMs;
        let cutIndex = -1;
        for (let index = firstWordIndex + 1; index < endWordIndex && wordStartsMs[index] <= ceiling; index++)
          if (wordStartsMs[index] > startMs) cutIndex = index;
        if (cutIndex >= 0) {
          const cutMs = wordStartsMs[cutIndex];
          shots.push({firstWordIndex, presentationStartMs: startMs, presentationEndMs: cutMs});
          firstWordIndex = cutIndex; startMs = cutMs;
          continue;
        }
        const nextIndex = wordStartsMs.findIndex((value, index) => index > firstWordIndex && index < endWordIndex && value > ceiling);
        if (nextIndex >= 0) {
          const cutMs = wordStartsMs[nextIndex];
          shots.push({firstWordIndex, presentationStartMs: startMs, presentationEndMs: cutMs, ceilingUncut: true});
          firstWordIndex = nextIndex; startMs = cutMs;
        } else {
          shots.push({firstWordIndex, presentationStartMs: startMs, presentationEndMs: pacingShot.presentationEndMs, ceilingUncut: true});
          startMs = pacingShot.presentationEndMs;
        }
      }
      if (startMs < pacingShot.presentationEndMs) shots.push({firstWordIndex, presentationStartMs: startMs, presentationEndMs: pacingShot.presentationEndMs});
    }
    return shots;
  }
  const D = presentationEndMs - presentationStartMs;
  if (D <= band.maxMs) return [{firstWordIndex: 0, presentationStartMs, presentationEndMs}];
  const n = Math.min(Math.floor(D / band.minMs), Math.max(Math.ceil(D / band.maxMs), Math.round(D / band.targetMs)));
  const cuts = []; let prev = presentationStartMs;
  for (let k = 1; k < n; k++) {
    const ideal = presentationStartMs + Math.round(k * D / n); let best = null;
    for (let i = 1; i < wordStartsMs.length; i++) {
      const w = wordStartsMs[i];
      if (w <= wordStartsMs[i - 1] || w <= prev || w - prev < band.minMs || presentationEndMs - w < band.minMs) continue;
      const d = Math.abs(w - ideal);
      if (best === null || d < best.d) best = {i, w, d};
    }
    if (best) { cuts.push(best); prev = best.w; }
  }
  const starts = [presentationStartMs, ...cuts.map(c => c.w)], first = [0, ...cuts.map(c => c.i)];
  return starts.map((start, k) => ({firstWordIndex: first[k], presentationStartMs: start, presentationEndMs: k + 1 < starts.length ? starts[k + 1] : presentationEndMs}));
}
