import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {fetchEcosystemSources, sourceRecords, capabilityTagsFor, loadFixtureSources, nonInstallableReason} from "./lib/ecosystem_sources.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const MAP_PATH = path.join(ROOT, "build/config/ecosystem_capability_map.json");
const VALID_KINDS = new Set(["block", "component", "example", "template", "package", "integration", "effect", "helper", "cli-feature", "skill", "media-tool"]);
const VALID_STATUSES = new Set(["INTEGRATED", "INTAKE", "GAP", "GAP-LICENCE", "NOT-INSTALLABLE"]);
const VALID_LICENSES = new Set(["MIT", "MIT-0", "ISC", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "Unlicense", "CC0-1.0"]);
const NO_LICENSE_BASIS = "NO-LICENCE (user risk accepted 2026-10-25)";
const ORDER_PATHS = [
  "plan/orders/W751/W751.opus.md",
  "plan/orders/W753",
  "plan/orders/W755/W755.opus.md",
  "plan/orders/W756",
];
const TEXT_EXTENSIONS = new Set([".mjs", ".js", ".json", ".ts", ".tsx", ".md", ".html", ".css"]);

const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), {recursive:true});
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
};
const slug = value => String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const normalize = value => String(value || "").toLowerCase().replace(/[^a-z0-9@/.-]+/g, " ").replace(/\s+/g, " ").trim();

function collectFiles(target, output = []) {
  if (!fs.existsSync(target)) return output;
  const stat = fs.statSync(target);
  if (stat.isFile()) {
    if (TEXT_EXTENSIONS.has(path.extname(target).toLowerCase())) output.push(target);
    return output;
  }
  for (const entry of fs.readdirSync(target, {withFileTypes:true})) {
    if (["node_modules", ".git", "runtime", "fixtures", "goldens", "media", "assets"].includes(entry.name)) continue;
    const file = path.join(target, entry.name);
    if (entry.isDirectory()) collectFiles(file, output);
    else if (entry.isFile() && TEXT_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) output.push(file);
  }
  return output;
}

function statusInputs(root) {
  const packageJson = readJson(path.join(root, "package.json"));
  const dependencies = {...packageJson.dependencies, ...packageJson.devDependencies, ...packageJson.optionalDependencies};
  const configDirectory = path.join(root, "build/config");
  const capabilityConfigFiles = fs.existsSync(configDirectory) ? fs.readdirSync(configDirectory)
    .filter(name => name === "treatment_registry.json" || name === "hyperframes_catalog_adopted.json" || /hyperframes_catalog_index.*\.json$/i.test(name))
    .map(name => path.join(configDirectory, name)) : [];
  const codeFiles = [
    ...collectFiles(path.join(root, "build/tools")),
    ...collectFiles(path.join(root, "build/treatments")),
    ...capabilityConfigFiles,
    ...collectFiles(path.join(root, "engine")),
    path.join(root, "package.json"),
  ].filter(file => fs.existsSync(file));
  const code = codeFiles.filter(file => {
    const relative = path.relative(root, file).replaceAll("\\", "/");
    return !/(^|\/)(test|tests|fixtures|goldens)\//i.test(relative) && !/(^|\/)test[^/]*\.(?:mjs|js|ts)$/i.test(relative) && !/ecosystem_(?:census|sources)\.mjs$/i.test(relative);
  }).map(file => ({file:path.relative(root, file).replaceAll("\\", "/"), text:fs.readFileSync(file, "utf8")}));
  const orders = [];
  for (const orderPath of ORDER_PATHS) {
    const full = path.join(root, orderPath);
    if (!fs.existsSync(full)) continue;
    if (fs.statSync(full).isFile()) orders.push({path:orderPath, text:fs.readFileSync(full, "utf8")});
    else for (const file of collectFiles(full)) orders.push({path:path.relative(root, file).replaceAll("\\", "/"), text:fs.readFileSync(file, "utf8")});
  }
  const adoptedFile = path.join(root, "build/config/hyperframes_catalog_adopted.json");
  const adopted = fs.existsSync(adoptedFile) ? readJson(adoptedFile) : {items:[]};
  const adoptedIds = new Set((adopted.items || []).map(item => normalize(item.id || item.name)));
  const treatmentFile = path.join(root, "build/config/treatment_registry.json");
  const treatments = fs.existsSync(treatmentFile) ? readJson(treatmentFile).treatments || [] : [];
  const treatmentIds = new Set(treatments.map(item => normalize(item.id)));
  const grantsFile = fs.existsSync(path.join(configDirectory, "licence_grants.json"))
    ? readJson(path.join(configDirectory, "licence_grants.json")) : {grants:[]};
  if (!Array.isArray(grantsFile.grants)) throw new Error("ecosystem-census-licence-grants-invalid");
  for (const grant of grantsFile.grants) {
    if (!grant.id || !grant.holder || !grant.scope || !grant.evidenceUrl || !grant.decisionRef || !grant.recheckWhen) {
      throw new Error("ecosystem-census-licence-grant-row-incomplete");
    }
  }
  return {dependencies, code, orders, adoptedIds, treatmentIds, grants:grantsFile.grants};
}

