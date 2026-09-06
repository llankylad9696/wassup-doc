import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {
  evaluateOperatorRealAcceptance,
  OPERATOR_REAL_CHANNEL,
  OPERATOR_REAL_EPISODE,
  projectOperatorState,
} from "./operator_control.mjs";

export const OPERATOR_UI_ACCEPTANCE_RECEIPT = "build/runtime/acceptance/build1-goal/operator-ui.json";
export const OPERATOR_UI_ADOPTION_PROTOCOL = "loopback-http-ui-v1";
export const OPERATOR_UI_HEADLESS_ACCEPTANCE_PROTOCOL = "puppeteer-core-hyperframes-chrome-v1";
export const OPERATOR_UI_EVIDENCE_PATHS = Object.freeze([
  "build/tools/lib/operator_ui.mjs",
  "build/tools/lib/operator_ui_adoption.mjs",
  "build/tools/lib/operator_ui_acceptance.mjs",
  "build/tools/operator_ui.mjs",
  "build/tools/operator_ui_acceptance.mjs",
  "build/tools/operator_control.mjs",
  "build/tools/lib/operator_control.mjs",
  "build/tools/lib/build1_goal_completion.mjs",
  "build/tools/test_operator_ui_acceptance.mjs",
  "build/audit/production_readiness_registry.json",
  "package.json",
]);

const SHA256_RE = /^[a-f0-9]{64}$/i;
const COMMIT_RE = /^[a-f0-9]{40}$/i;
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const json = file => JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));

function exactRealEp002Prerequisite(acceptance) {
  const passed = acceptance?.passed;
  if (acceptance?.eligible !== true || acceptance?.episode !== OPERATOR_REAL_EPISODE || acceptance?.channel !== OPERATOR_REAL_CHANNEL ||
      !String(passed?.jobId || "").trim() || !SHA256_RE.test(String(passed?.contextId || "")) ||
      passed?.channel !== OPERATOR_REAL_CHANNEL || !COMMIT_RE.test(String(passed?.engineCommit || "")) ||
      !SHA256_RE.test(String(passed?.engineFingerprint || "")) || !SHA256_RE.test(String(passed?.proofSealSha256 || ""))) return null;
  const identity = {
    episode: OPERATOR_REAL_EPISODE,
    channel: OPERATOR_REAL_CHANNEL,
    jobId: String(passed.jobId),
    contextId: String(passed.contextId).toLowerCase(),
    engineCommit: String(passed.engineCommit).toLowerCase(),
    engineFingerprint: String(passed.engineFingerprint).toLowerCase(),
    proofSealSha256: String(passed.proofSealSha256).toLowerCase(),
  };
  return {...identity, proofBindingSha256: sha(JSON.stringify(identity))};
}

function atomicJson(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

function git(root, args) {
  return spawnSync("git", ["-c", `safe.directory=${path.resolve(root)}`, ...args], {
    cwd: root,
    encoding: "utf8",
    windowsHide: true,
    shell: false,
  });
}

export function currentOperatorUiGitHead(root = process.cwd()) {
  const result = git(root, ["rev-parse", "HEAD"]);
  const head = result.status === 0 ? String(result.stdout || "").trim().toLowerCase() : null;
  return COMMIT_RE.test(String(head || "")) ? head : null;
}

function evidenceBindings(root) {
  return OPERATOR_UI_EVIDENCE_PATHS.map(relative => {
    const file = path.join(root, ...relative.split("/"));
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`operator UI adoption evidence is missing: ${relative}`);
    return {path: relative, sha256: sha(fs.readFileSync(file))};
  });
}

export function assertOperatorUiSourcesAtHead(root) {
  for (const relative of OPERATOR_UI_EVIDENCE_PATHS) {
    const tracked = git(root, ["ls-files", "--error-unmatch", "--", relative]);
    if (tracked.status !== 0) throw new Error(`operator UI adoption refused because protected UI/control source is not committed at HEAD: ${relative}`);
    const expected = git(root, ["rev-parse", `HEAD:${relative}`]);
    const actual = git(root, ["hash-object", `--path=${relative}`, relative]);
    if (expected.status !== 0 || actual.status !== 0 || String(expected.stdout || "").trim() !== String(actual.stdout || "").trim()) {
      throw new Error(`operator UI adoption refused because protected UI/control source differs from current HEAD: ${relative}`);
    }
  }
}

