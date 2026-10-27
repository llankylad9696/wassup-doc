import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";

// UPSTREAM-DOCS: https://github.com/heygen-com/hyperframes/blob/main/skills/hyperframes-registry/SKILL.md — production prompts load only the configured official skill sections verbatim.

const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));

function resolveSkillFile(root, skill, file) {
  const relative = String(file || "").replaceAll("\\", "/");
  if (!skill || !relative || path.posix.isAbsolute(relative) || relative.split("/").some(part => !part || part === "." || part === "..")) {
    throw Object.assign(new Error(`official skill path is unsafe: ${skill || "<skill>"}/${relative || "<file>"}`), {code: "SKILL_SECTION_MISSING"});
  }
  const candidates = [path.join(root, ".agents/skills", skill, ...relative.split("/")), path.join(os.homedir(), ".agents/skills", skill, ...relative.split("/"))];
  for (const candidate of candidates) if (fs.existsSync(candidate) && fs.lstatSync(candidate).isFile() && !fs.lstatSync(candidate).isSymbolicLink()) return candidate;
  throw Object.assign(new Error(`official skill file missing: ${skill}/${relative}`), {code: "SKILL_SECTION_MISSING"});
}

function sectionForHeading(contents, heading) {
  const lines = String(contents).replace(/\r\n/g, "\n").split("\n");
  const target = String(heading || "").trim();
  let start = -1, level = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const match = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(lines[index]);
    if (match && match[2] === target) { start = index; level = match[1].length; break; }
  }
  if (start < 0) throw Object.assign(new Error(`official skill heading missing: ${target}`), {code: "SKILL_SECTION_MISSING"});
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    const match = /^(#{1,6})\s+/.exec(lines[index]);
    if (match && match[1].length <= level) { end = index; break; }
  }
  return lines.slice(start, end).join("\n").trimEnd().slice(0, 2000);
}

export function skillSections(stage, {root = process.cwd()} = {}) {
  const projectConfig = path.join(root, "build/config/skill_routing.json");
  const engineRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
  const configRoot = fs.existsSync(projectConfig) ? root : engineRoot;
  const config = readJson(path.join(configRoot, "build/config/skill_routing.json"));
  const declarations = config?.officialSkillSections?.[stage];
  if (!Array.isArray(declarations) || !declarations.length) throw Object.assign(new Error(`official skill sections are not configured for ${stage}`), {code: "SKILL_SECTION_MISSING"});
  const sections = [];
  for (const declaration of declarations) {
    if (!declaration || typeof declaration.skill !== "string" || typeof declaration.file !== "string" || !Array.isArray(declaration.headings) || !declaration.headings.length) {
      throw Object.assign(new Error(`official skill section declaration is malformed for ${stage}`), {code: "SKILL_SECTION_MISSING"});
    }
    const absolute = resolveSkillFile(root, declaration.skill, declaration.file);
    const relative = path.relative(root, absolute).replaceAll("\\", "/");
    const contents = fs.readFileSync(absolute, "utf8");
    for (const heading of declaration.headings) {
      const text = sectionForHeading(contents, heading);
      sections.push({text, citation: {skill: declaration.skill, file: relative, heading, sha256: sha256(text)}});
    }
  }
  const text = sections.map(row => row.text).join("\n\n");
  const citations = sections.map(row => row.citation);
  return {text, citations, hash: sha256(JSON.stringify({text, citations}))};
}