function tokenAppears(text, token) {
  const value = normalize(token);
  if (!value || value.length < 3) return false;
  if (value.startsWith("@")) return text.includes(value);
  if (value.includes("-")) return new RegExp(`(^|[^a-z0-9])${value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[^a-z0-9])`, "i").test(text);
  return false;
}

function integrationSignals(row, inputs) {
  const refs = [];
  const packageName = String(row.packageName || (row.kind === "package" ? row.name || row.title : ""));
  if (packageName && inputs.dependencies[packageName]) refs.push(`package.json#${packageName}`);
  const identity = normalize(row.name || row.sourceName || row.id || row.title);
  if (row.ecosystem === "hyperframes" && (inputs.adoptedIds.has(identity) || inputs.treatmentIds.has(identity))) {
    refs.push(inputs.adoptedIds.has(identity) ? "build/config/hyperframes_catalog_adopted.json" : "build/config/treatment_registry.json");
  }
  const command = row.command;
  for (const entry of inputs.code) {
    if (entry.file === "package.json") continue;
    let matched = false;
    if (command && row.kind === "cli-feature") {
      const sourceText = entry.text.toLowerCase();
      matched = sourceText.includes(`hyperframes ${command.toLowerCase()}`) || sourceText.includes(`hyperframes.mjs ${command.toLowerCase()}`) ||
        sourceText.includes(`command: "${command.toLowerCase()}"`) || sourceText.includes(`command: '${command.toLowerCase()}'`);
    } else {
      const candidates = [row.name, row.sourceName, row.id, row.itemId].filter(Boolean);
      matched = candidates.some(value => tokenAppears(entry.text, value));
    }
    if (matched) refs.push(entry.file);
  }
  return [...new Set(refs)];
}

function licenseState(license) {
  const value = String(license || "UNKNOWN").trim();
  if (!value || /^(unknown|noassertion|none|not specified|not declared|unverified|unlicensed)$/i.test(value) || /unknown|no license|see license in/i.test(value)) return "unknown";
  if (/\b(?:NC|non.?commercial)\b/i.test(value)) return "incompatible";
  const terms = value.split(/\s+(?:AND|OR)\s+/i).map(term => term.trim());
  return terms.length && terms.every(term => VALID_LICENSES.has(term)) ? "known" : "incompatible";
}

