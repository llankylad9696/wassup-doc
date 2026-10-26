import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {analyzeRemotionVideo, renderRemotionSidecar} from "./lib/remotion_sidecar_render.mjs";
import {REMOTION_CATALOG_INDEX_REL, REMOTION_QUALIFICATION_DIR_REL, remotionPackageLockHash, remotionQualifierImplementationHash} from "./lib/remotion_catalog.mjs";

const HASH = /^[a-f0-9]{64}$/i;
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isolationArgs = [
  "--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE localhost,EXCLUDE 127.0.0.1,EXCLUDE ::1",
  "--proxy-server=http://127.0.0.1:9",
  "--proxy-bypass-list=localhost;127.0.0.1;[::1]",
  "--disable-background-networking",
  "--disable-webrtc",
];
const atomicJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, {flag: "wx"});
  fs.renameSync(temp, file);
};

function evidencePath(root, relative) {
  if (typeof relative !== "string" || !relative || path.isAbsolute(relative) || path.win32.isAbsolute(relative) || relative.replaceAll("\\", "/").split("/").includes("..")) return null;
  const base = path.resolve(root), file = path.resolve(base, relative);
  return file.startsWith(`${base}${path.sep}`) && fs.existsSync(file) ? file : null;
}

function licenseEvidenceCheck(root, item) {
  if (item?.licenseVerified !== true || !item.licenseEvidencePath) return {pass: false, reason: "license-unverified"};
  const file = evidencePath(root, item.licenseEvidencePath);
  if (!file) return {pass: false, reason: "license-evidence-missing"};
  const isPermissive = ["MIT", "MIT-0"].includes(String(item.license || "").toUpperCase());
  let grantPass = false;
  if (item.licenseBasis === "remotion-free-license") {
    try {
      const registry = JSON.parse(fs.readFileSync(path.join(root, "build/config/licence_grants.json"), "utf8"));
      grantPass = (registry.grants || []).some(row => row.id === item.licenseBasis && /official Remotion packages/.test(row.scope || ""));
    } catch {}
  }
  return {pass: isPermissive || grantPass, reason: isPermissive ? null : grantPass ? null : "license-not-MIT-MIT-0-or-current-grant",
    evidencePath: item.licenseEvidencePath, evidenceSha256: sha256(fs.readFileSync(file))};
}

function placeholderCheck(value) {
  const strings = [];
  const visit = current => {
    if (typeof current === "string") strings.push(current);
    else if (Array.isArray(current)) for (const row of current) visit(row);
    else if (object(current)) for (const row of Object.values(current)) visit(row);
  };
  visit(value);
  const matches = strings.filter(text => /\b(?:placeholder|lorem ipsum|todo|replace me|sample text|insert text|your text here)\b/i.test(text));
  return {pass: matches.length === 0, reason: matches.length ? "residual-placeholder-in-bound-props" : null, count: matches.length};
}

function networkCheck(result) {
  const args = new Set(result?.networkIsolationArgs || []);
  const missing = isolationArgs.filter(value => !args.has(value));
  const gpuArgs = result?.browserGpuArgs || [];
  const gpu = gpuArgs.some(value => /gpu/i.test(value)) && gpuArgs.some(value => /angle/i.test(value));
  return {pass: missing.length === 0 && gpu, reason: missing.length ? "browser-network-isolation-missing" : !gpu ? "browser-gpu-flags-missing" : null, missing, gpu};
}

function sourcePathsForItem(root, item) {
  const sourceRoot = evidencePath(root, item?.sourceRootRelative || "");
  if (!sourceRoot) return {sourceRoot: null, files: []};
  const files = [];
  for (const relative of Array.isArray(item.scanFiles) ? item.scanFiles : []) {
    if (typeof relative !== "string" || !relative || path.isAbsolute(relative) || path.win32.isAbsolute(relative)
      || relative.replaceAll("\\", "/").split("/").some(part => !part || part === "." || part === "..")) continue;
    const file = path.resolve(sourceRoot, relative);
    if (file.startsWith(`${sourceRoot}${path.sep}`) && fs.existsSync(file) && fs.statSync(file).isFile()) files.push(file);
  }
  return {sourceRoot, files};
}

