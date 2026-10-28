import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {assertValid} from "./schema_check.mjs";

// UPSTREAM-DOCS: https://hyperframes.heygen.com/packages/cli — HyperFrames failure causes use the documented render failure/recovery contract.

const POLICY_PATH = "build/config/failure_policy.json";
const KNOWN_CLASSES = new Set(["transient", "infrastructure", "input-config", "engine-defect", "creative-quality", "policy-rights", "control-flow"]);
export const HYPERFRAMES_FAILURE_CAUSES = Object.freeze(["readiness-timeout", "browser-start", "gpu", "encoder", "disk", "lint", "check", "runtime", "unknown"]);

export class UnknownFailureClassificationError extends Error {
  constructor(classification) {
    super(`unknown failure classification: ${String(classification || "<empty>")}`);
    this.name = "UnknownFailureClassificationError";
    this.code = "UNKNOWN_FAILURE_CLASSIFICATION";
    this.classification = String(classification || "");
  }
}

export function validateFailurePolicy(policy) {
  if (!policy || policy.schemaVersion !== 1 || !policy.classes || !policy.classifications || !Array.isArray(policy.auditSources) || !Array.isArray(policy.auditExclusions)) {
    throw new Error("failure taxonomy is missing or malformed");
  }
  const hyperframesCauses = policy.hyperframes?.causes;
  if (!hyperframesCauses || typeof hyperframesCauses !== "object" || Array.isArray(hyperframesCauses) ||
      JSON.stringify(Object.keys(hyperframesCauses).sort()) !== JSON.stringify([...HYPERFRAMES_FAILURE_CAUSES].sort()))
    throw new Error("failure taxonomy HyperFrames causes are missing or malformed");
  for (const cause of HYPERFRAMES_FAILURE_CAUSES) {
    const row = hyperframesCauses[cause], retry = ["readiness-timeout", "browser-start"].includes(cause) ? 1 : 0;
    if (!row || row.retry !== retry || row.requiresFreshBrowser !== (retry === 1) || typeof row.citation !== "string" || !row.citation.trim())
      throw new Error(`failure taxonomy HyperFrames retry policy is malformed: ${cause}`);
  }
  const excludedPaths = new Set();
  for (const row of policy.auditExclusions) {
    if (!row || typeof row.path !== "string" || !row.path || typeof row.reason !== "string" || !row.reason.trim() || excludedPaths.has(row.path)) throw new Error("failure taxonomy audit exclusion is malformed or duplicated");
    excludedPaths.add(row.path);
  }
  if (policy.auditSources.some(source => excludedPaths.has(source))) throw new Error("failure taxonomy audit source is also excluded");
  for (const [name, row] of Object.entries(policy.classifications)) {
    if (!row || !KNOWN_CLASSES.has(row.class) || !Array.isArray(row.source) || !row.source.length) {
      throw new Error(`failure taxonomy row is malformed: ${name}`);
    }
    if (row.recovery && (row.class !== "transient" || row.recovery.kind !== "refresh-prerequisite-before-retry" ||
        row.recovery.refreshStage !== "S08" || row.recovery.resumeFailedStage !== true ||
        row.recovery.maxAttemptsPerFingerprint !== 1))
      throw new Error(`failure taxonomy recovery route is malformed: ${name}`);
  }
  const transient = policy.classes.transient;
  if (transient?.action !== "backoff" || !(transient.baseMs > 0) || transient.maxMs < transient.baseMs || !(transient.maxAttempts > 0) || !Number.isInteger(transient.maxCircuitProbes) || transient.maxCircuitProbes < 1 || transient.maxCircuitProbes > 5 || !(transient.circuitProbeMs > 0) || transient.jitterRatio < 0 || transient.jitterRatio > 1) {
    throw new Error("failure taxonomy transient policy is malformed");
  }
  if (policy.classes.infrastructure?.action !== "wait-for-environment-change" || !Array.isArray(policy.classes.infrastructure.environmentPaths) || !Array.isArray(policy.classes.infrastructure.environmentVariables)) throw new Error("failure taxonomy infrastructure policy is malformed");
  if (policy.classes["input-config"]?.action !== "retry-on-input-fingerprint-change" || policy.classes["input-config"].maxRetriesPerStageEpisode !== 1) throw new Error("failure taxonomy input/config policy must allow one fingerprint retry");
  if (policy.classes["engine-defect"]?.action !== "queue-auto-repair" || policy.classes["engine-defect"].retryOnAdoptedEngineRelease !== true || policy.classes["engine-defect"].maxRetriesPerRepair !== 1 || !Number.isInteger(policy.classes["engine-defect"].maxRepairsPerStageEpisode) || policy.classes["engine-defect"].maxRepairsPerStageEpisode < 1 || policy.classes["engine-defect"].maxRepairsPerStageEpisode > 2) throw new Error("failure taxonomy engine-defect policy is malformed");
  const creative = policy.classes["creative-quality"];
  if (creative?.route !== "W62" || !Number.isInteger(creative.maxRounds) || creative.maxRounds < 1 || creative.maxRounds > 3 || !creative.taskByStage || typeof creative.taskByStage !== "object" || Array.isArray(creative.taskByStage) || Object.entries(creative.taskByStage).some(([stage, task]) => !/^S\d{2}$/.test(stage) || typeof task !== "string" || !task.trim())) throw new Error("failure taxonomy creative-quality policy is malformed");
  if (policy.classes["policy-rights"]?.humanRequired !== true) throw new Error("failure taxonomy policy/rights failures must require human review");
  if (policy.classes["control-flow"]?.action !== "preserve-stage-route" || !Number.isInteger(policy.classes["control-flow"].maxRetriesPerStageEpisode) || policy.classes["control-flow"].maxRetriesPerStageEpisode < 0 || policy.classes["control-flow"].maxRetriesPerStageEpisode > 1) throw new Error("failure taxonomy control-flow retry ceiling is malformed");
  return policy;
}