export function validateOperatorUiAdoptionReceipt({
  root = process.cwd(), receipt = null, head = null,
  realAcceptanceEvaluator = evaluateOperatorRealAcceptance,
} = {}) {
  const file = path.join(root, ...OPERATOR_UI_ACCEPTANCE_RECEIPT.split("/"));
  let doc = receipt;
  if (!doc && fs.existsSync(file)) {
    try { doc = json(file); } catch { doc = null; }
  }
  const failures = [];
  if (!doc || doc.schemaVersion !== 1 || doc.kind !== "operator-ui-usable-end-state" || doc.status !== "PASS") failures.push("operator UI adoption receipt is missing or malformed");
  if (doc?.adoption?.protocol !== OPERATOR_UI_ADOPTION_PROTOCOL) failures.push("operator UI adoption protocol is missing or invalid");
  if (doc?.adoption?.pageControlActivated !== true) failures.push("operator UI adoption requires the page adoption control to be activated");
  if (doc?.adoption?.productionProven !== false) failures.push("operator UI adoption receipt may never claim production-proven state");
  if (!SHA256_RE.test(String(doc?.adoption?.snapshotSha256 || ""))) failures.push("operator UI adoption is not bound to a canonical operator snapshot hash");
  if (!String(doc?.adoption?.serverInstanceId || "").match(/^[A-Za-z0-9._:-]{8,160}$/)) failures.push("operator UI adoption server instance identity is malformed");
  if (!Number.isFinite(Date.parse(String(doc?.adoption?.observedAt || "")))) failures.push("operator UI adoption observation time is invalid");
  if (!Array.isArray(doc?.checks) || !doc.checks.length || doc.checks.some(check => check?.status !== "PASS")) failures.push("operator UI adoption deterministic check set is incomplete");
  if (!COMMIT_RE.test(String(doc?.gitHead || ""))) failures.push("operator UI adoption is not bound to a Git commit");
  if (head && String(doc?.gitHead || "").toLowerCase() !== String(head).toLowerCase()) failures.push("operator UI adoption is not bound to current exact HEAD");
  const browser = doc?.headlessAcceptance;
  if (browser?.protocol !== OPERATOR_UI_HEADLESS_ACCEPTANCE_PROTOCOL) failures.push("operator UI acceptance is missing the deterministic headless-browser protocol");
  if (browser?.renderedCanonicalSections !== true) failures.push("operator UI acceptance did not verify canonical Goal/ProfilePack/Performance/Jobs/Blockers rendering");
  if (browser?.refreshRoundTrip !== true) failures.push("operator UI acceptance did not verify the Refresh HTTP round trip");
  if (browser?.adoptionHttpRoundTrip !== true) failures.push("operator UI acceptance did not verify the adoption-control HTTP round trip");
  if (browser?.runOnceClicked !== false) failures.push("operator UI acceptance must not click guarded run-once");
  if (browser?.productionEligibleAtAcceptance !== true) failures.push(`operator UI acceptance requires ${OPERATOR_REAL_CHANNEL} ${OPERATOR_REAL_EPISODE} exact-engine proof before the browser acceptance run`);
  if (!SHA256_RE.test(String(browser?.browserExecutableSha256 || ""))) failures.push("operator UI acceptance is not bound to an installed browser executable");
  if (!String(browser?.browserVersion || "").trim()) failures.push("operator UI acceptance has no observed browser version");
  let currentPrerequisite = null;
  try { currentPrerequisite = exactRealEp002Prerequisite(realAcceptanceEvaluator({root})); }
  catch (error) { failures.push(`operator UI adoption ${OPERATOR_REAL_EPISODE} prerequisite evaluation failed: ${error.message}`); }
  if (!currentPrerequisite) failures.push(`operator UI adoption requires current completed ${OPERATOR_REAL_CHANNEL} ${OPERATOR_REAL_EPISODE} proof on the exact protected engine`);
  const recordedPrerequisite = doc?.realEp002Prerequisite;
  if (!recordedPrerequisite || !Number.isFinite(Date.parse(String(recordedPrerequisite?.verifiedAt || "")))) {
    failures.push(`operator UI adoption is not ordered after verified ${OPERATOR_REAL_CHANNEL} ${OPERATOR_REAL_EPISODE} proof`);
  } else if (Number.isFinite(Date.parse(String(doc?.adoption?.observedAt || ""))) && Date.parse(recordedPrerequisite.verifiedAt) > Date.parse(doc.adoption.observedAt)) {
    failures.push(`operator UI adoption ${OPERATOR_REAL_EPISODE} prerequisite was verified after the adoption observation`);
  }
  if (currentPrerequisite) {
    for (const key of ["episode", "channel", "jobId", "contextId", "engineCommit", "engineFingerprint", "proofSealSha256", "proofBindingSha256"]) {
      if (recordedPrerequisite?.[key] !== currentPrerequisite[key]) {
        failures.push(`operator UI adoption ${OPERATOR_REAL_EPISODE} prerequisite does not match current exact production proof: ${key}`);
      }
    }
  }
  const expectedPaths = [...OPERATOR_UI_EVIDENCE_PATHS].sort();
  const actualPaths = (doc?.evidence || []).map(row => String(row?.path || "").replaceAll("\\", "/")).sort();
  if (JSON.stringify(expectedPaths) !== JSON.stringify(actualPaths)) failures.push("operator UI adoption must bind exactly the protected UI/control evidence set");
  for (const row of doc?.evidence || []) {
    const relative = String(row?.path || "").replaceAll("\\", "/");
    if (!relative || path.isAbsolute(relative) || relative.split("/").includes("..") || !SHA256_RE.test(String(row?.sha256 || ""))) {
      failures.push("operator UI adoption contains a malformed evidence binding");
      continue;
    }
    const target = path.join(root, ...relative.split("/"));
    if (!fs.existsSync(target) || !fs.statSync(target).isFile() || sha(fs.readFileSync(target)) !== String(row.sha256).toLowerCase()) failures.push(`operator UI adoption evidence is stale or missing: ${relative}`);
  }
  return {ok: failures.length === 0, failures, receipt: doc, file: OPERATOR_UI_ACCEPTANCE_RECEIPT};
}

