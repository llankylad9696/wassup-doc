import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {admitLunaOutputBudget,validateLunaReceipt} from "./p_luna_routes.mjs";
import {parsePModelJson} from "./p_model_json.mjs";

const sha = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const hashValue = value => String(value || "").replace(/^sha256:/, "");

/** Read-only description of the currently registered P12 media review route. */
export function inspectPActualMediaReviewCapability({root,taskSpec,policy}={}) {
  const spec=taskSpec||null, frozen=policy?.productionLunaTransport||null;
  return {status:"FAIL",code:"ACTUAL_MEDIA_ROUTE_UNAVAILABLE",adapterId:"p12-luna-actual-media-v1",modalities:["image/jpeg","audio/wav"],transport:spec?.transport||frozen?.group?.transport||null,admissionClass:spec?.admissionClass||frozen?.group?.admissionClass||null,qualificationRefs:[],serviceBindings:{transport:false,identity:false},independentIdentitySupported:false};
}

function packetFile(root, row) {
  if (!row || typeof row.path !== "string" || !row.path || path.isAbsolute(row.path) || path.win32.isAbsolute(row.path) ||
      row.path.replaceAll("\\", "/").split("/").some(part => !part || part === "." || part === "..")) {
    throw Object.assign(new Error("P12 media packet path is unsafe"), {code: "MISSING_FIELD"});
  }
  const base = path.resolve(root), file = path.resolve(base, row.path);
  if (!file.startsWith(`${base}${path.sep}`)) throw Object.assign(new Error("P12 media packet escapes the project root"), {code: "MISSING_FIELD"});
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || !/^[a-f0-9]{64}$/i.test(hashValue(row.sha256)) || sha(fs.readFileSync(file)) !== hashValue(row.sha256)) {
    throw Object.assign(new Error(`P12 media packet is missing, unsafe, or stale: ${row.path}`), {code: "STALE_CHECKPOINT"});
  }
  return {path: row.path, sha256: `sha256:${hashValue(row.sha256)}`, mediaType: row.mediaType};
}

function unavailable() {
  return Object.assign(new Error("P12 actual-media review transport is unavailable; defer without consuming semantic repair"), {
    code: "AUTH_UNAVAILABLE", errorClass: "AUTH_UNAVAILABLE", action: "DEFER", status: "DEFERRED",
  });
}

/** Install a strict adapter for the configured P12 task transport. The route seam must accept actual
 * packet bytes and return authentic request, response, reviewer, route, and observation provenance.
 * Text-only clients are intentionally not promoted into media reviewers. */
