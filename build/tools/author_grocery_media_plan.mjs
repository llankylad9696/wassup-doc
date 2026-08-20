#!/usr/bin/env node
import { resolveDomainStrategy } from "./lib/domain_strategy.mjs";
import { episodeFrom } from "./lib/stage_journal.mjs";

const ROOT = process.cwd();
const EPISODE = episodeFrom(ROOT, process.argv.find(arg => /^EP\d{3}$/i.test(arg)) || process.env.EPISODE_ID || "");
if (!EPISODE) throw new Error("author_media_plan_dispatch: could not resolve an active episode id; pass EPxxx, set EPISODE_ID, or declare production mode");
const strategy = resolveDomainStrategy(ROOT);
if (strategy.mediaPlanMode === "grocery-v1") {
  await import("./author_grocery_media_plan_impl.mjs");
} else if (strategy.mediaPlanMode === "generic-v1") {
  await import("./author_media_plan_generic.mjs");
} else {
  throw new Error(`author_media_plan_dispatch: unsupported mediaPlanMode ${JSON.stringify(strategy.mediaPlanMode)} for strategy ${strategy.id}`);
}