export function loadFailurePolicy(root = process.cwd()) {
  const policy = JSON.parse(fs.readFileSync(path.join(root, POLICY_PATH), "utf8"));
  const schema = JSON.parse(fs.readFileSync(path.join(root, "build/schemas/failure_policy.schema.json"), "utf8"));
  assertValid(policy, schema, "failure policy");
  return validateFailurePolicy(policy);
}

export function resolveHyperFramesFailurePolicy(cause, policy = loadFailurePolicy()) {
  const key = HYPERFRAMES_FAILURE_CAUSES.includes(cause) ? cause : "unknown";
  return policy.hyperframes.causes[key];
}

function callArguments(source, openParenIndex) {
  const args = [];
  let start = openParenIndex + 1, parentheses = 0, brackets = 0, braces = 0, quote = null, escaped = false;
  for (let index = start; index < source.length; index++) {
    const character = source[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === quote) quote = null;
      continue;
    }
    if (character === "\"" || character === "'" || character === "`") { quote = character; continue; }
    if (character === "(") parentheses++;
    else if (character === ")") {
      if (parentheses === 0 && brackets === 0 && braces === 0) {
        args.push(source.slice(start, index).trim());
        return args;
      }
      parentheses--;
    } else if (character === "[") brackets++;
    else if (character === "]") brackets--;
    else if (character === "{") braces++;
    else if (character === "}") braces--;
    else if (character === "," && parentheses === 0 && brackets === 0 && braces === 0) {
      args.push(source.slice(start, index).trim());
      start = index + 1;
    }
  }
  return args;
}

