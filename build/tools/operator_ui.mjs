#!/usr/bin/env node
import path from "node:path";
import {fileURLToPath} from "node:url";
import {createOperatorUiServer} from "./lib/operator_ui.mjs";
import {validateOperatorUiAdoptionReceipt} from "./lib/operator_ui_adoption.mjs";

function argValue(args, name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : null;
}

export async function runOperatorUiCli({root = process.cwd(), args = process.argv.slice(2)} = {}) {
  const operation = args[0] || "serve";
  if (operation === "adoption-status") return validateOperatorUiAdoptionReceipt({root});
  if (operation !== "serve") throw new Error("usage: operator_ui.mjs serve [--port <1-65535>] | adoption-status");
  const suppliedPort = argValue(args, "--port");
  const port = suppliedPort == null ? 4173 : Number(suppliedPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("operator UI --port must be an integer from 1 to 65535");
  const runtime = createOperatorUiServer({root, host: "127.0.0.1", port});
  const listening = await runtime.listen();
  process.stdout.write(`${JSON.stringify({schemaVersion: 1, status: "LISTENING", ...listening, truthBoundary: "Loopback UI only; canonical durable state remains authoritative and mutations use operator_control guards."}, null, 2)}\n`);
  return new Promise((resolve, reject) => {
    runtime.server.once("close", () => resolve({status: "CLOSED"}));
    runtime.server.once("error", reject);
  });
}

export function operatorUiCliExitCode(operation, result) {
  return operation === "adoption-status" && result?.ok !== true ? 2 : 0;
}

async function main() {
  try {
    const args = process.argv.slice(2), operation = args[0] || "serve";
    const result = await runOperatorUiCli({args});
    if (result && typeof result === "object" && result.status !== "CLOSED") process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    process.exitCode = operatorUiCliExitCode(operation, result);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
