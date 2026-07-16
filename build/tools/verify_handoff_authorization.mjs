#!/usr/bin/env node
import {requireHandoffOrDeclare} from "./lib/handoff_guard.mjs";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
verifyGateIntegrity("verify_handoff_authorization.mjs");
const grant=requireHandoffOrDeclare("final_concat.sh");
const expected=(process.argv.find(value=>/^EP\d{3}$/i.test(value))||"").toUpperCase();
if(!expected||grant.episode!==expected){console.error(`BLOCKED: handoff grant is for ${grant.episode||"unknown"}, not ${expected||"missing episode"}`);process.exit(1);}
console.log(`handoff authorization valid for ${expected}`);
