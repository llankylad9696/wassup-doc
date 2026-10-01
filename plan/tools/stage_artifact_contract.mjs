import fs from "node:fs";
import path from "node:path";

function normalizeArtifact(value, episode) {
  return String(value).replaceAll("\\", "/").replaceAll("EP###", episode).replace(/\/+$/, "");
}

function pathsCoveredBy(declaredPath, targetPath) {
  return declaredPath === targetPath || targetPath.startsWith(`${declaredPath}/`);
}

function workflowFor(stage) {
  return [...(stage.persistentSupervisor?.workflow || []), ...(stage.outerSupervisor?.workflow || [])];
}

function declaredOutputs(stage, episode) {
  const workflow = workflowFor(stage);
  return [
    ...(stage.evidence || []),
    ...(stage.outputs || []),
    ...(stage.produces || []),
    ...(stage.artifacts || []),
    ...workflow.flatMap(step => [step.artifact, ...(step.artifacts || []), ...(step.outputs || []), ...(step.produces || [])]),
  ].filter(Boolean).map(value => normalizeArtifact(value, episode));
}

function declaredInputs(map, stage, episode) {
  const workflow = workflowFor(stage);
  const explicit = [
    ...(stage.inputs || []),
    ...(stage.consumes || []),
    ...workflow.flatMap(step => [...(step.inputs || []), ...(step.consumes || [])]),
  ].filter(Boolean).map(value => normalizeArtifact(value, episode));
  const fingerprint = map.failureInputFingerprint || {};
  const configGroups = fingerprint.channelConfigGroups || {};
  const groupNames = new Set([
    ...(fingerprint.defaultChannelConfigGroups || []),
    ...(fingerprint.channelConfigGroupsByStage?.[stage.id] || []),
  ]);
  const configured = [];
  for (const groupName of groupNames) {
    const files = configGroups[groupName];
    if (!Array.isArray(files) || !files.length) throw new Error(`execution map has no channel-config input paths for ${stage.id} group ${groupName}`);
    configured.push(...files.map(value => normalizeArtifact(value, episode)));
  }
  return [...new Set([...explicit, ...configured])];
}

function sourceDeclaration(map, targetPath, episode) {
  const sources = Array.isArray(map.inputSources) ? map.inputSources : [];
  return sources.find(source => {
    const sourcePath = typeof source === "string" ? source : source?.path;
    return typeof sourcePath === "string" && pathsCoveredBy(normalizeArtifact(sourcePath, episode), targetPath);
  }) || null;
}

function existsInProject(root, relative) {
  if (!root || !relative || relative.includes("{") || path.isAbsolute(relative)) return false;
  try { return fs.existsSync(path.resolve(root, ...relative.split("/"))); } catch { return false; }
}

export function auditStageArtifactProducers({map, root = null, episode = "EP###", fromStage = "S10", throughStage = "S30"} = {}) {
  if (!Array.isArray(map?.stages)) throw new Error("execution map stages are missing");
  const start = Number(String(fromStage).slice(1)), end = Number(String(throughStage).slice(1));
  if (!Number.isInteger(start) || !Number.isInteger(end) || start > end) throw new Error("artifact audit stage range is invalid");
  const stages = map.stages;
  const order = new Map(stages.map((stage, index) => [stage.id, index]));
  const producers = stages.flatMap(stage => declaredOutputs(stage, episode).map(output => ({path: output, stageId: stage.id, order: order.get(stage.id)})));
  const consumers = stages
    .filter(stage => Number(String(stage.id).slice(1)) >= start && Number(String(stage.id).slice(1)) <= end)
    .flatMap(stage => declaredInputs(map, stage, episode).map(input => ({stageId: stage.id, order: order.get(stage.id), path: input})));
  const findings = consumers.map(consumer => {
    const matchingProducers = producers.filter(producer => producer.order <= consumer.order && pathsCoveredBy(producer.path, consumer.path));
    if (matchingProducers.length) return {...consumer, class: "declared-stage-output", producerStages: matchingProducers.map(row => row.stageId)};
    const source = sourceDeclaration(map, consumer.path, episode);
    const presentInProject = existsInProject(root, consumer.path);
    if (source && presentInProject) return {...consumer, class: typeof source === "string" ? "project-input" : source.kind || "project-input", producerStages: [], presentInProject: true};
    if (source && source.optional === true) return {...consumer, class: "optional-project-input", producerStages: [], presentInProject: false, optional: true};
    return {
      ...consumer,
      class: presentInProject ? "fixture-supplied" : "unproduced",
      producerStages: [],
      presentInProject,
      ...(source ? {declaredSourceKind: typeof source === "string" ? "project-input" : source.kind || "project-input"} : {}),
    };
  });
  const unproducedConsumers = findings.filter(row => row.class === "fixture-supplied" || row.class === "unproduced");
  return {
    schemaVersion: 1,
    stageRange: `${fromStage}-${throughStage}`,
    consumedCount: findings.length,
    declaredOutputCount: producers.length,
    findings,
    unproducedConsumers,
    ok: unproducedConsumers.length === 0,
  };
}
