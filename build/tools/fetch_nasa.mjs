#!/usr/bin/env node
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
verifyGateIntegrity("fetch_nasa.mjs");
throw new Error("Legacy NASA top-result auto-pick path is retired. Use npm run nasa with the immutable multi-provider candidate/review/apply workflow; NASA remains a required provider in that search.");