export function scanRemotionDeterminism({root = process.cwd(), item} = {}) {
  const {sourceRoot, files} = sourcePathsForItem(root, item);
  if (!sourceRoot || !files.length) {
    const failure = {pass: false, reason: "item-source-files-unavailable", evidence: []};
    return {pass: false, criteria: {sourceFiles: failure, mathRandom: failure, wallClock: failure, frameIndependentScheduling: failure, cssMotion: failure, cssImageMotion: failure, fonts: failure, asyncAssets: failure}, sourceHash: null};
  }
  const rows = files.map(file => ({path: path.relative(sourceRoot, file).replaceAll("\\", "/"), text: fs.readFileSync(file, "utf8")}));
  const source = rows.map(row => row.text).join("\n");
  const matches = pattern => rows.flatMap(row => [...row.text.matchAll(pattern)].map(match => ({file: row.path, token: match[0].slice(0, 100)})));
  const makeCheck = (evidence, reason) => ({pass: evidence.length === 0, reason: evidence.length ? reason : null, evidence});
  const random = matches(/\bMath\s*\.\s*random\s*\(/g);
  const wallClock = matches(/\bDate\s*\.\s*now\s*\(|\bnew\s+Date\s*\(|\bperformance\s*\.\s*now\s*\(/g);
  const scheduling = matches(/\brequestAnimationFrame\s*\(|\bsetTimeout\s*\(|\bsetInterval\s*\(/g);
  const cssMotion = matches(/\b(?:animation(?:-[\w-]+)?|transition(?:-[\w-]+)?)\s*:/gi);
  const imageMotion = rows.flatMap(row => /\b(?:background-image|mask-image|backgroundImage|maskImage)\s*:/i.test(row.text)
    && /\b(?:animation(?:-[\w-]+)?|transition(?:-[\w-]+)?)\s*:/i.test(row.text)
    ? [{file: row.path, token: "background-image or mask-image combined with animation/transition"}] : []);
  const fontUse = /@font-face|\bfontFamily\b|\bfont-family\s*:|\bloadFont\s*\(|\bFontFace\s*\(/i.test(source);
  const fontPackage = /@remotion\/(?:fonts|google-fonts)/.test(source);
  const fontWait = /\b(?:delayRender|useDelayRender)\s*\(/.test(source);
  const fonts = {pass: !fontUse || fontPackage && fontWait,
    reason: !fontUse ? null : !fontPackage ? "font-loading-does-not-use-an-approved-Remotion-font-package" : !fontWait ? "font-loading-is-not-gated-by-delayRender" : null,
    status: fontUse ? "checked" : "not-applicable", usesApprovedPackage: fontPackage, waitsForRender: fontWait,
    evidence: fontUse ? rows.filter(row => /@font-face|\bfontFamily\b|\bfont-family\s*:|\bloadFont\s*\(|\bFontFace\s*\(|@remotion\/(?:fonts|google-fonts)|\b(?:delayRender|useDelayRender)\s*\(/i.test(row.text)).map(row => row.path) : []};
  const asyncAssets = matches(/\bfetch\s*\(|\bnew\s+Image\s*\(|\b(?:load|onload)\s*=|\bloadFont\s*\(/g);
  const renderWait = /\b(?:delayRender|useDelayRender)\s*\(/.test(source);
  const assetCheck = {pass: asyncAssets.length === 0 || renderWait,
    reason: asyncAssets.length > 0 && !renderWait ? "asynchronous-assets-are-not-gated-by-delayRender" : null,
    status: asyncAssets.length ? "checked" : "not-applicable", waitsForRender: renderWait, evidence: asyncAssets};
  const sourceHash = sha256(JSON.stringify(rows.map(row => [row.path, sha256(row.text)])));
  const criteria = {
    sourceFiles: {pass: true, reason: null, files: rows.map(row => row.path), sourceHash},
    mathRandom: makeCheck(random, "Math.random-is-not-deterministic-use-remotion-random"),
    wallClock: makeCheck(wallClock, "wall-clock-time-is-not-frame-deterministic"),
    frameIndependentScheduling: makeCheck(scheduling, "timer-or-animation-frame-scheduling-is-not-remotion-frame-driven"),
    cssMotion: makeCheck(cssMotion, "CSS-animation-or-transition-is-not-frame-driven"),
    cssImageMotion: makeCheck(imageMotion, "background-image-or-mask-image-animation-is-not-frame-driven"),
    fonts,
    asyncAssets: assetCheck,
  };
  return {pass: Object.values(criteria).every(check => check.pass), criteria, sourceHash};
}

function appendFailure(failures, check, failureClass, message) {
  if (!check?.pass) failures.push({class: failureClass, reason: check?.reason || message});
}

export async function qualifyRemotionItem({
  root = process.cwd(), item, renderer = renderRemotionSidecar, analyze = analyzeRemotionVideo, now = () => new Date(),
} = {}) {
  const implementationHash = remotionQualifierImplementationHash(root), packageLockHash = remotionPackageLockHash(root), failures = [];
  const checks = {
    license: licenseEvidenceCheck(root, item),
    placeholder: placeholderCheck(item?.defaultProps || {}),
    sourceDeterminism: scanRemotionDeterminism({root, item}),
  };
  const runId = crypto.randomUUID();
  const runRootRel = `build/runtime/remotion_qualification_tmp/${item?.id || "invalid"}/${runId}`;
  const runRoot = path.join(root, ...runRootRel.split("/"));
  const rendered = [];
  try {
    if (!safeQualificationItem(item)) throw Object.assign(new Error("Remotion qualification item is malformed"), {code: "REMOTION_ITEM_INVALID"});
    fs.mkdirSync(runRoot, {recursive: true});
    const props = structuredClone(item.defaultProps || {});
    for (const attempt of [1, 2]) {
      const outputRel = `${runRootRel}/render-${attempt}.mp4`, outputPath = path.join(root, ...outputRel.split("/"));
      const result = await renderer({root, item, props, width: item.width, height: item.height, fps: item.fps, durationInFrames: item.durationInFrames, outputPath});
      const analysis = await analyze({root, file: outputRel, sampleDir: `${runRootRel}/frames-${attempt}`});
      rendered.push({result, analysis});
    }
    checks.network = networkCheck(rendered[0].result);
    checks.render = {pass: rendered.every(row => row.result?.status === "rendered" && HASH.test(String(row.result.sha256 || "")) && HASH.test(String(row.result.itemHash || "")) && row.result.itemHash === item.itemHash), reason: null};
    if (!checks.render.pass) checks.render.reason = "render-output-or-item-hash-invalid";
    const firstHashes = rendered[0].analysis.frameHashes, secondHashes = rendered[1].analysis.frameHashes;
    const sameFrameHashes = Array.isArray(firstHashes) && Array.isArray(secondHashes) && firstHashes.length === secondHashes.length
      && firstHashes.every((hash, index) => hash === secondHashes[index]);
    checks.determinism = {pass: checks.sourceDeterminism.pass && sameFrameHashes,
      reason: !checks.sourceDeterminism.pass ? "static-source-determinism-scan-failed" : sameFrameHashes ? null : "decoded-frame-comparison-mismatch",
      sourceCriteria: checks.sourceDeterminism.criteria,
      frameComparison: {pass: sameFrameHashes, reason: sameFrameHashes ? null : "decoded-frame-hash-sequence-differs",
        firstFrameHashes: firstHashes, secondFrameHashes: secondHashes,
        firstFingerprint: rendered[0].analysis.fingerprint, secondFingerprint: rendered[1].analysis.fingerprint},
      firstFingerprint: rendered[0].analysis.fingerprint, secondFingerprint: rendered[1].analysis.fingerprint};
    checks.nonBlank = {pass: rendered.every(row => row.analysis.nonBlank === true && Array.isArray(row.analysis.samples) && row.analysis.samples.length > 0), reason: null};
    if (!checks.nonBlank.pass) checks.nonBlank.reason = "alpha-aware-frame-sample-is-blank";
    checks.placeholderRender = placeholderCheck([item.defaultProps, ...rendered.map(row => row.result?.inputProps || row.result?.boundProps || {})]);
  } catch (error) {
    checks.render = {pass: false, reason: String(error?.code || error?.message || "Remotion render failed").slice(0, 300)};
    checks.network ||= {pass: false, reason: error?.code === "REMOTION_NETWORK_DECLARED" ? "composition-network-api-declared" : "network-isolation-not-proven"};
    checks.determinism ||= {pass: false, reason: "two-identical-renders-not-completed"};
    checks.nonBlank ||= {pass: false, reason: "rendered-frame-analysis-not-completed"};
    checks.placeholderRender ||= {pass: false, reason: "rendered-props-not-checked"};
  } finally {
    if (fs.existsSync(runRoot)) fs.rmSync(runRoot, {recursive: true, force: true, maxRetries: 10, retryDelay: 100});
  }
  appendFailure(failures, checks.license, "policy-rights", "licence was not verified");
  appendFailure(failures, checks.sourceDeterminism, "determinism", "static Remotion determinism requirements failed");
  appendFailure(failures, checks.placeholder, "placeholder", "bound props contain a residual placeholder");
  appendFailure(failures, checks.placeholderRender, "placeholder", "render props contain a residual placeholder");
  appendFailure(failures, checks.network, "network", "Remotion render did not prove network isolation");
  appendFailure(failures, checks.render, "render", "Remotion render failed");
  appendFailure(failures, checks.determinism, "determinism", "Remotion render was not frame-deterministic");
  appendFailure(failures, checks.nonBlank, "non-blank", "Remotion render was blank");
  const record = {
    schemaVersion: 1,
    name: item?.id || "invalid",
    kind: "remotion-sidecar-qualification",
    status: failures.length ? "FAIL" : "PASS",
    failureClass: failures[0]?.class || null,
    failures,
    checks,
    itemHash: item?.itemHash || null,
    implementationHash,
    packageLockHash,
    qualifiedAt: now().toISOString(),
    calculatedMetadata: rendered[0]?.result?.selectedMetadata || null,
    renders: rendered.map(row => ({sha256: row.result.sha256, frameFingerprint: row.analysis.fingerprint, frameCount: row.analysis.frameCount,
      frameHashes: row.analysis.frameHashes, frameSheet: row.analysis.frameSheet, frameSheetSha256: row.analysis.frameSheetSha256,
      selectedMetadata: row.result.selectedMetadata || null})),
  };
  return record;
}

function safeQualificationItem(item) {
  return object(item) && /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(String(item.id || "")) && item.kind === "remotion-sidecar"
    && HASH.test(String(item.itemHash || "")) && object(item.propsSchema) && object(item.propsSchema.properties)
    && object(item.defaultProps) && Number.isInteger(item.width) && Number.isInteger(item.height) && Number.isInteger(item.fps)
    && Number.isInteger(item.durationInFrames) && item.licenseVerified === true;
}

export async function qualifyRemotionItems({root = process.cwd(), only = [], renderer = renderRemotionSidecar, analyze = analyzeRemotionVideo, now = () => new Date()} = {}) {
  const indexPath = path.join(root, ...REMOTION_CATALOG_INDEX_REL.split("/"));
  if (!fs.existsSync(indexPath)) throw new Error(`Remotion qualification index is missing: ${REMOTION_CATALOG_INDEX_REL}`);
  const index = JSON.parse(fs.readFileSync(indexPath, "utf8"));
  if (index.kind !== "remotion-catalog-index" || !Array.isArray(index.items)) throw new Error("Remotion qualification index is malformed");
  const requested = new Set(only.map(value => String(value).toLowerCase()));
  let items = requested.size ? index.items.filter(item => requested.has(String(item.id).toLowerCase())) : index.items;
  if (requested.size && items.length !== requested.size) throw new Error(`unknown Remotion item ids: ${[...requested].filter(id => !items.some(item => String(item.id).toLowerCase() === id)).join(", ")}`);
  const dir = path.join(root, ...REMOTION_QUALIFICATION_DIR_REL.split("/"));
  const records = [];
  for (const item of items) {
    const record = await qualifyRemotionItem({root, item, renderer, analyze, now});
    atomicJson(path.join(dir, `${item.id}.json`), record);
    records.push(record);
    process.stdout.write(`REMOTION_QUALIFY item=${item.id} status=${record.status}\n`);
  }
  return {pass: records.filter(row => row.status === "PASS").length, fail: records.filter(row => row.status === "FAIL").length, total: records.length, records};
}

function parseArgs(argv) {
  const options = {only: []};
  for (let index = 0; index < argv.length; index++) {
    if (argv[index] === "--only" || argv[index] === "--items") options.only.push(...String(argv[++index] || "").split(/[\s,]+/).filter(Boolean));
    else if (argv[index] === "--help" || argv[index] === "-h") options.help = true;
    else throw new Error(`unknown argument: ${argv[index]}`);
  }
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) { process.stdout.write("Usage: node build/tools/qualify_remotion_items.mjs [--only <item[,item...]>]\n"); return; }
  const result = await qualifyRemotionItems({only: options.only});
  process.stdout.write(`REMOTION_QUALIFY pass=${result.pass} fail=${result.fail} total=${result.total}\n`);
  if (result.fail) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch(error => { process.stderr.write(`${String(error?.message || error).replace(/[\r\n]+/g, " ")}\n`); process.exitCode = 1; });
}