export function recordOperatorUiAdoption({
  root = process.cwd(),
  expectedSnapshotSha256,
  serverInstanceId,
  pageControlActivated = false,
  headlessAcceptance = null,
  now = () => new Date().toISOString(),
  snapshotProvider = projectOperatorState,
  realAcceptanceEvaluator = evaluateOperatorRealAcceptance,
  head = null,
  requireHeadAlignment = true,
} = {}) {
  if (pageControlActivated !== true) throw new Error("operator UI adoption requires the page adoption control to be activated");
  if (headlessAcceptance?.protocol !== OPERATOR_UI_HEADLESS_ACCEPTANCE_PROTOCOL || headlessAcceptance?.renderedCanonicalSections !== true || headlessAcceptance?.refreshRoundTrip !== true || headlessAcceptance?.runOnceClicked !== false || headlessAcceptance?.productionEligibleAtAcceptance !== true || !SHA256_RE.test(String(headlessAcceptance?.browserExecutableSha256 || "")) || !String(headlessAcceptance?.browserVersion || "").trim()) {
    throw new Error("operator UI adoption requires deterministic headless-browser acceptance evidence");
  }
  if (!String(serverInstanceId || "").match(/^[A-Za-z0-9._:-]{8,160}$/)) throw new Error("operator UI adoption requires a valid server instance identity");
  const realEp002Prerequisite = exactRealEp002Prerequisite(realAcceptanceEvaluator({root}));
  if (!realEp002Prerequisite) throw new Error(`operator UI adoption requires completed ${OPERATOR_REAL_CHANNEL} ${OPERATOR_REAL_EPISODE} proof on the exact current protected engine before acceptance`);
  const prerequisiteVerifiedAt = now();
  if (!Number.isFinite(Date.parse(prerequisiteVerifiedAt))) throw new Error("operator UI adoption prerequisite clock returned an invalid timestamp");
  const snapshot = snapshotProvider({root});
  if (!SHA256_RE.test(String(expectedSnapshotSha256 || "")) || expectedSnapshotSha256 !== snapshot.snapshotSha256) throw new Error("operator UI adoption refused because the optimistic snapshot hash is stale or unbound");
  const gitHead = String(head || currentOperatorUiGitHead(root) || "").toLowerCase();
  if (!COMMIT_RE.test(gitHead)) throw new Error("operator UI adoption requires a current Git HEAD");
  if (requireHeadAlignment) assertOperatorUiSourcesAtHead(root);
  const evidence = evidenceBindings(root);
  const observedAt = now();
  if (!Number.isFinite(Date.parse(observedAt))) throw new Error("operator UI adoption clock returned an invalid timestamp");
  if (Date.parse(prerequisiteVerifiedAt) > Date.parse(observedAt)) throw new Error(`operator UI adoption clock regressed after real ${OPERATOR_REAL_EPISODE} prerequisite verification`);
  const receipt = {
    schemaVersion: 1,
    kind: "operator-ui-usable-end-state",
    status: "PASS",
    gitHead,
    truthBoundary: "Observed loopback UI adoption only. This receipt never marks the UI or engine PRODUCTION_PROVEN and cannot replace real production/ProfilePack/performance proof.",
    checks: [
      {id: "headless-browser-rendered-canonical-sections", status: "PASS"},
      {id: "refresh-http-roundtrip", status: "PASS"},
      {id: "adoption-control-http-roundtrip", status: "PASS"},
      {id: "canonical-operator-snapshot-bound", status: "PASS"},
      {id: "guarded-command-surface-only", status: "PASS"},
    ],
    evidence,
    realEp002Prerequisite: {...realEp002Prerequisite, verifiedAt: prerequisiteVerifiedAt},
    headlessAcceptance: {
      ...headlessAcceptance,
      adoptionHttpRoundTrip: true,
    },
    adoption: {
      protocol: OPERATOR_UI_ADOPTION_PROTOCOL,
      observedAt,
      serverInstanceId,
      snapshotSha256: snapshot.snapshotSha256,
      pageControlActivated: true,
      productionProven: false,
    },
  };
  const file = path.join(root, ...OPERATOR_UI_ACCEPTANCE_RECEIPT.split("/"));
  atomicJson(file, receipt);
  const checked = validateOperatorUiAdoptionReceipt({root, receipt, head: gitHead, realAcceptanceEvaluator});
  if (!checked.ok) throw new Error(`operator UI adoption receipt failed validation: ${checked.failures.join("; ")}`);
  return receipt;
}
