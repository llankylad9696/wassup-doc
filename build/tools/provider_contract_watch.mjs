#!/usr/bin/env node
import {pathToFileURL} from "node:url";
import {requestJson} from "./lib/http.mjs";
import {runProviderContractWatch} from "./lib/provider_contract_watch.mjs";
import {prepareOmniRouteRequest} from "./lib/omniroute_lifecycle.mjs";

export {runProviderContractWatch};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runProviderContractWatch({requestJson, prepareOmniRoute: prepareOmniRouteRequest}).then(report => {
    console.log(JSON.stringify({status: report.status, providers: report.providers.length, degraded: report.degraded}, null, 2));
    process.exitCode = 0;
  }).catch(error => {
    console.error(`provider_contract_watch: ${error?.message || error}`);
    process.exitCode = 1;
  });
}