function grantFor(row, grants) {
  return grants.find(grant => {
    if (grant.id !== "remotion-free-license" || row.ecosystem !== "remotion") return false;
    if (row.kind === "package") {
      const name = String(row.packageName || row.name || row.title || "").trim();
      return name === "remotion" || name.startsWith("@remotion/");
    }
    // Official Remotion items (user Free License, DECISIONS 2026-10-25): remotion.dev pages under the Remotion license and
    // repositories of the remotion-dev organisation.
    if (/^Remotion license/i.test(String(row.license || "")) && /https?:\/\/(?:www\.)?remotion\.dev\//i.test(String(row.url || ""))) return true;
    if (/https?:\/\/github\.com\/remotion-dev\//i.test(String(row.repository || row.libraryRepository || row.url || ""))) return true;
    return row.kind === "skill" && /https?:\/\/(?:www\.)?remotion\.dev\/docs\/ai\/skills/i.test(String(row.url || ""));
  }) || null;
}

function orderNames(row, order) {
  const text = normalize(order.text);
  if (row.ecosystem === "remotion" && row.collection === "Remotion Elements" && /\belements\b/.test(text)) return true;
  const candidates = [row.name, row.title, row.parentTitle, row.collection, row.packageName, row.sourceName]
    .filter(Boolean).map(normalize).filter(value => value.length >= 4);
  if (candidates.some(candidate => text.includes(candidate))) return true;
  const id = slug(row.id || row.name || row.title);
  if (id.length >= 7 && text.includes(id.replaceAll("-", " "))) return true;
  if (row.ecosystem === "hyperframes" && ["block", "component", "example"].includes(row.kind) && /full hyperframes registry|every registry item|all registry items|entire registry/.test(text)) return true;
  if (row.ecosystem === "remotion" && row.kind !== "package" && /\b(?:mit|mit-0)\b/.test(text) && /full remotion library|remotion library as a second catalog source|intake mit\s*\/\s*mit-0 compositions/.test(text) && /\b(?:mit|mit-0)\b/i.test(row.license || "")) return true;
  return false;
}

function deriveStatus(row, inputs) {
  const reason = nonInstallableReason(row);
  if (reason) return {engineStatus:"NOT-INSTALLABLE", engineRef:null, reason};
  const grant = grantFor(row, inputs.grants);
  const userRiskAccepted = (row.license === "NONE" || row.license === "UNLICENSED") && row.licenseBasis === NO_LICENSE_BASIS;
  const license = licenseState(row.license);
  if (!grant && !userRiskAccepted && license !== "known") return {engineStatus:"GAP-LICENCE", engineRef:null};
  const clearedBasis = grant ? grant.id : userRiskAccepted ? NO_LICENSE_BASIS : null;
  const integrations = integrationSignals(row, inputs);
  if (integrations.length) return {engineStatus:"INTEGRATED", engineRef:integrations[0], ...(clearedBasis ? {licenceBasis:clearedBasis} : {})};
  const intake = inputs.orders.find(order => orderNames(row, order));
  if (intake) return {engineStatus:"INTAKE", engineRef:intake.path, ...(clearedBasis ? {licenceBasis:clearedBasis} : {})};
  return {engineStatus:"GAP", engineRef:null, ...(clearedBasis ? {licenceBasis:clearedBasis} : {})};
}

function makeMap({sources, root = ROOT, generatedAt = new Date().toISOString()} = {}) {
  const inputs = statusInputs(root);
  const rawRows = sourceRecords(sources);
  const seen = new Set();
  const capabilities = rawRows.map(row => {
    const title = String(row.title || row.name || row.command || row.id || "").trim();
    const sourceName = String(row.name || row.command || title).trim();
    const kind = row.kind;
    if (!VALID_KINDS.has(kind)) throw new Error(`ecosystem-census-kind-invalid: ${kind} (${title})`);
    const idBase = `${row.ecosystem}:${kind}:${slug(row.id || sourceName || title)}`;
    const id = seen.has(idBase) ? `${idBase}:${slug(row.section || row.category || row.parentTitle || "duplicate")}` : idBase;
    if (seen.has(id)) throw new Error(`ecosystem-census-duplicate-id: ${id}`);
    seen.add(id);
    const license = String(row.license || row.licence || row.spdxId || "UNKNOWN");
    const capabilityTags = [...new Set([
      ...capabilityTagsFor(`${row.section || ""} ${row.category || ""} ${title} ${row.description || ""} ${(row.tags || []).join(" ")}`),
      ...(row.tags || []).map(slug).filter(Boolean),
    ])].sort();
    const status = deriveStatus({...row, id, name:sourceName, title, kind, license}, inputs);
    const url = String(row.url || row.sourceUrl || "");
    const sourceFetchedAt = row.sourceFetchedAt || sources.generatedAt || generatedAt;
    if (!url || !Number.isFinite(Date.parse(sourceFetchedAt))) throw new Error(`ecosystem-census-source-evidence-incomplete: ${id}`);
    return {
      id, ecosystem:row.ecosystem, kind, title, url, licence:license,
      capabilityTags, engineStatus:status.engineStatus, engineRef:status.engineRef,
      licenceSelectionPriority:status.engineStatus === "GAP-LICENCE" || status.engineStatus === "NOT-INSTALLABLE" ? 2 : license === "NONE" || license === "UNLICENSED" ? 1 : 0,
      ...(status.licenceBasis ? {licenceBasis:status.licenceBasis} : {}),
      ...(row.licenseEvidence || status.engineStatus === "GAP-LICENCE" ? {licenceEvidence:String(row.licenseEvidence || url)} : {}),
      ...(status.reason ? {notInstallableReason:status.reason} : {}),
      ...(row.repositoryCommit ? {repositoryCommit:String(row.repositoryCommit)} : {}),
      ...(row.parentTitle ? {parentTitle:row.parentTitle} : {}),
      ...(row.section ? {sourceSection:row.section} : {}),
      ...(row.description ? {description:String(row.description).trim()} : {}),
      sourceFetchedAt,
    };
  }).sort((a,b) => a.ecosystem.localeCompare(b.ecosystem) || a.capabilityTags.join("|").localeCompare(b.capabilityTags.join("|")) || a.licenceSelectionPriority-b.licenceSelectionPriority || a.engineStatus.localeCompare(b.engineStatus) || a.id.localeCompare(b.id));
  const ids = new Set();
  for (const row of capabilities) {
    if (!row.id || ids.has(row.id)) throw new Error(`ecosystem-census-duplicate-id: ${row.id}`);
    ids.add(row.id);
    if (!VALID_STATUSES.has(row.engineStatus) || !Array.isArray(row.capabilityTags) || !Number.isInteger(row.licenceSelectionPriority)) throw new Error(`ecosystem-census-row-invalid: ${row.id}`);
  }
  return {schemaVersion:1, generatedAt, sourceCount:sources.sources?.length || 0, capabilityCount:capabilities.length, sources:sources.sources || [], capabilities};
}

export function compareUpstreamToMap({sources, map, root = ROOT} = {}) {
  const seen = new Set();
  const expectedIds = sourceRecords(sources).map(row => {
    const base = `${row.ecosystem}:${row.kind}:${slug(row.id || row.name || row.command || row.title)}`;
    const id = seen.has(base) ? `${base}:${slug(row.section || row.category || row.parentTitle || "duplicate")}` : base;
    seen.add(id);
    return id;
  });
  const existing = new Set((map?.capabilities || []).map(row => row.id));
  const missing = expectedIds.filter(id => !existing.has(id));
  const mapIds = new Set();
  const duplicates = [];
  for (const row of map?.capabilities || []) {
    if (mapIds.has(row.id)) duplicates.push(row.id);
    mapIds.add(row.id);
  }
  return {missing:[...new Set(missing)].sort(), duplicates, expectedCount:expectedIds.length, mappedCount:map?.capabilities?.length || 0};
}

export function countStatuses(map) {
  const counts = {};
  for (const row of map.capabilities || []) {
    counts[row.ecosystem] ??= Object.fromEntries([...VALID_STATUSES].map(status => [status, 0]));
    counts[row.ecosystem][row.engineStatus] = (counts[row.ecosystem][row.engineStatus] || 0) + 1;
  }
  return counts;
}

export function gapGroups(map) {
  const groups = new Map();
  for (const row of map.capabilities || []) {
    if (!["GAP", "GAP-LICENCE"].includes(row.engineStatus)) continue;
    const tags = row.capabilityTags.length ? row.capabilityTags : ["uncategorized"];
    for (const tag of tags) {
      const key = `${row.engineStatus}:${tag}`;
      if (!groups.has(key)) groups.set(key, {status:row.engineStatus, tag, rows:[]});
      groups.get(key).rows.push(row);
    }
  }
  return [...groups.values()].sort((a,b) => a.status.localeCompare(b.status) || a.tag.localeCompare(b.tag));
}

function printCounts(map) {
  const counts = countStatuses(map);
  for (const ecosystem of Object.keys(counts).sort()) {
    const row = counts[ecosystem];
    process.stdout.write(`${ecosystem}: ${Object.entries(row).map(([status,count]) => `${status}=${count}`).join("  ")}  TOTAL=${Object.values(row).reduce((sum,count)=>sum+count,0)}\n`);
  }
  process.stdout.write(`total capabilities: ${map.capabilityCount}\n`);
}

function printGapGroups(map) {
  for (const group of gapGroups(map)) {
    process.stdout.write(`\n${group.tag} / ${group.status} (${group.rows.length})\n`);
    for (const row of group.rows) process.stdout.write(`- ${row.title} [${row.ecosystem}/${row.kind}; ${row.licence}] ${row.url} {${row.id}}\n`);
  }
}

function renderReport(map) {
  const counts = countStatuses(map);
  const gapRows = map.capabilities.filter(row => ["GAP", "GAP-LICENCE"].includes(row.engineStatus));
  const licenceGapRows = map.capabilities.filter(row => row.engineStatus === "GAP-LICENCE");
  const nonInstallableCount = map.capabilities.filter(row => row.engineStatus === "NOT-INSTALLABLE").length;
  const groups = gapGroups(map);
  const lines = [
    "# W757b — HyperFrames + Remotion ecosystem census",
    "",
    `Live census generated ${map.generatedAt}. The map contains ${map.capabilityCount} capabilities; ${gapRows.length} unique rows are GAP or GAP-LICENCE and ${nonInstallableCount} are NOT-INSTALLABLE. Gap rows appear under every applicable capability tag, so a row may repeat across groups.`,
    "",
    "## Sources",
    "",
    "| Source | Fetched | Items | URL |",
    "|---|---|---:|---|",
    ...map.sources.map(source => `| ${source.name} | ${source.fetchedAt} | ${source.itemCount ?? "—"} | [source](${source.url}) |`),
    "",
    "The W757 source inventory retains the upstream listing and HTTP validator snapshots under `plan/orders/W757/inventory/upstream/`. This W757b report and map retain the commit-bound licence evidence and exact repository URLs used for this census. The census reuses ETag/Last-Modified snapshots; the HyperFrames CLI help and pinned registry listing are bound to the installed package version.",
    "",
    "## Status counts by ecosystem",
    "",
    "| Ecosystem | INTEGRATED | INTAKE | GAP | GAP-LICENCE | NOT-INSTALLABLE | Total |",
    "|---|---:|---:|---:|---:|---:|---:|",
    ...Object.entries(counts).sort(([a],[b])=>a.localeCompare(b)).map(([ecosystem, row]) => `| ${ecosystem} | ${row.INTEGRATED} | ${row.INTAKE} | ${row.GAP} | ${row["GAP-LICENCE"]} | ${row["NOT-INSTALLABLE"]} | ${Object.values(row).reduce((sum,count)=>sum+count,0)} |`),
    "",
    "## Status derivation",
    "",
    "INTEGRATED is set when the capability is referenced by a package dependency, the HyperFrames adopted/treatment catalog, or production engine tooling. INTAKE is set when an open W751/W753/W755/W756 order names the capability or its named collection. The Remotion Free License grant clears official `remotion`, `@remotion/*` packages and official Remotion skills. Allowed repository licences are MIT, MIT-0, ISC, BSD-2/3-Clause, Apache-2.0, Unlicense and CC0. A repository with no LICENSE file or package.json declaration is recorded as `NONE` with the dated user risk basis; it is never rewritten as MIT. Non-installable products, videos, and source-less websites do not count as licence gaps. Lower `licenceSelectionPriority` is preferred for equivalent beat needs, so a licensed row ranks ahead of accepted `NONE`.",
    "",
    "## GAP list grouped by capability",
    "",
    `Unique GAP and GAP-LICENCE rows: ${gapRows.length}. Group entries show item title, ecosystem, kind, licence, and stable map ID.`,
    "",
  ];
  for (const group of groups) {
    lines.push(`### ${group.tag} — ${group.status} (${group.rows.length})`, "");
    for (const row of group.rows) {
      const title = row.title.replaceAll("[", "\\[").replaceAll("]", "\\]");
      const target = row.url ? `[${title}](${row.url})` : title;
      lines.push(`- ${target} — ${row.ecosystem}/${row.kind}; licence: ${row.licence}; evidence: ${row.licenceEvidence || row.url}; id: \`${row.id}\`.`);
    }
    lines.push("");
  }
  lines.push("## Remaining GAP-LICENCE rows", "", `Unique rows: ${licenceGapRows.length}. Each row includes its upstream licence evidence.`, "", "| Capability | Licence | Evidence |", "|---|---|---|");
  for (const row of licenceGapRows) {
    const title = row.title.replaceAll("|", "\\|");
    const evidenceUrl = row.licenceEvidence || row.url;
    const evidence = evidenceUrl.startsWith("http") ? `[evidence](${evidenceUrl})` : evidenceUrl.replaceAll("|", "\\|");
    lines.push(`| ${title} (${row.id}) | ${row.licence} | ${evidence} |`);
  }
  lines.push("");
  lines.push(
    "## Shared-file registration rows",
    "",
    "The order forbids editing these shared files; the following integration rows are recorded for the director to route through the canonical protected workflow:",
    "",
    "| Shared file | Row to add or assess | Reason |",
    "|---|---|---|",
    "| `build/tools/lib/gate_file_tiers.mjs` | Register `build/config/ecosystem_capability_map.json`, both new census tools, and this fixture test at their approved tiers. | Gate integrity must see the derived map and its producer/test. |",
    "| `build/config/affected_tests.json` | Map `build/tools/ecosystem_census.mjs` and `build/tools/lib/ecosystem_sources.mjs` to `build/tools/test_w757_ecosystem_census.mjs`; map the test to itself. | Keep the fixture proof in the affected-test graph. |",
    "| `build/config/rule_registry.json` | Assess a rule that the live source check detects an unmapped upstream capability, enforced by `build/tools/test_w757_ecosystem_census.mjs`. | The `--check` contract currently has direct fixture coverage; protected rule registration remains a separate writer action. |",
    "| `package.json` | No script row required for this order: acceptance and maintenance can invoke `node build/tools/ecosystem_census.mjs` directly. | The order names the direct Node command and forbids shared-file edits. |",
    "",
    "## Acceptance evidence",
    "",
    "- `node build/tools/test_w757_ecosystem_census.mjs` — fixture status derivation and missing-upstream detection.",
    "- `node build/tools/ecosystem_census.mjs` — live source refresh, map rebuild, and status counts.",
    "- `node build/tools/ecosystem_census.mjs --check` — live upstream-to-map completeness check.",
    "",
  );
  return `${lines.join("\n")}\n`;
}

async function main(argv) {
  const check = argv.includes("--check");
  const json = argv.includes("--json");
  const fixtureArgument = argv.find((arg,index) => argv[index - 1] === "--sources");
  const mapArgument = argv.find((arg,index) => argv[index - 1] === "--map");
  const mapPath = mapArgument ? path.resolve(ROOT, mapArgument) : MAP_PATH;
  const sources = fixtureArgument ? loadFixtureSources(fixtureArgument) : await fetchEcosystemSources({root:ROOT});
  const current = fs.existsSync(mapPath) ? readJson(mapPath) : null;
  if (check) {
    const comparison = compareUpstreamToMap({sources, map:current});
    if (json) process.stdout.write(`${JSON.stringify(comparison, null, 2)}\n`);
    else {
      process.stdout.write(`upstream=${comparison.expectedCount} mapped=${comparison.mappedCount} missing=${comparison.missing.length}\n`);
      if (comparison.missing.length) for (const id of comparison.missing) process.stdout.write(`MISSING ${id}\n`);
    }
    if (comparison.missing.length || comparison.duplicates.length) process.exitCode = 1;
    return;
  }
  const map = makeMap({sources, root:ROOT});
  writeJson(mapPath, map);
  if (!fixtureArgument) fs.writeFileSync(path.join(ROOT, "plan/orders/W757b/report.md"), renderReport(map));
  if (json) process.stdout.write(`${JSON.stringify({mapPath:path.relative(ROOT, mapPath), counts:countStatuses(map)}, null, 2)}\n`);
  else {
    printCounts(map);
    printGapGroups(map);
  }
}

export {makeMap};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
