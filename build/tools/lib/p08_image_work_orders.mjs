import {completeTransparentImageWorkOrder, transparentImageWorkOrderPlan, syncTransparentImageWorkOrders} from "./image_work_orders.mjs";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {renameWithRetry} from "./files.mjs";
import {assertApprovedImageRoute} from "./generated_image_route_policy.mjs";

const sha256File = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const digest = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");

function imageTreatment(choice = {}) {
  return String(choice.treatmentId || "").startsWith("catalog:") && (choice.assetClasses || []).some(value => /^(?:image|still|photo|archival-image|archival-still)$/i.test(String(value || "").trim()));
}

/** Build immutable, illustration-only Codex image packets for P08's ranked catalog-treatment options. */
export function prepareP08GeneratedIllustrationWorkOrderInputs({context, requirements = [], catalogOptionsByOpportunity = {}} = {}) {
  if (!context?.root || !context?.episode || !context?.runId || !/^EP\d{3}$/.test(context.episode) || !/^run-v1-[a-f0-9]{64}$/.test(context.runId))
    throw new TypeError("P08 illustration packets require current root, episode, and run identity");
  const root = path.resolve(context.root), inputs = {};
  const profile = JSON.parse(fs.readFileSync(path.join(root, "build/config/generated_image_profile.json"), "utf8"));
  const route = assertApprovedImageRoute({profile, routeId: "codex-in-house", mode: "automatic"});
  if (!route.models.includes("gpt-image-2")) throw new TypeError("P08 illustration route must register gpt-image-2");
  for (const requirement of requirements) {
    for (const choice of catalogOptionsByOpportunity?.[requirement.opportunityId] || []) {
      if (!imageTreatment(choice) || choice.qualified !== true || !String(choice.catalogItemId || "").trim()) continue;
      const id = `p08-illustration-${digest({runId: context.runId, opportunityId: requirement.opportunityId, treatmentId: choice.treatmentId}).slice(0, 24)}`;
      const concept = String(requirement.visualPlan?.idealShot || requirement.visualPlan?.visualRole || requirement.visualIntent || requirement.visual_intent || "abstract story context").replace(/\s+/g, " ").trim();
      const prompt = `Create an original explanatory illustration of ${concept || "an abstract story context"}. This is an illustration, not a real photograph, documentary record, archival image, source document, or proof. Use no readable text, logos, labels, or factual overlays. Make it visually clear, restrained, and suitable for a documentary video; keep the subject isolated on a transparent background for a qualified catalog image treatment.`;
      const packet = {schemaVersion: 1, episode: context.episode, beatId: requirement.beatId, opportunityId: requirement.opportunityId,
        generationRoute: "codex-in-house", imageModel: "gpt-image-2", artifactType: "transparent-image", visualLabel: "illustration", illustrativeOnly: true, realPhotoClaim: false,
        treatmentId: choice.treatmentId, catalogItemId: choice.catalogItemId, prompt};
      const packetRelative = `build/runtime/pipeline/${context.episode}/runs/${context.runId}/selection/generated-illustrations/${id}.packet.json`;
      const artifactRelative = `videos/${context.episode}/_work/${context.runId}/generated-illustrations/${id}.png`;
      const packetFile = path.resolve(root, packetRelative), artifactFile = path.resolve(root, artifactRelative);
      for (const target of [packetFile, artifactFile]) if (target === root || !target.startsWith(`${root}${path.sep}`)) throw new TypeError("P08 illustration work-order path escapes the project root");
      fs.mkdirSync(path.dirname(packetFile), {recursive: true});
      const temp = `${packetFile}.${process.pid}.${crypto.randomUUID()}.tmp`;
      fs.writeFileSync(temp, `${JSON.stringify(packet, null, 2)}\n`, {flag: "wx"});
      renameWithRetry(temp, packetFile, {removeSourceOnFailure: true});
      inputs[id] = {visualFill: true, opportunityId: requirement.opportunityId, beatId: requirement.beatId, visualLabel: "illustration", illustrativeOnly: true,
        claimsRealPhoto: false, treatmentId: choice.treatmentId, catalogItemId: choice.catalogItemId, packetFile: packetRelative, artifactFile: artifactRelative,
        inputHashes: {[packetRelative]: sha256File(packetFile)}, catalogTreatmentDescription: choice.whenToUse || choice.description || choice.treatmentId};
    }
  }
  return inputs;
}

export function countP08GeneratedIllustrations(resolutions = [], workOrderInputs = {}) {
  if (!Array.isArray(resolutions)) throw new TypeError("P08 generated illustration count requires current resolutions");
  return resolutions.filter(row => row?.selectedGeneratedResidualId && workOrderInputs?.[row.selectedGeneratedResidualId]?.visualFill === true).length;
}

