import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { resolveQualificationPreflightContext } from "../build1_qualification_campaign.mjs";

export const BUILD1_QUALIFICATION_FAULT_MODE = "fixture-only-v1";
export const BUILD1_QUALIFICATION_FAULT_TYPES = Object.freeze([
  "provider-429",
  "provider-timeout",
  "stale-cache",
  "interrupted-checkpoint",
  "worker-restart",
]);

const PACKAGE_FAULTS = Object.freeze({
  "provider-429": Object.freeze({
    stage: "S08",
    step: "probe-media-providers",
    packageScript: "media:preflight:s08",
    rawClass: "429 rate limit",
    recoveryClass: "provider-retryable",
  }),
  "provider-timeout": Object.freeze({
    stage: "S12",
    step: "refresh-media-provider-preflight",
    packageScript: "media:preflight:s12-refresh",
    rawClass: "provider timeout",
    recoveryClass: "provider-retryable",
  }),
  "stale-cache": Object.freeze({
    stage: "S14",
    step: "refresh-final-candidate-preflight",
    packageScript: "media:preflight:s14-refresh",
    rawClass: "stale cache",
    recoveryClass: "provider-retryable",
  }),
  "interrupted-checkpoint": Object.freeze({
    stage: "S14",
    step: "materialize-review-artifacts",
    packageScript: "history:strips",
    rawClass: "interrupted checkpoint",
    recoveryClass: "interrupted",
  }),
});

const safeToken = value => /^[A-Za-z0-9._-]{8,160}$/.test(String(value || ""));
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));

export function build1QualificationFaultDefinition(type) {
  return PACKAGE_FAULTS[String(type || "")] || null;
}

export function build1QualificationFaultReceiptPath({ env = process.env, type, token } = {}) {
  const dataDir = String(env.WASSUP_DOC_DATA_DIR || "").trim();
  if (!path.isAbsolute(dataDir)) throw new Error("Build-1 fixture faults require an absolute isolated WASSUP_DOC_DATA_DIR");
  if (!safeToken(token)) throw new Error("Build-1 fixture fault token is missing or invalid");
  if (!build1QualificationFaultDefinition(type)) throw new Error(`unknown Build-1 package fault ${String(type || "")}`);
  return path.join(dataDir, "build1-qualification-faults", token, `${type}.json`);
}

function exactFaultContext({ root, env, episode, resolveContext }) {
  if (String(env.BUILD1_QUALIFICATION_FAULT_MODE || "") !== BUILD1_QUALIFICATION_FAULT_MODE) {
    throw new Error("Build-1 qualification fault injection is forbidden without the exact fixture-only opt-in");
  }
  const context = resolveContext({ root, env });
  if (!context || context.campaignId !== "build1-multi-context-s0-s30-v1" ||
      context.episodeId !== "B1Q-DEGRADE-005" || context.canonicalEpisode !== "EP905" ||
      String(episode || "").toUpperCase() !== "EP905") {
    throw new Error("Build-1 qualification faults are scoped only to the EP905 synthetic fixture campaign row");
  }
  return context;
}

function targetMatches(definition, { stage, step, script }) {
  return stage?.id === definition.stage && step?.id === definition.step && script === definition.packageScript;
}

function writeOneShotReceipt(file, receipt) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try {
    fs.writeFileSync(file, `${JSON.stringify(receipt, null, 2)}\n`, { flag: "wx" });
    return { consumed: true, receipt };
  } catch (error) {
    if (error?.code !== "EEXIST") throw error;
    const prior = readJson(file);
    if (prior.schemaVersion !== 1 || prior.token !== receipt.token || prior.type !== receipt.type ||
        prior.campaignEpisodeId !== receipt.campaignEpisodeId || prior.canonicalEpisode !== receipt.canonicalEpisode) {
      throw new Error("Build-1 qualification fault receipt collision has a different immutable identity");
    }
    return { consumed: false, receipt: prior };
  }
}

export function consumeBuild1QualificationPackageFault({
  root = process.cwd(),
  env = process.env,
  episode,
  stage,
  step,
  script,
  resolveContext = resolveQualificationPreflightContext,
  now = () => new Date(),
} = {}) {
  const type = String(env.BUILD1_QUALIFICATION_FAULT || "").trim();
  if (!type) return null;
  if (!BUILD1_QUALIFICATION_FAULT_TYPES.includes(type)) throw new Error(`unknown Build-1 qualification fault ${type}`);
  if (type === "worker-restart") return null; // parent-owned stop-before/fresh-process injection
  const definition = build1QualificationFaultDefinition(type);
  if (!targetMatches(definition, { stage, step, script })) return null;

  const context = exactFaultContext({ root, env, episode, resolveContext });
  const token = String(env.BUILD1_QUALIFICATION_FAULT_TOKEN || "").trim();
  const receiptFile = build1QualificationFaultReceiptPath({ env, type, token });
  const at = now();
  const receipt = {
    schemaVersion: 1,
    campaignId: context.campaignId,
    campaignEpisodeId: context.episodeId,
    canonicalEpisode: context.canonicalEpisode,
    type,
    token,
    rawClass: definition.rawClass,
    recoveryClass: definition.recoveryClass,
    target: { stage: definition.stage, step: definition.step, packageScript: definition.packageScript },
    consumedAt: at.toISOString(),
    pid: process.pid,
    truthBoundary: "Synthetic fixture-only fault injection for Build-1 integration readiness; never production evidence.",
  };
  const consumed = writeOneShotReceipt(receiptFile, receipt);
  if (!consumed.consumed) return null;

  const evidence = {
    type,
    token,
    receipt: receiptFile,
    target: receipt.target,
    rawClass: definition.rawClass,
  };
  if (definition.recoveryClass === "interrupted") {
    return {
      ok: false,
      classification: "interrupted",
      status: "interrupted",
      exitCode: null,
      signal: "SIGTERM",
      error: `Build-1 qualification fixture injected ${definition.rawClass}`,
      qualificationFault: evidence,
    };
  }
  return {
    ok: false,
    classification: "provider-retryable",
    status: "deferred-rate-limit",
    exitCode: 75,
    providerDeferred: true,
    provider: "fixture-local",
    // The synthetic fault proves the recovery transition, not a real quota window. It is
    // immediately eligible so a fresh qualification process can continue deterministically.
    nextEligibleAt: at.toISOString(),
    reason: `Build-1 qualification fixture injected ${definition.rawClass}`,
    error: `Build-1 qualification fixture injected ${definition.rawClass}`,
    qualificationFault: evidence,
  };
}

export function hashBuild1QualificationFaultReceipt(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}
