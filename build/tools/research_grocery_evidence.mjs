#!/usr/bin/env node
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
import { resolveDomainStrategy } from "./lib/domain_strategy.mjs";

verifyGateIntegrity("research_grocery_evidence.mjs");
const strategy = resolveDomainStrategy(process.cwd());
if (strategy.researchMode === "grocery-regulatory-v1") {
  await import("./research_grocery_evidence_impl.mjs");
} else if (strategy.researchMode === "generic-web-v1") {
  await import("./research_evidence_generic.mjs");
} else {
  throw new Error(`research_evidence_dispatch: unsupported researchMode ${JSON.stringify(strategy.researchMode)} for strategy ${strategy.id}`);
}
