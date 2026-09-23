#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { consumeThenEvict, ensureDiskBudget, formatDiskBudgetReport, loadDiskBudgetConfig, parseBytes } from "./lib/disk_budget.mjs";

// The approved npm route runs this module through node --input-type=module -e so stage_runner
// can keep the package target inside its integrity-tier policy. In that form argv[1] is the first
// user flag; direct diagnostic invocation keeps the normal node-script argv shape.
const args = String(process.argv[1] || "").startsWith("-") ? process.argv.slice(1) : process.argv.slice(2);
const value = flag => { const index = args.indexOf(flag); return index >= 0 ? args[index + 1] : null; };
const root = path.resolve(value("--root") || process.cwd());
const episode = value("--episode") || args.find(arg => /^EP\d{3}$/i.test(arg)) || null;
const excludeEpisode = value("--exclude-episode") || null;
const configFile = value("--config");
const config = loadDiskBudgetConfig(root, configFile);
const dryRun = args.includes("--dry-run") || !args.includes("--apply");
if (!episode && args.includes("--apply") && !args.includes("--all-closed-episodes")) {
  throw new Error("disk:evict requires EP### scope; pass --all-closed-episodes only for an explicitly authorized maintenance sweep");
}
const projectedBytes = parseBytes(value("--projected-bytes") || process.env.DISK_BUDGET_PROJECTED_BYTES || 0);
const floorBytes = parseBytes(value("--floor-bytes") || process.env.DISK_BUDGET_FLOOR_BYTES || config.hardFloorBytes);
const lifetime = args.filter((arg, index) => arg === "--lifetime" ? args[index + 1] : null).filter(Boolean);
if (lifetime.length) {
  const result = consumeThenEvict({root, config, lifetime, stage: value("--stage") || "disk:evict", episode, dryRun, retainDeliverable: !args.includes("--evict-deliverable")});
  if (args.includes("--json")) console.log(JSON.stringify(result));
  else console.log(`lifetime eviction ${result.ok ? "PASS" : "FAIL"} freed=${result.freedBytes} dryRun=${dryRun}`);
  process.exitCode = result.ok ? 0 : 1;
  process.exit();
}
const scopedEpisode = episode && !args.includes("--all-closed-episodes") ? episode : null;
const result = ensureDiskBudget({
  root, config, episode: scopedEpisode, excludeEpisode,
  preferOtherEpisodes: args.includes("--prefer-other-episodes"),
  allowSharedCaches: !scopedEpisode || args.includes("--allow-shared-caches"),
  evictAllEligible: Boolean(scopedEpisode) && projectedBytes === 0,
  projectedBytes, floorBytes, dryRun,
});
const report = formatDiskBudgetReport(result);
if (args.includes("--report")) {
  const reportPath = path.resolve(root, value("--report"));
  if (reportPath !== root && !reportPath.startsWith(`${root}${path.sep}`)) throw new Error("--report must stay inside --root");
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
}
if (args.includes("--json")) console.log(JSON.stringify(report));
else {
  console.log(`disk budget ${report.status}${report.classification ? ` (${report.classification})` : ""}`);
  console.log(`available=${report.availableBytes} floor=${report.floorBytes} projected=${report.projectedBytes} evictable=${report.bytesEvictable} planned=${report.plannedEntries.length} dryRun=${dryRun}`);
  for (const entry of report.plannedEntries) console.log(`${dryRun ? "would-evict" : "evicted"} ${entry.bytes} ${entry.path}`);
  for (const failure of report.failures) console.error(`eviction-failed ${failure.path}: ${failure.error}`);
}
process.exitCode = result.ok ? 0 : 1;
