#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {readJson} from "./lib/files.mjs";
import {testProviderContracts} from "./test_provider_contracts.mjs";

export function validateArchitecture(root = process.cwd()) {
  const required = [
    ".env.example", ".gitignore", "AGENTS.md", "CLAUDE.md", "PRODUCTION_MASTER.md", "CAPABILITIES_FOR_CLAUDE.md", "CREDENTIALS.md", "API_PROVIDER_CONTRACTS.md", "STORYBOARD_WORKFLOW.md", "RUN_FAILURE_PLAYBOOK.md", "SCRIPT_RESEARCH_CONTRACT.md", "PIPELINE_STATE.md", "LESSONS.md", "build/tools/stage_runner.mjs", "build/tools/stage_status.mjs", "build/tools/lib/stage_journal.mjs", "build/tools/lib/stage_context.mjs", "build/tools/lib/census_integrity.mjs", "build/tools/lib/documentary_evidence.mjs", "build/tools/preflight_media_sources.mjs", "build/tools/validate_media_plan.mjs", "build/tools/media_library_census.mjs", "build/tools/verify_library_review.mjs", "build/tools/verify_media_review.mjs", "build/tools/register_generated_media.mjs", "build/tools/verify_generated_media.mjs", "build/tools/verify_music_review.mjs", "build/tools/verify_narration_review.mjs", "build/tools/verify_sfx_review.mjs", "build/tools/audit_documentary.mjs", "build/tools/render_documentary_chapters.mjs", "build/tools/audit_documentary_semantic.mjs", "build/tools/concat_documentary.mjs", "build/tools/run_documentary.mjs", "build/tools/reset_episode.mjs", "build/tools/final_acceptance.mjs",
    "production/CHANNEL_PROFILE.md", "production/BRAND_SYSTEM.md", "production/AUDIENCE_STYLE.md", "production/DESIGN.md", "production/NEXT_STEP.md", "production/SCENES.schema.json", "production/CHAPTERS.schema.json", "production/storyboard/REVISION_INPUT.example.json", "production/storyboard/REVIEW_INPUT.example.json",
    "build/config/provider_registry.json", "build/config/provider_contracts.json", "build/config/documentary_profile.json", "build/config/storyboard_intelligence.json", "build/config/generated_image_profile.json", "build/config/image_treatment_policy.json", "build/config/music_scoring_policy.json", "build/config/narration_profile.json", "build/config/skill_routing.json"
  ];
  const errors = [];
  for (const relative of required) if (!fs.existsSync(path.join(root, relative))) errors.push(`missing ${relative}`);
  const configs = required.filter(file => file.endsWith(".json"));
  for (const relative of configs) try { readJson(path.join(root, relative)); } catch (error) { errors.push(`${relative}: invalid JSON (${error.message})`); }

  if (errors.some(error => error.startsWith("missing "))) throw new Error(`ARCHITECTURE FAIL:\n- ${errors.join("\n- ")}`);
  const routing = readJson(path.join(root, "build", "config", "skill_routing.json"));
  const skillNames = [...new Set(Object.values(routing.stages || {}).flat().map(value => String(value).split(":")[0]))];
  for (const name of skillNames) if (!fs.existsSync(path.join(root, ".agents", "skills", name, "SKILL.md"))) errors.push(`project-local skill missing: ${name}`);

  const imageProfile = readJson(path.join(root, "build", "config", "generated_image_profile.json"));
  const codexSkill = path.join(process.env.USERPROFILE || "", ".codex", "skills", ".system", "imagegen", "SKILL.md");
  if (!imageProfile.routes?.["codex-in-house"] || !fs.existsSync(codexSkill)) errors.push("Codex in-house GPT Image 2 route or imagegen skill is missing");
  if (!imageProfile.routes?.["ai33-api"] || !fs.existsSync(path.join(root, "build", "tools", "generate_image_ai33.mjs"))) errors.push("AI33 GPT Image 2 route is missing");

  const providerTest = path.join(root,"build","tools","test_provider_contracts.mjs");
  if (!fs.existsSync(providerTest)) errors.push("provider contract test is missing");
  else try { testProviderContracts(root); } catch (error) { errors.push(error.message); }

  const packageFile = path.join(root, "package.json");
  const packageJson = readJson(packageFile);
  for (const [name, command] of Object.entries(packageJson.scripts || {})) {
    const match = String(command).match(/\b(build[\\/]tools[\\/][^\s"]+\.(?:mjs|ps1))\b/i);
    if (match && !fs.existsSync(path.join(root, match[1]))) errors.push(`package script ${name} targets missing ${match[1]}`);
  }

  const ignore = fs.readFileSync(path.join(root, ".gitignore"), "utf8").split(/\r?\n/).map(line => line.trim());
  if (!ignore.includes(".env") && !ignore.includes("/.env")) errors.push(".env is not explicitly git-ignored");
  const scanFiles = required.filter(file => /\.(md|json)$/i.test(file)).concat(["package.json", "START_HERE.md", "HANDOFF.md", "BRIEF.md"]);
  const secretPatterns = [
    /\bsk_[A-Za-z0-9_-]{20,}\b/,
    /\bBearer\s+[A-Za-z0-9._~-]{40,}\b/i,
    /^\s*(?:AI33_API_KEY|EUROPEANA_API_KEY|DATA_GOV_API_KEY|NARA_API_KEY|DPLA_API_KEY|TROVE_API_KEY|WIKIMEDIA_CLIENT_SECRET|WIKIMEDIA_ACCESS_TOKEN)\s*[:=]\s*(?!PENDING\b|<|\$\{)[^\s"']{8,}/im
  ];
  for (const relative of [...new Set(scanFiles)]) {
    const target = path.join(root, relative);
    if (!fs.existsSync(target)) continue;
    const text = fs.readFileSync(target, "utf8");
    if (secretPatterns.some(pattern => pattern.test(text))) errors.push(`${relative} appears to contain a secret value`);
  }
  if (errors.length) throw new Error(`ARCHITECTURE FAIL:\n- ${errors.join("\n- ")}`);
  return {files: required.length, skills: skillNames.length, imageRoutes: 2};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = validateArchitecture();
  console.log(`ARCHITECTURE PASS: ${result.files} required artifacts, ${result.skills} routed skills, and ${result.imageRoutes} GPT Image 2 routes verified.`);
}
