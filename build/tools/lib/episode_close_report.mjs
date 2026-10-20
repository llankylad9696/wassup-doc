import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {episodeReport} from "./run_ledger.mjs";

function safeEpisodePath(root, relative, field) {
  if (typeof relative !== "string" || !relative || path.isAbsolute(relative) || path.win32.isAbsolute(relative) ||
      relative.replaceAll("\\", "/").split("/").some(part => !part || part === "." || part === "..")) {
    throw new Error(`${field} is unsafe`);
  }
  const base = path.resolve(root), file = path.resolve(base, relative);
  if (!file.startsWith(`${base}${path.sep}`)) throw new Error(`${field} escapes the project root`);
  return file;
}

function stageRows(ledger, stageIds) {
  const entries = new Map(ledger.stages.map(row => [row.stageId, row]));
  for (const row of ledger.stages) if (!stageIds.includes(row.stageId)) stageIds.push(row.stageId);
  return stageIds.map(stageId => {
    const row = entries.get(stageId);
    return row ? {stageId, status: "ledger entries", ...row} : {stageId, status: "no ledger entries"};
  });
}

function costText(row) {
  if (row.status === "no ledger entries") return "no ledger entries";
  if (row.costUsd === null) return `unknown (known $${row.knownCostUsd.toFixed(6)}; ${row.unknownCostCalls} unknown calls)`;
  return `$${row.costUsd.toFixed(6)}`;
}

function stageLine(row) {
  if (row.status === "no ledger entries") return `| ${row.stageId} | no ledger entries | — | — | — | — | — | — |`;
  return `| ${row.stageId} | ${row.wallClockMs} ms | ${row.attempts} | ${row.calls.model}/${row.calls.provider} | ${row.tokens.input}/${row.tokens.output} | ${costText(row)} | ${row.bytesWritten} | ${row.bytesDeleted} |`;
}

function totalsMarkdown(totals) {
  return [
    `- Wall clock: ${totals.wallClockMs} ms`,
    `- Attempts: ${totals.attempts}`,
    `- Model calls: ${totals.calls.model}`,
    `- Provider calls: ${totals.calls.provider}`,
    `- Tokens: ${totals.tokens.input} input, ${totals.tokens.output} output, ${totals.tokens.total} total`,
    `- Cost: ${costText({...totals, status: "ledger entries"})}`,
    `- Bytes written: ${totals.bytesWritten}`,
    `- Bytes deleted: ${totals.bytesDeleted}`,
  ].join("\n");
}

/** Write the JSON and human-readable close report from the current RunLedger. */
export function buildEpisodeReport({root, episode, runId} = {}) {
  if (typeof root !== "string" || !root.trim()) throw new TypeError("root is required");
  if (typeof episode !== "string" || !/^[A-Z]{2}[0-9]{3}$/u.test(episode)) throw new TypeError("episode must be the current episode identity");
  if (typeof runId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(runId)) throw new TypeError("runId must be a safe identity");
  const mapPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../production/EXECUTION_MAP.json");
  const map = JSON.parse(fs.readFileSync(mapPath, "utf8"));
  if (!Array.isArray(map.stages) || !map.stages.length || map.stages.some(row => typeof row?.id !== "string")) throw new Error("production/EXECUTION_MAP.json stages are invalid");
  const ledger = episodeReport({root, episodeId: episode, runId});
  const stages = stageRows(ledger, map.stages.map(row => row.id));
  const authoringPath = `research/${episode}/authoring_run.json`;
  const authoringFile = safeEpisodePath(root, authoringPath, "authoring run");
  let authoringRun = null;
  try {
    const stat = fs.lstatSync(authoringFile);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("authoring run must be a regular file");
    authoringRun = JSON.parse(fs.readFileSync(authoringFile, "utf8"));
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  const report = {
    schemaVersion: "EpisodeCloseReportV1",
    episodeId: episode,
    runId,
    runLedgerReport: ledger,
    episodeTotals: ledger.episodeTotals,
    stages,
    authoringRun: authoringRun === null ? {status: "not present", path: authoringPath} : {status: "present", path: authoringPath, value: authoringRun},
  };
  const totals = totalsMarkdown(ledger.episodeTotals);
  const stageTable = [
    "| Stage | Wall clock | Attempts | Model/provider calls | Input/output tokens | Cost | Bytes written | Bytes deleted |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...stages.map(stageLine),
  ];
  const authoringSection = authoringRun === null
    ? `Authoring run not present at \`${authoringPath}\`.`
    : `Path: \`${authoringPath}\`\n\n\`\`\`json\n${JSON.stringify(authoringRun, null, 2)}\n\`\`\``;
  const markdown = [
    `# Episode cost and time report — ${episode}`,
    "",
    `Run: \`${runId}\``,
    "",
    "## Episode totals",
    totals,
    "",
    "## Per-stage ledger",
    ...stageTable,
    "",
    "Stages marked “no ledger entries” have no matching RunLedger record; no zero values are inferred for them.",
    "",
    "## Authoring run",
    authoringSection,
    "",
  ].join("\n");
  const jsonPath = `videos/${episode}/EPISODE_REPORT.json`, markdownPath = `videos/${episode}/EPISODE_REPORT.md`;
  const jsonFile = safeEpisodePath(root, jsonPath, "episode report JSON"), markdownFile = safeEpisodePath(root, markdownPath, "episode report Markdown");
  fs.mkdirSync(path.dirname(jsonFile), {recursive: true});
  fs.writeFileSync(jsonFile, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  fs.writeFileSync(markdownFile, markdown, "utf8");
  return {jsonPath, markdownPath, report, markdown};
}
