import crypto from "node:crypto";
import { CODEX_MODEL_CATALOGUE, QUALIFIED_CODEX_CLI_PROFILES, lookupCodexModel, hashCodexValue } from "./codex_admission_catalogue.mjs";
import { resolvePinnedCodexLauncher, buildCodexEnvelope, inspectCodexProfile, measurePreparedRequest, verifyLauncherUnchanged, verifyMeasurementEvidence, sha256 } from "./codex_native_request.mjs";
import { callCodexText } from "./codex_text_client.mjs";

const capabilityCache = new Map(), unsupportedCache = new Map(), prepared = new Map(), inflight = new Map();
const HASH = /^sha256:[0-9a-f]{64}$/;
const refuse = reason => { throw Object.assign(new Error("Codex subscription admission is not qualified"), { code: "output-budget-rejected", errorClass: "output-budget-rejected", preDispatch: true, completionStatus: "rejected-before-dispatch", admissionReason: reason }); };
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
  async function codexTextTransport(request) {
    if (request?.nativeReservation?.transport && request.nativeReservation.transport !== "codex-exec") refuse("SESSION_ADMISSION_UNQUALIFIED");
    const id = request?.nativeReservation?.preparedRequestId, record = prepared.get(id);
    if (!record) refuse("ADMISSION_EVIDENCE_INVALID");
    if (record.expiresAt <= now() || Date.parse(record.measurement.expiresAt) <= now() || Date.parse(record.capability.expiresAt) <= now()) { prepared.delete(id); refuse("ADMISSION_EVIDENCE_EXPIRED"); }
    const envelope = record.envelope;
    if (envelope.model !== request.model || envelope.accountId !== request.account?.id || envelope.transport !== "codex-exec" || envelope.reasoningEffort !== request.reasoningEffort || envelope.requestedOutputTokens !== request.requestedOutputTokens || envelope.reservationTokens !== request.providerOutputTokens || envelope.systemText !== request.systemText || envelope.userText !== request.userText || JSON.stringify(envelope.responseContract) !== JSON.stringify(request.responseContract ?? null)) refuse("REQUEST_IDENTITY_CHANGED");
    verifyMeasurementEvidence(record.measurement, envelope, record.launcher, now);
    if (request.nativeReservation.requestHash !== record.measurement.requestHash || request.nativeReservation.tokens !== envelope.reservationTokens || request.nativeReservation.launcherHash !== record.launcher.launcherHash || request.nativeReservation.evidenceHash !== record.capability.evidenceHash) refuse("ADMISSION_EVIDENCE_INVALID");
    const current = await installed(); verifyLauncherUnchanged(record.launcher, current);
    // A prepared measurement can be dispatched once only; remove it before child creation.
    prepared.delete(id);
    return callCodexText({ ...request, preparedLaunch: record, env, spawnImpl: dependencies.spawnImpl, verifyPreparedLauncher: async () => verifyLauncherUnchanged(record.launcher, await installed()), clock: now });
  }
  return { measureCodexInput, codexOutputCapability, codexTextTransport };
}
