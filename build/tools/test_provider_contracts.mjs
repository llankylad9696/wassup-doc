#!/usr/bin/env node
import path from "node:path";
import {fileURLToPath} from "node:url";
import {readJson} from "./lib/files.mjs";
import {supportedProviderIds} from "./lib/provider_clients.mjs";

export function testProviderContracts(root = process.cwd()) {
  const registry = readJson(path.join(root,"build","config","provider_registry.json"));
  const contracts = readJson(path.join(root,"build","config","provider_contracts.json"));
  const errors = [];
  const requiredFields = ["endpoint","officialDocs","auth","mediaTypes","responseShape","pagination","directMedia","rightsPolicy"];
  const sourceProviders = registry.providers.filter(provider => provider.enabled && provider.tier !== "generated-last");
  const registryIds = new Set(registry.providers.map(provider => provider.id));
  const adapters = new Set(supportedProviderIds);

  for (const provider of registry.providers) {
    const contract = contracts.providers?.[provider.id];
    if (!contract) { errors.push(`${provider.id}: missing provider contract`); continue; }
    for (const field of requiredFields) { const v = contract[field]; if (v == null || v === "" || (Array.isArray(v) && !v.length) || (typeof v === "object" && !Array.isArray(v) && !Object.keys(v).length)) errors.push(`${provider.id}: contract.${field} missing`); }
    const declared = new Set(contract.mediaTypes || []);
    for (const capability of provider.capabilities || []) if (!declared.has(capability)) errors.push(`${provider.id}: registry capability ${capability} absent from contract.mediaTypes`);
    if (/^https:\/\//.test(contract.endpoint) && provider.host !== "agent-integrated") {
      const contractHost = new URL(contract.endpoint.replace(/\{[^}]+\}/g,"search")).hostname;
      if (contractHost !== provider.host && !(provider.id === "pixabay" && contractHost === "pixabay.com")) errors.push(`${provider.id}: contract host ${contractHost} differs from registry host ${provider.host}`);
    }
  }
  for (const provider of sourceProviders) if (!adapters.has(provider.id)) errors.push(`${provider.id}: enabled search provider has no executable adapter`);
  for (const adapter of adapters) if (!registryIds.has(adapter)) errors.push(`${adapter}: executable adapter has no registry entry`);
  if (JSON.stringify(contracts.normalizedEnvelope) !== JSON.stringify(["candidates","totalAvailable","next","responseShape"])) errors.push("normalized provider envelope contract changed or is incomplete");

  if (errors.length) throw new Error(`PROVIDER CONTRACT TEST FAIL:\n- ${errors.join("\n- ")}`);
  return {contracts:registry.providers.length,adapters:adapters.size};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = testProviderContracts();
  console.log(`PROVIDER CONTRACT TEST PASS: ${result.contracts} contracts and ${result.adapters} executable search adapters verified.`);
}
