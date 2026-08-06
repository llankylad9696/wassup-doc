#!/usr/bin/env node
import {requireHandoffOrDeclare} from "./lib/handoff_guard.mjs";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
verifyGateIntegrity("verify_handoff_authorization.mjs");
const grant=requireHandoffOrDeclare("final_concat.sh");
// Exactly one episode argument. `.find()` alone silently took the FIRST episode-shaped token and
// ignored any others, so a caller that passed two (a wrapper adding one, an operator typo) would
// have this gate authorize against whichever came first, with no complaint. Ambiguity in an
// authorization check is a refusal (2026-08-06).
const episodeArgs=process.argv.slice(2).filter(value=>/^EP\d{3}$/i.test(value));
if(episodeArgs.length>1){console.error(`BLOCKED: ${episodeArgs.length} episode arguments supplied (${episodeArgs.join(", ")}) -- pass exactly one`);process.exit(1);}
const expected=(episodeArgs[0]||"").toUpperCase();
if(!expected||grant.episode!==expected){console.error(`BLOCKED: handoff grant is for ${grant.episode||"unknown"}, not ${expected||"missing episode"}`);process.exit(1);}
console.log(`handoff authorization valid for ${expected}`);
