#!/usr/bin/env node
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
import { resolveDomainStrategy } from "./lib/domain_strategy.mjs";
import { resolveQualificationPreflightContext } from "./build1_qualification_campaign.mjs";

verifyGateIntegrity("research_grocery_evidence.mjs");
let qualificationContext = null;
try { qualificationContext = resolveQualificationPreflightContext({root: process.cwd(), env: process.env}); }
catch (error) {
  if ([process.env.BUILD1_QUALIFICATION_CAMPAIGN_ID, process.env.BUILD1_QUALIFICATION_EPISODE_ID, process.env.BUILD1_QUALIFICATION_CANONICAL_EPISODE].some(Boolean)) throw error;
}
const strategy = qualificationContext ? null : resolveDomainStrategy(process.cwd());
if (qualificationContext) {
  await import("./research_evidence_build1_fixture.mjs");
} else if (strategy.researchMode === "grocery-regulatory-v1") {
  await import("./research_grocery_evidence_impl.mjs");
} else if (strategy.researchMode === "generic-web-v1") {
  await import("./research_evidence_generic.mjs");
} else {
  throw new Error(`research_evidence_dispatch: unsupported researchMode ${JSON.stringify(strategy.researchMode)} for strategy ${strategy.id}`);
}
