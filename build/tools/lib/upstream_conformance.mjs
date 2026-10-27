// Upstream conformance (user hard rule 2026-10-27): HyperFrames, the HyperFrames app/CLI and Remotion are used exactly as their
// official docs, sites, skills and CLI output say. Shared by test_upstream_conformance.mjs and plan/tools/upstream_order_guard.mjs.
// UPSTREAM-DOCS: https://hyperframes.heygen.com/docs (HyperFrames), https://www.remotion.dev/docs (Remotion), the installed
// skills/hyperframes* and skills/remotion* references, and `hyperframes add <name> --json` output.
import fs from "node:fs";
import path from "node:path";

export const UPSTREAM_INTEGRATION_PATTERN = /hyperframes|@remotion\/|data-composition-src|__timelines/i;
export const OFFICIAL_SOURCE_PATTERN = /hyperframes\.heygen\.com|remotion\.dev|github\.com\/heygen-com|github\.com\/remotion-dev|skills[\\/](?:hyperframes|remotion)[\w-]*|hyperframes(?:-cli|-registry|-core|-media|-animation)?[\\/]references|Programs[\\/]HyperFrames|`?(?:npx\s+)?hyperframes\s+(?:add|catalog|docs|check|lint|render)\b[^`\n]*--json/i;
export const FIRST_GUARDED_ORDER = 791;

/** Engine files (build/tools, build/treatments; tests, fixtures and legacy excluded) that integrate HyperFrames or Remotion. */
export function upstreamIntegrationFiles(root) {
  const out = [];
  const walk = dir => {
    for (const entry of fs.existsSync(dir) ? fs.readdirSync(dir, {withFileTypes: true}) : []) {
      const file = path.join(dir, entry.name), rel = path.relative(root, file).replaceAll("\\", "/");
      if (entry.isDirectory()) { if (!/^(?:fixtures|legacy|node_modules)$/.test(entry.name)) walk(file); continue; }
      if (!/\.mjs$/.test(entry.name) || /(^|\/)test_[^/]+\.mjs$|\.test\.mjs$/.test(rel)) continue;
      if (UPSTREAM_INTEGRATION_PATTERN.test(fs.readFileSync(file, "utf8"))) out.push(rel);
    }
  };
  walk(path.join(root, "build/tools")); walk(path.join(root, "build/treatments"));
  return out.sort();
}

/** An order (W791+) that changes an integration file must cite an official source in its Design refs line. */
export function orderUpstreamProblem(orderText, id, integrationFiles) {
  const match = /^W(\d+)[a-z]*$/.exec(String(id || ""));
  if (!match || Number(match[1]) < FIRST_GUARDED_ORDER) return null;
  const filesBlock = (/^Files:\s*\n([\s\S]*?)^(?:Changes|Acceptance):/m.exec(orderText) || [])[1] || "";
  const touched = integrationFiles.filter(rel => filesBlock.includes(rel));
  if (!touched.length) return null;
  const refs = (/^Design refs:\s*(.*)$/m.exec(orderText) || [])[1] || "";
  return OFFICIAL_SOURCE_PATTERN.test(refs) ? null
    : `${id} changes HyperFrames/Remotion integration files (${touched.join(", ")}) without an official doc, skill reference or CLI --json source in Design refs`;
}