function illustrationBinding({root, episode, row, input, index, count}) {
  if (input.visualFill !== true) return null;
  const requirement = row.originalRequirement || {};
  if (row.terminalCode !== "RESOLVED" || input.opportunityId !== requirement.opportunityId || input.beatId !== requirement.beatId)
    throw new TypeError(`P08 generated illustration ${row.selectedGeneratedResidualId} is not bound to its selected beat`);
  if (input.visualLabel !== "illustration" || input.illustrativeOnly !== true || input.claimsRealPhoto !== false ||
      !String(input.treatmentId || "").startsWith("catalog:") || !String(input.catalogItemId || "").trim())
    throw new TypeError(`P08 generated illustration ${row.selectedGeneratedResidualId} requires an illustration label, no-photo claim, and catalog image treatment`);
  const packetFile = path.resolve(root, input.packetFile);
  const rootPath = path.resolve(root);
  if (packetFile === rootPath || !packetFile.startsWith(`${rootPath}${path.sep}`) || !fs.existsSync(packetFile) || !fs.statSync(packetFile).isFile())
    throw new TypeError(`P08 generated illustration ${row.selectedGeneratedResidualId} has no in-root packet file`);
  const packet = JSON.parse(fs.readFileSync(packetFile, "utf8"));
  if (packet.generationRoute !== "codex-in-house" || packet.imageModel !== "gpt-image-2" || packet.artifactType !== "transparent-image" || packet.visualLabel !== "illustration" || packet.illustrativeOnly !== true || packet.realPhotoClaim !== false ||
      packet.episode !== episode || packet.opportunityId !== requirement.opportunityId || packet.beatId !== requirement.beatId || packet.treatmentId !== input.treatmentId || packet.catalogItemId !== input.catalogItemId || typeof packet.prompt !== "string" || packet.prompt.trim().length < 80)
    throw new TypeError(`P08 generated illustration ${row.selectedGeneratedResidualId} packet does not bind the Codex image route, illustration label, beat, and catalog treatment`);
  const packetRelative = path.relative(rootPath, packetFile).replaceAll("\\", "/");
  const expectedHash = input.inputHashes?.[packetRelative];
  if (!/^[a-f0-9]{64}$/i.test(String(expectedHash || "")) || expectedHash !== sha256File(packetFile))
    throw new TypeError(`P08 generated illustration ${row.selectedGeneratedResidualId} packet must be hash-bound`);
  return {visualLabel: "illustration", illustrativeOnly: true, claimsRealPhoto: false, treatmentId: input.treatmentId, catalogItemId: input.catalogItemId, opportunityId: requirement.opportunityId, beatId: requirement.beatId, episodeIllustrationIndex: index, episodeIllustrationCount: count};
}

function requestsFromResolutions(resolutions, workOrderInputs, root, episode) {
  if (!Array.isArray(resolutions)) throw new TypeError("P08 image work orders require the current resolution list");
  const selected = resolutions.filter(row => row?.selectedGeneratedResidualId);
  const count = countP08GeneratedIllustrations(selected, workOrderInputs);
  let illustrationIndex = 0;
  return selected.map(row => {
    if (row.terminalCode !== "RESOLVED") throw new TypeError(`P08 generated residual ${row.selectedGeneratedResidualId} is not a resolved selection`);
    const input = workOrderInputs?.[row.selectedGeneratedResidualId];
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError(`P08 generated residual ${row.selectedGeneratedResidualId} has no transparent-image packet and output binding`);
    if (typeof input.packetFile !== "string" || !input.packetFile.trim() || typeof input.artifactFile !== "string" || !input.artifactFile.trim()) {
      throw new TypeError(`P08 generated residual ${row.selectedGeneratedResidualId} requires packetFile and artifactFile`);
    }
    const illustration = illustrationBinding({root, episode, row, input, index: count ? ++illustrationIndex : 0, count});
    return {
      packetFile: input.packetFile,
      artifactFile: input.artifactFile,
      inputHashes: input.inputHashes || {},
      dependencies: input.dependencies || [],
      attemptPolicy: input.attemptPolicy || {maxAttempts: 1},
      ...(illustration ? {illustration} : {}),
    };
  });
}

/** P08 adapter for resolved generation residuals; missing packet bindings fail closed. */
export function planP08TransparentImageWorkOrders({context, resolutions, workOrderInputs = {}} = {}) {
  if (!context?.root || !context?.episode || !context?.jobId) throw new TypeError("P08 image work orders require current root, episode, and job identity");
  return transparentImageWorkOrderPlan({
    root: context.root,
    episode: context.episode,
    stage: "P08",
    jobId: context.jobId,
    requests: requestsFromResolutions(resolutions, workOrderInputs, context.root, context.episode),
  });
}

export function syncP08TransparentImageWorkOrders({context, resolutions, workOrderInputs = {}} = {}) {
  if (!context?.root || !context?.episode || !context?.jobId) throw new TypeError("P08 image work orders require current root, episode, and job identity");
  return syncTransparentImageWorkOrders({
    root: context.root,
    episode: context.episode,
    stage: "P08",
    jobId: context.jobId,
    requests: requestsFromResolutions(resolutions, workOrderInputs, context.root, context.episode),
  });
}

export function completeP08TransparentImageWorkOrder(input = {}) {
  return completeTransparentImageWorkOrder(input);
}
