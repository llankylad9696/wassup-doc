#!/usr/bin/env node
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
verifyGateIntegrity("fetch_openmedia.mjs");
throw new Error("Legacy Openverse/Wikimedia side path is retired. Use npm run openmedia with the schema-v3 context-first multi-provider media plan and immutable review workflow.");
