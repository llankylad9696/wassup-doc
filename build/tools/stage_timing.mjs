#!/usr/bin/env node
import {episodeFrom} from "./lib/stage_journal.mjs";
import {backfillStageTimingFromDurableRecords, formatStageTimingReport, summarizeStageTiming} from "./lib/stage_timing.mjs";

const args = process.argv.slice(2), at = args.indexOf("--episode");
if (at < 0 || !args[at + 1]) throw new Error("Usage: npm run stage:timing -- --episode <id>");
const root = process.cwd(), episode = episodeFrom(root, args[at + 1]);
if (!episode) throw new Error("stage timing report requires an episode authorized by current episode identity");
const backfill = backfillStageTimingFromDurableRecords(root, episode), report = summarizeStageTiming(root, episode);
report.revisionRowsWithoutDuration = backfill.revisionsWithoutDuration;
process.stdout.write(formatStageTimingReport(report));
