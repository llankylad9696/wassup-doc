import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { CODEX_MODEL_CATALOGUE, QUALIFIED_CODEX_CLI_PROFILES, lookupCodexModel, hashCodexValue } from "./codex_admission_catalogue.mjs";
import { resolvePinnedCodexLauncher, buildCodexEnvelope, inspectCodexProfile, measurePreparedRequest, verifyLauncherUnchanged, verifyMeasurementEvidence, sha256, canonicalJson } from "./codex_native_request.mjs";
import { callCodexText } from "./codex_text_client.mjs";
import { createBoundedRequest, verifyBoundedRequest } from "./codex_bounded_response.mjs";
import { observeSubscriptionBillingEvidence } from "./codex_subscription_evidence.mjs";

const capabilityCache = new Map(), unsupportedCache = new Map(), prepared = new Map(), inflight = new Map();
const HASH = /^sha256:[0-9a-f]{64}$/;
const refuse = reason => { throw Object.assign(new Error("Codex subscription admission is not qualified"), { code: "output-budget-rejected", errorClass: "output-budget-rejected", preDispatch: true, completionStatus: "rejected-before-dispatch", admissionReason: reason }); };
const deepFreeze = value => { if (value && typeof value === "object" && !Object.isFrozen(value)) { Object.values(value).forEach(deepFreeze); Object.freeze(value); } return value; };
const identityKey = (root, model, accountId, transport, launcher, catalogue, profile, configurationIdentity) => [root, model, accountId, transport, launcher.launcherHash, configurationIdentity, catalogue.catalogueHash, sha256(profile)].join("|");
function cachePut(key, value, expiresAt, max = 32) { capabilityCache.delete(key); capabilityCache.set(key, { value, expiresAt }); while (capabilityCache.size > max) capabilityCache.delete(capabilityCache.keys().next().value); }
function validateCapability(capability, { model, accountId, transport, launcher, catalogue, profile, now }) {
  if (!capability || capability.model !== model || capability.accountId !== accountId || capability.transport !== transport || capability.supportsOutputReservation !== true || !Number.isSafeInteger(capability.providerMaxOutputTokens) || capability.providerMaxOutputTokens < 1 || !Number.isSafeInteger(capability.contextWindow) || capability.contextWindow < 1 || capability.launcherHash !== launcher.launcherHash || capability.catalogueHash !== catalogue.catalogueHash || !Number.isFinite(Date.parse(capability.observedAt || "")) || Date.parse(capability.observedAt) > now || !Number.isFinite(Date.parse(capability.expiresAt || "")) || Date.parse(capability.expiresAt) <= now || !HASH.test(capability.evidenceHash || "")) refuse("NATIVE_RESERVATION_UNQUALIFIED");
  const mapping = capability.reservationControlMapping, qualified = profile.reservationControlMapping;
  if (!mapping || !qualified || mapping.adapter !== "codex-text-native-v1" || mapping.field !== qualified.field || mapping.implementationHash !== qualified.implementationHash || mapping.cliControl?.kind !== qualified.cliControl?.kind || mapping.cliControl?.name !== qualified.cliControl?.name || mapping.qualificationHash !== qualified.qualificationHash || capability.reservationControl !== mapping.field) refuse("NATIVE_RESERVATION_UNQUALIFIED");
  const { evidenceHash, ...body } = capability;
  if (hashCodexValue(body) !== evidenceHash) refuse("ADMISSION_EVIDENCE_INVALID");
  return true;
}
export function createProductionCodexAdmissionServices({ context, env = process.env, clock = Date.now, dependencies = {} } = {}) {
  if (!context?.root) throw new TypeError("Codex admission services require a project root");
  const verifyImages = rows => {
    if (!Array.isArray(rows) || rows.length > 16) refuse("MODALITY_MEASUREMENT_UNQUALIFIED");
    const base = path.resolve(context.root);
    for (const row of rows) {
      if (!row || typeof row.path !== "string" || !row.path || row.path.includes(",") || path.isAbsolute(row.path) || path.win32.isAbsolute(row.path) || row.path.split(/[\\/]/).some(part => !part || part === "." || part === "..") || !HASH.test(row.sha256 || "")) refuse("MODALITY_MEASUREMENT_UNQUALIFIED");
      const file = path.resolve(base, row.path);
      if (!file.startsWith(`${base}${path.sep}`)) refuse("MODALITY_MEASUREMENT_UNQUALIFIED");
      let cursor = base;
      for (const part of path.relative(base, file).split(path.sep)) { cursor = path.join(cursor, part); if (fs.lstatSync(cursor).isSymbolicLink()) refuse("MODALITY_MEASUREMENT_UNQUALIFIED"); }
      const bytes = fs.readFileSync(file);
      if (bytes.length !== row.byteLength || `sha256:${crypto.createHash("sha256").update(bytes).digest("hex")}` !== row.sha256 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) refuse("MODALITY_MEASUREMENT_UNQUALIFIED");
    }
  };
  const catalogue = dependencies.catalogue || CODEX_MODEL_CATALOGUE;
  const profiles = dependencies.profiles || QUALIFIED_CODEX_CLI_PROFILES;
  let lastClock = null;
  const now = () => { const value = clock(); if (!Number.isSafeInteger(value) || (lastClock !== null && value < lastClock)) refuse("ADMISSION_EVIDENCE_INVALID"); lastClock = value; return value; };
  const installed = async () => {
    try { return dependencies.resolveLauncher ? await dependencies.resolveLauncher({ root: context.root }) : resolvePinnedCodexLauncher({ root: context.root }); }
    catch (error) { if (error?.admissionReason) throw error; refuse("CLI_INSTALLATION_MISSING"); }
  };
  const resolve = async ({ model, accountId, transport }) => {
    if (transport !== "codex-exec") refuse("SESSION_ADMISSION_UNQUALIFIED");
    let launcher = await installed();
    const observedNow = now();
    let row;
    try { row = lookupCodexModel(model, catalogue, { clock: now }); } catch (error) { if (error?.admissionReason) throw error; refuse("MODEL_CATALOGUE_UNQUALIFIED"); }
    const unsupportedKey = [context.root, model, accountId, transport, launcher.launcherHash, catalogue.catalogueHash].join("|");
    const unsupported = unsupportedCache.get(unsupportedKey);
    if (unsupported && unsupported.expiresAt > observedNow) refuse(unsupported.reason);
    if (unsupported) unsupportedCache.delete(unsupportedKey);
    const profile = profiles.find(item => item.model === model && item.launcherHash === launcher.launcherHash && item.platform === launcher.platform && item.version === launcher.version);
    if (!profile) { unsupportedCache.set(unsupportedKey, { reason: "NATIVE_RESERVATION_UNQUALIFIED", expiresAt: Math.min(observedNow + 30_000, Date.parse(catalogue.validUntil)) }); while (unsupportedCache.size > 32) unsupportedCache.delete(unsupportedCache.keys().next().value); refuse("NATIVE_RESERVATION_UNQUALIFIED"); }
    unsupportedCache.delete(unsupportedKey);
    const configurationIdentity = sha256(context.contextHash || context.runConfig?.inputHashes || {});
    const key = identityKey(context.root, model, accountId, transport, launcher, catalogue, profile, configurationIdentity);
    const cached = capabilityCache.get(key);
    if (cached && cached.expiresAt > observedNow) { capabilityCache.delete(key); capabilityCache.set(key, cached); return { launcher, profile, row, capability: cached.value }; }
    if (cached) capabilityCache.delete(key);
    let pending = inflight.get(key);
    if (!pending) {
      pending = (async () => {
        let capability;
        if (dependencies.capability) capability = await dependencies.capability({ model, accountId, transport, launcher, row, profile, catalogue });
        else {
          const mapping = profile.reservationControlMapping;
          if (!mapping || !profile.qualificationHash || !profile.reservationControl) refuse("NATIVE_RESERVATION_UNQUALIFIED");
          capability = { model, accountId, transport, supportsOutputReservation: true, providerMaxOutputTokens: Math.min(row.providerMaxOutputTokens, profile.providerMaxOutputTokens), contextWindow: Math.min(row.contextWindow, profile.contextWindow), observedAt: new Date(observedNow).toISOString(), expiresAt: new Date(Math.min(observedNow + 900_000, Date.parse(catalogue.validUntil), Date.parse(profile.validUntil))).toISOString(), launcherHash: launcher.launcherHash, catalogueHash: catalogue.catalogueHash, reservationControl: mapping.field, reservationControlMapping: mapping };
          capability.evidenceHash = hashCodexValue(capability);
        }
        validateCapability(capability, { model, accountId, transport, launcher, catalogue, profile, now });
        const expiry = Math.min(Date.parse(capability.expiresAt), Date.parse(catalogue.validUntil), Date.parse(profile.validUntil), observedNow + 900_000);
        if (!Number.isFinite(expiry) || expiry <= observedNow) refuse("ADMISSION_EVIDENCE_EXPIRED");
        cachePut(key, capability, expiry);
        return capability;
      })();
      inflight.set(key, pending);
    }
    try { const capability = await pending; launcher = await installed(); verifyLauncherUnchanged(capability.launcherHash ? { launcherHash: capability.launcherHash } : null, launcher); return { launcher, profile, row, capability }; }
    finally { inflight.delete(key); }
  };
  async function codexOutputCapability({ model, accountId, transport }) { return (await resolve({ model, accountId, transport })).capability; }
  async function measureCodexInput({ request, taskName, model, accountId, transport, requestedOutputTokens, reasoningEffort }) {
    if (transport !== "codex-exec") refuse("SESSION_ADMISSION_UNQUALIFIED");
    if ((request?.modality && request.modality !== "text") || ["media", "images", "audio", "attachments", "files"].some(key => request?.[key] !== undefined)) refuse("MODALITY_MEASUREMENT_UNQUALIFIED");
    const allowedRequestKeys = new Set(["systemText", "userText", "responseContract", "contract", "modality", "reservationTokens", "configurationManifestHash", "inputManifestHash", "requestManifest"]);
    if (!request || Object.keys(request).some(key => !allowedRequestKeys.has(key))) refuse("ADMISSION_EVIDENCE_INVALID");
    const reservationTokens = requestedOutputTokens + Math.ceil(requestedOutputTokens * 0.35);
    if (!Number.isSafeInteger(reservationTokens) || reservationTokens < 1) refuse("ADMISSION_EVIDENCE_INVALID");
    const resolved = await resolve({ model, accountId, transport });
    const envelope = buildCodexEnvelope({ model, reasoningEffort, accountId, transport, systemText: request?.systemText, userText: request?.userText, responseContract: request?.responseContract, requestedOutputTokens, reservationTokens, configurationManifestHash: request.configurationManifestHash || null, inputManifestHash: request.inputManifestHash || null, requestManifest: request.requestManifest || null });
    let profile;
    try { profile = await inspectCodexProfile({ model, launcher: resolved.launcher, profiles, dependencies }); }
    catch (error) { if (error?.admissionReason) throw error; refuse("INPUT_MEASUREMENT_UNQUALIFIED"); }
    if (typeof dependencies.measure !== "function") refuse("INPUT_MEASUREMENT_UNQUALIFIED");
    let measurement;
    try { measurement = await measurePreparedRequest({ envelope, launcher: resolved.launcher, profile, dependencies, clock: now }); }
    catch (error) { if (error?.admissionReason) throw error; refuse("INPUT_MEASUREMENT_UNQUALIFIED"); }
    const id = crypto.randomUUID(), expiresAt = Math.min(Date.parse(measurement.expiresAt), now() + 60_000, Date.parse(resolved.capability.expiresAt));
    const record = Object.freeze({ id, envelope, launcher: resolved.launcher, profile, measurement, capability: resolved.capability, expiresAt });
    prepared.delete(id); prepared.set(id, record); while (prepared.size > 32) prepared.delete(prepared.keys().next().value);
    return Object.freeze({ ...measurement, preparedRequestId: id });
  }
  async function prepareBoundedCodexRequest({ request, taskName, model, accountId, transport, requestedOutputTokens, reasoningEffort, policyHash, boundedContextCeilingTokens }) {
    const frozen = context.policy?.productionLunaTransport, spec = frozen?.taskSpecs?.[taskName];
    if (frozen?.group?.outputAdmissionClass !== "bounded-response-v1" || !spec || spec.provider !== "codex-subscription" || spec.model !== model || spec.reasoningEffort !== reasoningEffort || policyHash !== frozen.policyHash || !Number.isSafeInteger(requestedOutputTokens) || requestedOutputTokens < 1 || requestedOutputTokens > spec.maxTokens) refuse("BOUNDED_RESPONSE_NOT_FROZEN");
    if (!Number.isSafeInteger(frozen.group.boundedContextCeilingTokens) || frozen.group.boundedContextCeilingTokens < 1 || boundedContextCeilingTokens !== frozen.group.boundedContextCeilingTokens) refuse("BOUNDED_CONTEXT_CEILING_UNAVAILABLE");
    if (transport !== "codex-exec") refuse("SESSION_ADMISSION_UNQUALIFIED");
    const allowedKeys = new Set(["systemText", "userText", "responseContract", "configurationManifestHash", "inputManifestHash", "imageAttachments"]);
    if (!request || typeof request !== "object" || Array.isArray(request) || Object.keys(request).some(key => !allowedKeys.has(key))) refuse("MODALITY_MEASUREMENT_UNQUALIFIED");
    verifyImages(request.imageAttachments || []);
    const launcher = await installed(), preparedRequestId = crypto.randomUUID(), observedAt = now();
    const built = createBoundedRequest({ taskName, model, accountId, transport, reasoningEffort, requestedOutputTokens, request, policyHash, launcher, preparedRequestId, boundedContextCeilingTokens, clock: () => observedAt });
    const expiresAt = built.boundedResponse.expiresAt;
    const record = deepFreeze({ kind: "bounded-response-v1", id: preparedRequestId, launcher, request: built.boundedResponse.request, taskName, model, accountId, transport, reasoningEffort, requestedOutputTokens, policyHash, budget: built.budget, boundedResponse: built.boundedResponse, stdinPayload: built.stdinPayload, wireSchema: built.wireSchema, expiresAt });
    prepared.set(preparedRequestId, record);
    while (prepared.size > 32) prepared.delete(prepared.keys().next().value);
    return Object.freeze({ budget: built.budget, boundedResponse: built.boundedResponse });
  }
  async function codexTextTransport(request) {
    if (request?.boundedResponse !== undefined) {
      const evidence = request.boundedResponse, id = evidence?.preparedRequestId, record = prepared.get(id);
      if (!record || record.kind !== "bounded-response-v1") refuse("ADMISSION_EVIDENCE_INVALID");
      if (record.expiresAt <= now()) { prepared.delete(id); refuse("ADMISSION_EVIDENCE_EXPIRED"); }
      const currentInputManifestHash = context.runConfig?.inputHashes ? hashCodexValue(context.runConfig.inputHashes) : null;
      if (context.policy?.productionLunaTransport?.group?.outputAdmissionClass !== "bounded-response-v1" || context.policy?.productionLunaTransport?.policyHash !== record.policyHash || (context.contextHash || null) !== record.request.configurationManifestHash || currentInputManifestHash !== record.request.inputManifestHash) refuse("CONFIGURATION_BINDING_CHANGED");
      const boundedRequest = { systemText: request.systemText, userText: request.userText, responseContract: request.responseContract ?? null, configurationManifestHash: record.request.configurationManifestHash, inputManifestHash: record.request.inputManifestHash, imageAttachments: request.imageAttachments || [] };
      if (record.taskName !== request.taskName || record.model !== request.model || record.accountId !== request.account?.id || record.transport !== "codex-exec" || record.reasoningEffort !== request.reasoningEffort || record.requestedOutputTokens !== request.requestedOutputTokens) refuse("REQUEST_IDENTITY_CHANGED");
      try { verifyBoundedRequest({ boundedResponse: evidence, budget: request.outputBudget, request: boundedRequest, taskName: record.taskName, model: record.model, accountId: record.accountId, transport: record.transport, reasoningEffort: record.reasoningEffort, requestedOutputTokens: record.requestedOutputTokens, policyHash: record.policyHash, launcher: record.launcher, clock: now }); }
      catch { refuse("ADMISSION_EVIDENCE_INVALID"); }
      if (evidence.evidenceHash !== record.boundedResponse.evidenceHash || request.outputBudget?.admissionEvidenceHash !== evidence.evidenceHash) refuse("ADMISSION_EVIDENCE_INVALID");
      verifyImages(record.request.imageAttachments || []);
      const current = await installed(); verifyLauncherUnchanged(record.launcher, current);
      prepared.delete(id);
      return callCodexText({ ...request, requestId: request.requestId || record.boundedResponse.requestHash, preparedLaunch: record, env, spawnImpl: dependencies.spawnImpl, verifyPreparedLauncher: async () => verifyLauncherUnchanged(record.launcher, await installed()), clock: now });
    }
    if (request?.nativeReservation?.transport && request.nativeReservation.transport !== "codex-exec") refuse("SESSION_ADMISSION_UNQUALIFIED");
    const id = request?.nativeReservation?.preparedRequestId, record = prepared.get(id);
    if (!record) refuse("ADMISSION_EVIDENCE_INVALID");
    if (record.expiresAt <= now() || Date.parse(record.measurement.expiresAt) <= now() || Date.parse(record.capability.expiresAt) <= now()) { prepared.delete(id); refuse("ADMISSION_EVIDENCE_EXPIRED"); }
    const envelope = record.envelope;
    if (envelope.model !== request.model || envelope.accountId !== request.account?.id || envelope.transport !== "codex-exec" || envelope.reasoningEffort !== request.reasoningEffort || envelope.requestedOutputTokens !== request.requestedOutputTokens || envelope.reservationTokens !== request.providerOutputTokens || envelope.systemText !== request.systemText || envelope.userText !== request.userText || canonicalJson(envelope.responseContract) !== canonicalJson(request.responseContract ?? null)) refuse("REQUEST_IDENTITY_CHANGED");
    verifyMeasurementEvidence(record.measurement, envelope, record.launcher, now);
    if (request.nativeReservation.requestHash !== record.measurement.requestHash || request.nativeReservation.tokens !== envelope.reservationTokens || request.nativeReservation.launcherHash !== record.launcher.launcherHash || request.nativeReservation.evidenceHash !== record.capability.evidenceHash) refuse("ADMISSION_EVIDENCE_INVALID");
    const current = await installed(); verifyLauncherUnchanged(record.launcher, current);
    // A prepared measurement can be dispatched once only; remove it before child creation.
    prepared.delete(id);
    return callCodexText({ ...request, preparedLaunch: record, env, spawnImpl: dependencies.spawnImpl, verifyPreparedLauncher: async () => verifyLauncherUnchanged(record.launcher, await installed()), clock: now });
  }
  // Structural zero-charge proof, re-observed before every bounded dispatch (2026-10-08 ruling).
  const subscriptionBillingEvidence = accountId => observeSubscriptionBillingEvidence({ accountId, now: clock(), homeDir: dependencies.homeDir });
  return { measureCodexInput, prepareBoundedCodexRequest, codexOutputCapability, codexTextTransport, subscriptionBillingEvidence };
}
