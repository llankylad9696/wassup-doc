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

function appendFailure(failures, check, failureClass, message) {
  if (!check?.pass) failures.push({class: failureClass, reason: check?.reason || message});
}

export async function qualifyRemotionItem({
  root = process.cwd(), item, renderer = renderRemotionSidecar, analyze = analyzeRemotionVideo, now = () => new Date(),
} = {}) {
  const implementationHash = remotionQualifierImplementationHash(root), packageLockHash = remotionPackageLockHash(root), failures = {};
  const checks = {
    license: licenseEvidenceCheck(root, item),
    placeholder: placeholderCheck(item?.defaultProps || {}),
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
    checks.determinism = {pass: rendered[0].analysis.fingerprint === rendered[1].analysis.fingerprint && Array.isArray(rendered[0].analysis.frameHashes) && rendered[0].analysis.frameHashes.length === rendered[1].analysis.frameHashes.length,
      reason: rendered[0].analysis.fingerprint === rendered[1].analysis.fingerprint ? null : "decoded-frame-fingerprint-mismatch",
      firstFingerprint: rendered[0].analysis.fingerprint, secondFingerprint: rendered[1].analysis.fingerprint};
    checks.nonBlank = {pass: rendered.every(row => row.analysis.nonBlank === true && Array.isArray(row.analysis.samples) && row.analysis.samples.length > 0), reason: null};
    if (!checks.nonBlank.pass) checks.nonBlank.reason = "alpha-aware-frame-sample-is-blank";
    checks.placeholderRender = placeholderCheck([item.defaultProps, ...rendered.map(row => row.result?.boundProps || {})]);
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
    renders: rendered.map(row => ({sha256: row.result.sha256, frameFingerprint: row.analysis.fingerprint, frameCount: row.analysis.frameCount})),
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

