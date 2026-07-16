#!/usr/bin/env node
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
verifyGateIntegrity("fetch_archive.mjs");
throw new Error("Legacy archive fetch path is retired because it did not enforce the immutable multi-provider review contract. Use npm run archive -- --plan <plan.json> --candidates, then --strips and --apply-selections.");
