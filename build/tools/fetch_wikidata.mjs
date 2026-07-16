#!/usr/bin/env node
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
verifyGateIntegrity("fetch_wikidata.mjs");
throw new Error("Legacy unbound Wikimedia article lookup is retired as a production route. Use the schema-v3 context-first media plan and npm run wikidata, which now invokes the unified immutable provider engine. Research claims belong in the script evidence workflow, never in an untracked fetch side path.");