export function auditFailurePolicySources({root = process.cwd(), policy = loadFailurePolicy(root)} = {}) {
  const emitted = new Map();
  const add = (classification, relative) => {
    if (!classification || /^(?:null|undefined|true|false|<empty>)$/.test(classification)) return;
    if (!emitted.has(classification)) emitted.set(classification, new Set());
    emitted.get(classification).add(relative.replaceAll("\\", "/"));
  };
  for (const relative of policy.auditSources) {
    const absolute = path.join(root, relative);
    if (!fs.existsSync(absolute)) throw new Error(`failure taxonomy audit source is missing: ${relative}`);
    const source = fs.readFileSync(absolute, "utf8");
    const expressions = /(?:classification|failureClass)\s*:\s*([^,\n}]+)/g;
    const assignments = /(?:^|[;,{])\s*(?:(?:const|let|var)\s+)?classification\s*=(?!=)\s*([^,\n;}]+)/gm;
    for (const expression of [...source.matchAll(expressions), ...source.matchAll(assignments)]) {
      const value = expression[1] || "";
      for (const literal of value.matchAll(/["']([^"'\n]+)["']/g)) add(literal[1], relative);
    }
    for (const expression of source.matchAll(/\berrorClass\s*=(?!=)\s*([^,\n;}]+)/g))
      for (const literal of expression[1].matchAll(/["']([^"'\n]+)["']/g)) add(literal[1], relative);
    for (const expression of source.matchAll(/\bstop\s*\(\s*["']([^"'\n]+)["']/g)) add(expression[1], relative);
    for (const expression of source.matchAll(/(?<![\w.$])failure\s*\(/g)) {
      const openParen = expression.index + expression[0].lastIndexOf("(");
      const args = callArguments(source, openParen);
      // The shared failure(...) helper takes the emitted classification as its third argument.
      for (const literal of (args[2] || "").matchAll(/["']([^"'\n]+)["']/g)) add(literal[1], relative);
    }
    if (/\.json$/i.test(relative)) {
      try {
        const document = JSON.parse(source);
        const visit = value => {
          if (!value || typeof value !== "object") return;
          for (const [key, child] of Object.entries(value)) {
            if ((key === "classification" || key === "failureClass") && typeof child === "string" && !["persistent-supervisor-owned-stage", "agent-owned-outer-supervisor-stage"].includes(child)) add(child, relative);
            else visit(child);
          }
        };
        visit(document);
      } catch { /* JSON-like source files are also scanned by literal expressions above. */ }
    }
    const classifierStart = source.indexOf("export function classifyPackageFailure");
    if (classifierStart >= 0) {
      const classifierEnd = source.indexOf("\nexport function createNpmPackageLauncher", classifierStart);
      const classifierBody = source.slice(classifierStart, classifierEnd < 0 ? undefined : classifierEnd);
      for (const returned of classifierBody.matchAll(/\breturn\s+["']([^"'\n]+)["']/g)) add(returned[1], relative);
    }
  }
  const unknown = [...emitted].filter(([classification]) => !policy.classifications[classification]).map(([classification, sources]) => ({classification, source: [...sources].sort()}));
  if (unknown.length) throw new Error(`failure taxonomy is missing emitted classifications: ${unknown.map(row => `${row.classification} (${[...row.source].sort().join(", ")})`).join("; ")}`);
  return [...emitted].map(([classification, sources]) => ({classification, source: [...sources].sort(), class: policy.classifications[classification].class})).sort((a, b) => a.classification.localeCompare(b.classification));
}

export function resolveFailureClassification(classification, policy = loadFailurePolicy()) {
  const raw = String(classification || "");
  const row = policy.classifications[raw];
  if (!row || !KNOWN_CLASSES.has(row.class)) throw new UnknownFailureClassificationError(raw);
  return {classification: raw, ...row, policy: policy.classes[row.class]};
}

export function transientRetryDelay({policy, attempt, random = Math.random} = {}) {
  if (policy?.action !== "backoff") throw new Error("transient retry requires the backoff policy");
  const n = Math.max(1, Math.floor(Number(attempt) || 1));
  const ceiling = Math.min(policy.maxMs, policy.baseMs * (2 ** Math.min(n - 1, 30)));
  const unit = Math.min(1, Math.max(0, Number(random()) || 0));
  const jitter = (unit * 2 - 1) * policy.jitterRatio;
  return Math.min(policy.maxMs, Math.max(1, Math.round(ceiling * (1 + jitter))));
}

