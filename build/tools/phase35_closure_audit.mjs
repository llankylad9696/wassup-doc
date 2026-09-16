#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = process.env.PHASE35_ROOT || process.cwd();
const rel = p => path.relative(root, p).replaceAll("\\", "/");
const read = p => fs.readFileSync(path.join(root, p), "utf8");
const json = p => JSON.parse(read(p));
const findings = [];
const add = (id, severity, stage, cls, message, files = [], suggestedScope = "inspect the declared control-plane contract") =>
  findings.push({ id, severity, stage, class: cls, message, files, suggestedScope });
const exists = p => fs.existsSync(path.join(root, p));
const sha = p => {
  const absolute = path.join(root, p);
  if (!fs.existsSync(absolute)) return null;
  const st = fs.statSync(absolute);
  if (st.isDirectory()) {
    const rows = [];
    for (const name of fs.readdirSync(absolute).sort()) rows.push(`${name}\0${sha(path.posix.join(p, name))}`);
    return crypto.createHash("sha256").update(`dir\0${rows.join("\0")}`).digest("hex");
  }
  return crypto.createHash("sha256").update(fs.readFileSync(absolute)).digest("hex");
};
export const parseStageRunnerMetadata = script => {
  const text = String(script || ""), match = text.match(/stage_runner\.mjs\s+([^\s]+)/);
  if (!match) return null;
  const prefix = text.slice(0, match.index + match[0].length), rest = text.slice(match.index + match[0].length);
  const evidence = [], re = /(?:^|\s)--evidence\s+("[^"]*"|'[^']*'|[^\s]+)/g;
  let found;
  while ((found = re.exec(prefix + rest))) evidence.push(found[1].replace(/^['"]|['"]$/g, ""));
  return { stage: match[1], evidence };
};
const stageRunnerIdentity = script => parseStageRunnerMetadata(script)?.stage || null;
const canonicalEvidence = s => s.id === "S17"
  ? ["assets/generated/generated_image_manifest.json", "assets/generated/_review/generated_review_attestation.json"]
  : s.evidence || [];

let map, pkg;
try { map = json("production/EXECUTION_MAP.json"); } catch (e) { add("MAP_READ", "blocker", "S05-S30", "map", e.message, ["production/EXECUTION_MAP.json"]); }
try { pkg = json("package.json"); } catch (e) { add("PACKAGE_READ", "blocker", "S05-S30", "package", e.message, ["package.json"]); }
if (map && pkg) {
  const stages = map.stages || [], ids = new Set(), scripts = pkg.scripts || {}, identityMap = new Map();
  for (const s of stages) {
    if (ids.has(s.id)) add("MAP_DUPLICATE_ID", "error", s.id, "map", `duplicate stage id ${s.id}`, ["production/EXECUTION_MAP.json"]);
    ids.add(s.id);
    for (const target of [...(s.requires || []), s.next].filter(Boolean)) {
      const id = String(target).split(":")[0];
      if (!/^S\d+$/.test(id) && id !== "dynamic-by-classification" && !/^[a-z][a-z0-9-]*(?::[a-z0-9-]+)*$/i.test(id)) add("MAP_TARGET", "error", s.id, "map", `invalid prerequisite/transition target ${target}`, ["production/EXECUTION_MAP.json"]);
      else if (/^S\d+$/.test(id) && !stages.some(x => x.id === id)) add("MAP_TARGET", "error", s.id, "map", `unknown prerequisite/transition target ${target}`, ["production/EXECUTION_MAP.json"]);
    }
    if (s.script && !scripts[s.script]) add("PACKAGE_ROUTE_MISSING", "error", s.id, "package", `package route ${s.script} is missing`, ["package.json", "production/EXECUTION_MAP.json"]);
    const declared = s.stageRunnerName || stageRunnerIdentity(scripts[s.script]);
    if (s.stageRunnerName && stageRunnerIdentity(scripts[s.script]) !== s.stageRunnerName) add("STAGE_IDENTITY", "error", s.id, "identity", `stageRunnerName ${s.stageRunnerName} does not match package route`, ["package.json", "production/EXECUTION_MAP.json"]);
    if (declared) identityMap.set(declared, [...(identityMap.get(declared) || []), s.script]);
    if (s.id >= "S05" && s.id <= "S18" && !s.persistentSupervisor?.workflow?.length) add("PERSISTENT_WORKFLOW", "error", s.id, "workflow", "S05-S18 requires a persistentSupervisor workflow", ["production/EXECUTION_MAP.json"]);
    if (s.persistentSupervisor?.workflow?.length) {
      const route = s.persistentSupervisor.workflow.at(-1);
      if (!route.packageScript) add("FINAL_WORKFLOW_ROUTE", "error", s.id, "workflow", "final real workflow step lacks packageScript", ["production/EXECUTION_MAP.json"]);
      else if (!scripts[route.packageScript]) add("FINAL_WORKFLOW_PACKAGE", "error", s.id, "workflow", `final workflow package route ${route.packageScript} is missing`, ["package.json"]);
      if (s.id >= "S05" && s.id <= "S18" && route.packageScript !== s.script && !(s.id === "S17" && route.packageScript === "image:review")) add("FINAL_ROUTE_BINDING", "error", s.id, "workflow", "final workflow route is not the canonical completion route", ["production/EXECUTION_MAP.json"]);
      if (s.id >= "S05" && s.id <= "S18" && route.packageScript && scripts[route.packageScript]) {
        const metadata = parseStageRunnerMetadata(scripts[route.packageScript]), expectedIdentity = s.stageRunnerName || s.name, expectedEvidence = canonicalEvidence(s);
        if (!metadata || metadata.stage !== expectedIdentity) add("FINAL_STAGE_METADATA", "error", s.id, "identity", `final package route ${route.packageScript} does not emit ${expectedIdentity}`, ["package.json", "production/EXECUTION_MAP.json"]);
        if (JSON.stringify(metadata?.evidence || []) !== JSON.stringify(expectedEvidence)) add("FINAL_EVIDENCE_BINDING", "error", s.id, "evidence", `final package route ${route.packageScript} evidence does not exactly match canonical evidence`, ["package.json", "production/EXECUTION_MAP.json"]);
      }
    }
    if (s.id === "S17") {
      if (JSON.stringify(canonicalEvidence(s)) !== JSON.stringify(["assets/generated/generated_image_manifest.json", "assets/generated/_review/generated_review_attestation.json"])) add("S17_EVIDENCE", "error", s.id, "evidence", "S17 canonical evidence changed", ["production/EXECUTION_MAP.json"]);
      const text = `${scripts["image:generate:residuals"] || ""} ${scripts["image:generate:ai33"] || ""} ${exists("build/tools/run_generated_residuals.mjs") ? read("build/tools/run_generated_residuals.mjs") : ""}`;
      if (!scripts["image:generate:residuals"]?.includes("run_generated_residuals") || !text.includes("generate_image_codex.mjs") || !text.includes("generationRoute: \"codex-in-house\"") || /generationRoute\s*:\s*["'](?:ai33|pollinations-api)/i.test(text)) add("S17_GENERATION_ROUTE", "blocker", s.id, "generation", "automatic terminal residual generation is not Codex-only", ["package.json", "run_generated_residuals.mjs", "build/tools/run_generated_residuals.mjs"]);
      const flow=s.persistentSupervisor.workflow;
      if (!s.independentReview || !flow.some(x=>x.packageScript==="media:generated-register") || !flow.some(x=>x.packageScript==="image:review:llm") || !flow.some(x => /review/i.test(x.kind) && x.packageScript === "image:review")) add("S17_REVIEW_CHAIN", "error", s.id, "review", "generated media registration, multimodal review, and independent verification are not mandatory", ["production/EXECUTION_MAP.json"]);
    }
    if (s.id === "S06") {
      const workflow = s.persistentSupervisor?.workflow || [], ids = workflow.map(x => x.id);
      const expected = ["author-grocery-research-queries", "research-grocery-evidence", "author-script-evidence", "validate-script-evidence"];
      if (JSON.stringify(ids) !== JSON.stringify(expected)) add("S06_RESEARCH_CHAIN", "blocker", "S06", "research", "S06 research chain must author queries, research evidence, author script evidence, then validate", ["production/EXECUTION_MAP.json"]);
      const query = workflow[0], research = workflow[1], author = workflow[2], validator = workflow[3];
      if (query?.kind !== "author" || query?.artifact !== "research/EP###/grocery_queries.json" || JSON.stringify(query?.artifacts) !== JSON.stringify(["research/EP###/grocery_queries.json"]) || Object.hasOwn(query || {}, "webSearch") || research?.kind !== "remote-producer" || research?.packageScript !== "research:grocery" || JSON.stringify(research?.args) !== JSON.stringify(["--input", "research/EP###/grocery_queries.json"]) || author?.webSearch !== "live" || author.inputs?.includes("research/EP###/grocery_queries.json") !== true || author.inputs?.includes("research/EP###/grocery_evidence.json") !== true || JSON.stringify(author?.artifacts) !== JSON.stringify(["scripts/EP###/beats.json", "scripts/EP###/sources.json", "scripts/EP###/pronunciations.json"]) || validator?.kind !== "deterministic-validator" || validator?.packageScript !== "script:validate" || JSON.stringify(validator?.args) !== JSON.stringify(["EP###"]))
        add("S06_RESEARCH_CHAIN", "blocker", "S06", "research", "S06 research chain inputs, live search declaration, or package route are incomplete", ["production/EXECUTION_MAP.json"]);
    }
    if (s.recoveryExcluded !== true && !s.evidence?.length && !s.recoveryAuthoritativeCheckpoint) add("PRODUCER_HASH", "error", s.id, "evidence", "required producer evidence is absent", ["production/EXECUTION_MAP.json"]);
  }
  for (const [name, route] of Object.entries(scripts)) { const identity=stageRunnerIdentity(route); if(identity) identityMap.set(identity,[...(identityMap.get(identity)||[]),name]); }
  for (const [identity, names] of identityMap) {
    const unique=[...new Set(names)], mapped=stages.filter(s=>s.stageRunnerName===identity);
    if (mapped.length > 1) add("IDENTITY_ALIAS", "error", identity, "alias", `same stageRunner identity is bound to multiple canonical stages: ${unique.join(", ")}`, ["package.json", "production/EXECUTION_MAP.json"]);
    else if (unique.length > 1 && mapped.length === 1) {
      const canonical = mapped[0], expected = canonicalEvidence(canonical);
      for (const routeName of unique) {
        const metadata = parseStageRunnerMetadata(scripts[routeName]);
        if (!metadata || metadata.stage !== identity || JSON.stringify(metadata.evidence || []) !== JSON.stringify(expected)) add("IDENTITY_ALIAS_BINDING", "error", identity, "alias", `same-identity route ${routeName} does not bind canonical evidence`, ["package.json", "production/EXECUTION_MAP.json"]);
      }
    }
  }
  const by = id => stages.find(s => s.id === id);
  if (!by("S18")?.unattended?.safe || by("S19")?.unattended?.safe) add("ATTENDED_BOUNDARY", "blocker", "S18-S19", "ownership", "S18 must be unattended-safe and S19 must not be unattended-safe", ["production/EXECUTION_MAP.json"]);
  for (const id of ["S19", "S20", "S21", "S25", "S27"]) if (by(id)?.outerSupervisor?.classification !== "agent-owned-outer-supervisor-stage") add("OUTER_OWNERSHIP", "error", id, "ownership", "outer-supervisor ownership/reviewer separation is missing", ["production/EXECUTION_MAP.json"]);
  for (const [id, next] of [["S22", "S23"], ["S23", "S24"], ["S25", "S26"], ["S28", "S29"], ["S29", "S30"]]) if (by(id)?.next !== next) add("ORDERED_FRONTIER", "error", id, "ordering", `${id} must transition to ${next}`, ["production/EXECUTION_MAP.json"]);
  if (!by("S22")?.evidence?.includes("build/data.mjs")) add("AGGREGATE_BRIDGE", "error", "S22", "bridge", "S22 aggregate bridge does not own full canonical evidence", ["production/EXECUTION_MAP.json"]);
  if (by("S25")?.script !== "run:episode") add("GUARDED_ASSEMBLY", "blocker", "S25", "assembly", "S25 guarded assembly route changed", ["production/EXECUTION_MAP.json"]);
  if (by("S30")?.script === "reset" || by("S30")?.persistentSupervisor?.workflow?.some(x => /reset/i.test(x.packageScript || ""))) add("DESTRUCTIVE_CLOSE", "blocker", "S30", "destructive", "S30 may not invoke destructive reset", ["production/EXECUTION_MAP.json"]);
  const gate = read("build/tools/lib/gate_integrity.mjs");
  for (const f of ["build/tools/phase35_closure_audit.mjs", "build/tools/test_phase35_closure.mjs", "build/tools/lib/phase35_repair_brief.mjs", "scripts/phase35_closure.ps1"]) if (!gate.includes(f)) add("GATE_CLASSIFICATION", "error", "S05-S30", "hardcoded", `${f} is not listed as HARDCODED`, ["build/tools/lib/gate_integrity.mjs"]);
  const allRoutes = Object.entries(scripts).filter(([, v]) => stageRunnerIdentity(v));
  const mapReport = Object.fromEntries([...identityMap].map(([k, v]) => [k, v]));
  // Expose the collision map for operators and tests without making it an input to recovery.
  globalThis.identityMap = mapReport;
  if (!gate.includes("reset_episode.mjs") || !gate.includes("--reapprove-gates")) add("GATE_PROTECTION", "blocker", "S29-S30", "authorization", "direct-user and delegated-build reapproval/reset protections are not present", ["build/tools/lib/gate_integrity.mjs"]);
  if (!exists("build/tools/lib/recovery_resolver.mjs") || !read("build/tools/lib/recovery_resolver.mjs").includes("firstRequired")) add("LEAPFROG_CONTRACT", "error", "S05-S30", "recovery", "ordered-prefix recovery contract is missing", ["build/tools/lib/recovery_resolver.mjs"]);
  if (!read("build/tools/lib/stage_journal.mjs").includes("hashPath") || !read("build/tools/lib/recovery_resolver.mjs").includes("hashPath")) add("HASH_ALGORITHM", "error", "S14", "hashing", "stage journal and recovery do not share hashPath", ["build/tools/lib/stage_journal.mjs", "build/tools/lib/recovery_resolver.mjs"]);
  for (const f of ["build/config/autonomous_recovery.json", "build/tools/wassupdoc_autonomous.mjs", "build/tools/test_wassupdoc_autonomous.mjs"]) if (!gate.includes(f)) add("AUTONOMOUS_GATE_CLASSIFICATION", "error", "S01-S18", "hardcoded", `${f} is not listed as HARDCODED`, ["build/tools/lib/gate_integrity.mjs"]);
  try {
    const policy=json("build/config/autonomous_recovery.json");
    const workerPolicy=json("build/config/worker_orchestration.json");
    const supervisorPolicy=json("production/SUPERVISOR_POLICY.json");
    const director=workerPolicy.director||{}, activeRoutingText=JSON.stringify({director:{adapter:director.adapter,model:director.model,role:director.role,preferredModels:director.preferredModels,delegatesTo:director.delegatesTo},repair:policy.repair,reasoning:supervisorPolicy.reasoning,reasoningAdapter:supervisorPolicy.reasoningAdapter});
    const legacyActive=/opencode-go\/ox-alpha-free|ox-alpha-free/.test(activeRoutingText);
    if(policy.schemaVersion!==1||policy.stateFile!=="build/runtime/autonomous_recovery.json"||policy.canary?.stopBefore!=="S19"||policy.canary?.maxStages!==13||policy.repair?.primaryModel!=="gpt-5.6-luna"||policy.repair?.primaryWriter!=="canonical-checkout"||JSON.stringify(policy.repair?.models)!==JSON.stringify(["gpt-5.6-luna","gpt-5.6-terra"])||JSON.stringify(policy).includes("sol")||director.adapter!=="codex-router"||director.model!=="gpt-5.6-luna"||supervisorPolicy.reasoningAdapter!=="codex-router"||supervisorPolicy.reasoning?.codexModel!=="gpt-5.6-luna"||legacyActive)
      add("AUTONOMOUS_POLICY", "blocker", "S01-S18", "policy", "Astra-authorized local Luna routing policy is unsafe or still selects the deprecated OpenCode/Ox director", ["build/config/autonomous_recovery.json", "build/config/worker_orchestration.json", "production/SUPERVISOR_POLICY.json"]);
  } catch(error) { add("AUTONOMOUS_POLICY", "blocker", "S01-S18", "policy", error.message, ["build/config/autonomous_recovery.json", "build/config/worker_orchestration.json", "production/SUPERVISOR_POLICY.json"]); }
  const autonomous=exists("build/tools/wassupdoc_autonomous.mjs")?read("build/tools/wassupdoc_autonomous.mjs"):"";
  if(!/pathToFileURL\(path\.resolve\(process\.argv\[1\]\)\)\.href\s*===\s*import\.meta\.url/.test(autonomous)||/new URL\(import\.meta\.url\)\.pathname/.test(autonomous)) add("AUTONOMOUS_WINDOWS_ENTRY", "blocker", "S01", "entrypoint", "autonomous controller lacks Windows-safe main-module detection", ["build/tools/wassupdoc_autonomous.mjs"]);
  if(!/EP900 is not an allowed live canary/.test(autonomous)||!/stopBefore:STOP_BEFORE,maxStages:MAX_CANARY_STAGES/.test(autonomous)||/PRODUCTION_AGENT\s*=\s*["']user/.test(autonomous)) add("AUTONOMOUS_BOUNDARY", "blocker", "S01-S18", "authority", "autonomous controller may violate episode, stage, or user-authority boundary", ["build/tools/wassupdoc_autonomous.mjs"]);
  const activeLeasePredicate=autonomous.match(/const activeLease = boundary => ([^;]+);/)?.[1]||"";
  const activeLeaseContract=/boundary\?\.activeLease/.test(activeLeasePredicate)&&/boundary\?\.lease\?\.active/.test(activeLeasePredicate)&&/boundary\?\.boundary\?\.state === "RUNNING"/.test(activeLeasePredicate)&&/boundary\?\.state === "RUNNING"/.test(activeLeasePredicate)&&!/leaseOwner/.test(activeLeasePredicate);
  const reasoningAdapterContract=/createReasoningAdapter/.test(autonomous)&&/reasoningAdapter:createReasoningAdapter\(\{root\}\)/.test(autonomous)&&/supervisor \|\| createAutonomousSupervisor\(\{root\}\)/.test(autonomous);
  if(!activeLeaseContract||!reasoningAdapterContract||!/deterministic-opencode-diagnosis/.test(autonomous)||!/awaiting-user-gate/.test(autonomous)) add("AUTONOMOUS_RECOVERY_CONTRACT", "blocker", "S01-S18", "recovery", "autonomous controller lost explicit lease-state, production reasoning-adapter, deterministic-diagnosis, or user-gate recovery protections", ["build/tools/wassupdoc_autonomous.mjs"]);
}
const result = { ok: !findings.some(x => x.severity === "blocker" || x.severity === "error"), checkedAt: new Date().toISOString(), head: (() => { try { return execFileSync("git", ["rev-parse", "HEAD"], {cwd: root, encoding: "utf8"}).trim(); } catch { return null; } })(), findings, summary: { total: findings.length, blockers: findings.filter(x => x.severity === "blocker").length, errors: findings.filter(x => x.severity === "error").length, warnings: findings.filter(x => x.severity === "warning").length, stageRunnerIdentityCollisions: globalThis.identityMap || {} } };
console.log(JSON.stringify(result, null, 2));
process.exitCode = result.ok ? 0 : 1;
