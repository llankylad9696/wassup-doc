#!/usr/bin/env node
// Lane dispatch guard (rule upstream-conformance): refuses an order that changes HyperFrames/Remotion integration code without an
// official source. Usage: node plan/tools/upstream_order_guard.mjs plan/orders/W791/W791.md
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {orderUpstreamProblem, upstreamIntegrationFiles} from "../../build/tools/lib/upstream_conformance.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const order = process.argv[2];
if (!order || !fs.existsSync(order)) { console.error(`upstream_order_guard: order file missing: ${order || "(none)"}`); process.exit(2); }
const problem = orderUpstreamProblem(fs.readFileSync(order, "utf8"), path.basename(order, ".md"), upstreamIntegrationFiles(root));
if (problem) { console.error(`upstream_order_guard: REFUSED: ${problem}`); process.exit(1); }
