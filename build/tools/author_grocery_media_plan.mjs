#!/usr/bin/env node
import { resolveDomainStrategy } from "./lib/domain_strategy.mjs";

const strategy = resolveDomainStrategy(process.cwd());
if (strategy.mediaPlanMode === "grocery-v1") {
  await import("./author_grocery_media_plan_impl.mjs");
} else if (strategy.mediaPlanMode === "generic-v1") {
  await import("./author_media_plan_generic.mjs");
} else {
  throw new Error(`author_media_plan_dispatch: unsupported mediaPlanMode ${JSON.stringify(strategy.mediaPlanMode)} for strategy ${strategy.id}`);
}
