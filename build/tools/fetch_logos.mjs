#!/usr/bin/env node
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
verifyGateIntegrity("fetch_logos.mjs");
throw new Error("Legacy auto-download logo path is retired. Use npm run logos with an exact-domain schema-v3 logo-api rung; Logo.dev and Brandfetch candidates require independent identity/rights review.");
