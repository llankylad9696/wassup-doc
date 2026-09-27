#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {readJson} from "./lib/files.mjs";
import {testProviderContracts} from "./test_provider_contracts.mjs";

export function imageGeneratorToolPath(root, provider) {
  const name = String(provider || "").trim().toLowerCase();
  if (!name) return null;
  const slugs = [...new Set([name, name.replace(/[^a-z0-9]/g, "")])];
  return slugs.map(slug => path.join(root, "build", "tools", `generate_image_${slug}.mjs`)).find(file => fs.existsSync(file)) || null;
}

export function validateArchitecture(root = process.cwd()) {
  const required = [
    ".env.example", ".gitignore", "AGENTS.md", "CLAUDE.md", "PRODUCTION_MASTER.md", "CREDENTIALS.md", "API_PROVIDER_CONTRACTS.md", "STORYBOARD_WORKFLOW.md", "RUN_FAILURE_PLAYBOOK.md", "SCRIPT_RESEARCH_CONTRACT.md", "PIPELINE_STATE.md", "LESSONS.md", "build/tools/stage_runner.mjs", "build/tools/stage_status.mjs", "build/tools/lib/stage_journal.mjs", "build/tools/lib/stage_context.mjs", "build/tools/lib/census_integrity.mjs", "build/tools/preflight_media_sources.mjs", "build/tools/validate_media_plan.mjs", "build/tools/media_library_census.mjs", "build/tools/verify_library_review.mjs", "build/tools/verify_media_review.mjs", "build/tools/register_credited_excerpt.mjs", "build/tools/validate_credited_excerpts.mjs", "build/tools/research_evidence_generic.mjs", "build/tools/register_generated_media.mjs", "build/tools/verify_generated_media.mjs", "build/tools/verify_music_review.mjs", "build/tools/verify_narration_review.mjs", "build/tools/verify_sfx_review.mjs", "build/tools/reset_episode.mjs", "build/tools/final_acceptance.mjs",
    "production/CHANNEL_PROFILE.md", "production/BRAND_SYSTEM.md", "production/AUDIENCE_STYLE.md", "production/DESIGN.md", "production/NEXT_STEP.md", "production/storyboard/REVISION_INPUT.example.json", "production/storyboard/REVIEW_INPUT.example.json",
    "build/config/provider_registry.json", "build/config/provider_contracts.json", "build/config/storyboard_intelligence.json", "build/config/generated_image_profile.json", "build/config/image_treatment_policy.json", "build/config/music_scoring_policy.json", "build/config/narration_profile.json", "build/config/skill_routing.json", "build/config/credited_excerpt_policy.json"
  ];
  const errors = [];
  for (const relative of required) if (!fs.existsSync(path.join(root, relative))) errors.push(`missing ${relative}`);
  const configs = required.filter(file => file.endsWith(".json"));
  for (const relative of configs) try { readJson(path.join(root, relative)); } catch (error) { errors.push(`${relative}: invalid JSON (${error.message})`); }

  if (errors.some(error => error.startsWith("missing "))) throw new Error(`ARCHITECTURE FAIL:\n- ${errors.join("\n- ")}`);
  const routing = readJson(path.join(root, "build", "config", "skill_routing.json"));
  const skillNames = [...new Set(Object.values(routing.stages || {}).flat().map(value => String(value).split(":")[0]))];
  for (const name of skillNames) if (!fs.existsSync(path.join(root, ".agents", "skills", name, "SKILL.md"))) errors.push(`project-local skill missing: ${name}`);

  // IMAGE ROUTES, DATA-DRIVEN (2026-08-06). This used to demand two specific route KEYS
  // ("codex-in-house", "ai33-api") by name, so a channel wired to different image generators failed
  // architecture validation even though its setup was complete -- and, in the other direction, the
  // third route this profile already declares (pollinations-api) was validated by nothing at all.
  // The profile is channel DATA; the rule is that EVERY route it declares must actually be backed
  // by something on this machine: either the skill it names, or the generator tool for its provider.
  const imageProfile = readJson(path.join(root, "build", "config", "generated_image_profile.json"));
  const imageRouteEntries = Object.entries(imageProfile.routes || {});
  if (!imageRouteEntries.length) errors.push("generated_image_profile.json declares no image-generation routes");
  const home = process.env.USERPROFILE || os.homedir() || "";
  for (const [routeName, route] of imageRouteEntries) {
    if (route?.requiredSkill) {
      const skillFile = path.join(home, ".codex", "skills", ".system", String(route.requiredSkill), "SKILL.md");
      if (!fs.existsSync(skillFile)) errors.push(`image route ${routeName} requires the "${route.requiredSkill}" skill, which is not installed (${skillFile})`);
      continue;
    }
    const provider = String(route?.provider || "");
    if (!provider) { errors.push(`image route ${routeName} declares neither requiredSkill nor provider -- nothing can execute it`); continue; }
    const tool = imageGeneratorToolPath(root, provider);
    if (!tool) errors.push(`image route ${routeName} names provider "${provider}" but build/tools/generate_image_${provider}.mjs does not exist`);
  }

  const providerTest = path.join(root,"build","tools","test_provider_contracts.mjs");
  if (!fs.existsSync(providerTest)) errors.push("provider contract test is missing");
  else try { testProviderContracts(root); } catch (error) { errors.push(error.message); }

  const packageFile = path.join(root, "package.json");
  const packageJson = readJson(packageFile);
  for (const [name, command] of Object.entries(packageJson.scripts || {})) {
    const matches = String(command).matchAll(/\b(build[\\/]tools[\\/][^\s"]+\.(?:mjs|ps1))\b/gi);
    for (const match of matches) if (!fs.existsSync(path.join(root, match[1]))) errors.push(`package script ${name} targets missing ${match[1]}`);
  }

  const ignore = fs.readFileSync(path.join(root, ".gitignore"), "utf8").split(/\r?\n/).map(line => line.trim());
  if (!ignore.includes(".env") && !ignore.includes("/.env")) errors.push(".env is not explicitly git-ignored");
  // START_HERE.md / HANDOFF.md dropped 2026-08-07 with the files themselves; CONTINUE_HERE.md
  // now carries the new-episode entry path this secret scan used to cover.
  const scanFiles = required.filter(file => /\.(md|json)$/i.test(file)).concat(["package.json", "CONTINUE_HERE.md", "BRIEF.md"]);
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
  return {files: required.length, skills: skillNames.length, imageRoutes: imageRouteEntries.length};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = validateArchitecture();
  console.log(`ARCHITECTURE PASS: ${result.files} required artifacts, ${result.skills} routed skills, and ${result.imageRoutes} GPT Image 2 routes verified.`);
}
