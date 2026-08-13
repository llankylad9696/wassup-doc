#!/usr/bin/env node
import { fileURLToPath } from "node:url";
import path from "node:path";
import { refreshModelCatalog, createWorkerPoolStatus } from "./lib/model_worker_pool.mjs";
const root=process.cwd();
if(process.argv.includes("--status")){ console.log(JSON.stringify(createWorkerPoolStatus(root),null,2)); }
else { const catalog=await refreshModelCatalog({root}); console.log(JSON.stringify(catalog,null,2)); process.exitCode=catalog.authoritative?0:1; }