export function createPActualMediaReviewTransport({context, routeClients, services = {}} = {}) {
  if (!context?.root || context.stageId !== "P12" || !context.episode || !context.runId) throw new TypeError("actual-media review requires the current P12 context");
  const transport = services.actualMediaReviewTransport || services.p12ActualMediaReviewTransport || routeClients?.lunaClient?.reviewMedia;
  return async request => {
    if (typeof transport !== "function") throw unavailable();
    const {episodeId, runId, scope, packets, producerId, producerRequestId} = request || {};
    if (episodeId !== context.episode || runId !== context.runId || !["P12_CHAPTERS", "P12_FINAL"].includes(scope) || !Array.isArray(packets) || !packets.length) {
      throw Object.assign(new Error("actual-media review request identity or packet set is incomplete"), {code: "MISSING_FIELD"});
    }
    const packetIds = packets.map(row => row.itemId);
    if (packetIds.some(id => typeof id !== "string" || !id) || new Set(packetIds).size !== packetIds.length) throw Object.assign(new Error("actual-media review packet identities are missing or duplicated"), {code: "MISSING_FIELD"});
    const materialized = packets.map(row => {
      if (!Array.isArray(row.framePackets) || row.framePackets.length < 1 || !Array.isArray(row.audioStems) || row.audioStems.length < 1 ||
          row.framePackets.some(item => item.mediaType !== "image/jpeg") || row.audioStems.some(item => item.mediaType !== "audio/wav" || item.source !== "P11-audited-chapter-audio")) {
        throw Object.assign(new Error(`actual-media review requires frames and P11-audited WAV stems for ${row.itemId}`), {code: "MISSING_FIELD"});
      }
      return {itemId: row.itemId, source: packetFile(context.root, row), frames: row.framePackets.map(item => packetFile(context.root, item)), audio: row.audioStems.map(item => packetFile(context.root, item))};
    });
    const taskName="p12-independent-review",requestedOutputTokens=routeClients?.getTaskSpec?.(taskName)?.maxTokens;
    if(!Number.isInteger(requestedOutputTokens))throw unavailable();
    const identity=await services.actualMediaReviewIdentity?.({taskName,context,scope});
    if(!identity||!['codex-a','codex-b'].includes(identity.accountId)||identity.transport!=="codex-session"||typeof identity.sessionId!=="string"||!identity.sessionId)throw unavailable();
    const packetSetHash=`sha256:${crypto.createHash("sha256").update(JSON.stringify(materialized)).digest("hex")}`;
    const admission=await admitLunaOutputBudget({context,taskName,accountId:identity.accountId,transport:identity.transport,requestedOutputTokens,request:{taskName,episodeId,runId,scope,packetSetHash,packets:materialized,modalities:["image/jpeg","audio/wav"]}});
    const response = await transport({taskName,episodeId, runId, scope, packets: materialized, packetSetHash, producerId, producerRequestId,
      routePolicy:context.policy?.productionLunaTransport,requestedOutputTokens,outputBudget:admission.budget,nativeReservation:admission.nativeReservation,capabilityEvidenceHash:admission.capability.evidenceHash,accountId:identity.accountId,transport:identity.transport,sessionId:identity.sessionId,modalities: ["image/jpeg", "audio/wav"], mayAccept: false});
    const all = rows => rows.flatMap(row => row.map(item => item.sha256)).sort();
    const expectedFrames = all(materialized.map(row => row.frames)), expectedAudio = all(materialized.map(row => row.audio));
    const observed = response?.observedMediaHashes || {};
    const parsedDecision=typeof response?.text==="string"?parsePModelJson(response,{root:context.root,taskName:"p12-independent-review"}).value:null;
    const normalize = rows => Array.isArray(rows) ? rows.map(value => `sha256:${hashValue(value)}`).sort() : [];
    const receiptCheck=validateLunaReceipt(response?.routeEvidence,{context,taskName,policyHash:context.policy?.productionLunaTransport?.policyHash});
    if (!response || !receiptCheck.ok || response.route?.provider !== response.routeEvidence?.provider || response.route?.model !== response.routeEvidence?.selectedModel || response.route?.transport!==response.routeEvidence?.transport || response.route?.accountId!==response.routeEvidence?.accountId || response.route?.provider !== "codex-subscription" || response.route?.model !== "gpt-6-luna" || response.route?.reasoningEffort !== "high" ||
        response.route?.mayAccept !== false || response.mayAccept!==false || !response.requestId || !response.responseId || !response.reviewerId || response.reviewerId === producerId || response.routeEvidence?.sessionId===producerId || response.routeEvidence?.requestId===producerRequestId || response.routeEvidence?.accountId!==identity.accountId || response.routeEvidence?.transport!==identity.transport || response.routeEvidence?.outputBudget?.providerOutputTokens!==admission.budget.providerOutputTokens || response.nativeReservationEvidenceHash!==admission.capability.evidenceHash || response.appliedReservation?.tokens!==admission.budget.providerOutputTokens || response.appliedReservation?.requestHash!==packetSetHash ||
        response.producerId !== producerId || response.producerRequestId !== producerRequestId || !Number.isFinite(Date.parse(response.observedAt || "")) ||
        !["PASS", "FAIL"].includes(parsedDecision?.verdict||response.verdict) || !Array.isArray(parsedDecision?.findings||response.findings) ||
        JSON.stringify(normalize(observed.frames)) !== JSON.stringify(expectedFrames) || JSON.stringify(normalize(observed.audio)) !== JSON.stringify(expectedAudio)) {
      throw Object.assign(new Error("actual-media review response lacks authentic independent route or complete observed frame/audio provenance"), {code: "QA_BLOCK"});
    }
    for(const row of packets){packetFile(context.root,row);for(const item of row.framePackets)packetFile(context.root,item);for(const item of row.audioStems)packetFile(context.root,item);}
    return {...response,...(parsedDecision?{verdict:parsedDecision.verdict,findings:parsedDecision.findings}:{}),accountId:response.routeEvidence.accountId,transport:response.routeEvidence.transport,mediaHashes: {frames: observed.frames, audio: observed.audio}};
  };
}