function fileIdentity(root, relative) {
  const file = path.join(root, relative);
  try {
    const bytes = fs.readFileSync(file);
    return {path: relative.replaceAll("\\", "/"), present: true, sha256: crypto.createHash("sha256").update(bytes).digest("hex")};
  } catch (error) {
    return {path: relative.replaceAll("\\", "/"), present: false, error: error?.code || "unreadable"};
  }
}

// Local credential stores whose appearance must unblock a credential-blocked job (a "claude /login" writes the Claude
// CLI store; without it the creative-author route stays credential-blocked forever, 2026-09-26). Identity is
// presence + size + mtime only: secret content is never read or hashed.
const CREDENTIAL_STORES = Object.freeze([{name: "claude-cli", file: () => path.join(os.homedir(), ".claude", ".credentials.json")}]);
function credentialStoreIdentity(store) {
  // Presence only: every live Claude session refreshes its OAuth token in this file, so size/mtime churned the
  // infrastructure fingerprint (spurious "environment changed" retries; flaky test_startup_reconcile, 2026-09-27).
  try { const stat = fs.statSync(store.file()); return {name: store.name, present: stat.isFile()}; }
  catch { return {name: store.name, present: false}; }
}

export function environmentFingerprint({root = process.cwd(), inputFingerprint = null, policy = loadFailurePolicy(root)} = {}) {
  const inputs = policy.classes.infrastructure.environmentPaths.map(relative => fileIdentity(root, relative));
  const environmentVariables = policy.classes.infrastructure.environmentVariables.map(name => {
    const value = process.env[name];
    return {name, present: typeof value === "string" && value.length > 0, sha256: typeof value === "string" && value.length ? crypto.createHash("sha256").update(value).digest("hex") : null};
  });
  const credentialStores = CREDENTIAL_STORES.map(store => credentialStoreIdentity(store));
  const value = {schemaVersion: 1, inputFingerprint: inputFingerprint || null, inputs, environmentVariables, credentialStores};
  return {sha256: crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex"), inputs, environmentVariables, credentialStores};
}

function withoutObservationTimes(value) {
  if (Array.isArray(value)) return value.map(withoutObservationTimes);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !/^(?:generatedAt|updatedAt|checkedAt|observedAt|lastCheckedAt|timestamp|recordedAt|createdAt)$/i.test(key))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, child]) => [key, withoutObservationTimes(child)]));
}

export function dependencyFingerprint({root = process.cwd(), policy = loadFailurePolicy(root)} = {}) {
  const paths = [...new Set([
    ...policy.classes.infrastructure.environmentPaths,
    "build/config/review_gateway_policy.json",
    "build/config/provider_rate_limits.json",
    "build/runtime/provider_rate_limit_state.json",
    "build/runtime/maintenance/daily_report.json",
  ])].sort();
  const inputs = paths.map(relative => {
    const file = path.join(root, relative);
    try {
      const bytes = fs.readFileSync(file);
      let content;
      try { content = withoutObservationTimes(JSON.parse(bytes.toString("utf8"))); }
      catch { content = bytes.toString("base64"); }
      return {path: relative.replaceAll("\\", "/"), present: true, sha256: crypto.createHash("sha256").update(typeof content === "string" ? content : JSON.stringify(content)).digest("hex")};
    } catch (error) {
      return {path: relative.replaceAll("\\", "/"), present: false, error: error?.code || "unreadable"};
    }
  });
  const environmentVariables = policy.classes.infrastructure.environmentVariables.map(name => {
    const value = process.env[name];
    return {name, present: typeof value === "string" && value.length > 0, sha256: typeof value === "string" && value.length ? crypto.createHash("sha256").update(value).digest("hex") : null};
  });
  const value = {schemaVersion: 1, inputs, environmentVariables};
  return {sha256: crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex"), inputs, environmentVariables};
}
