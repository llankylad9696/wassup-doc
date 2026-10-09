import crypto from "node:crypto";

const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
export function ai33PronunciationDictionaryHash(rules){
  if(!Array.isArray(rules)||!rules.length)throw new TypeError("pronunciation dictionary rules must be a non-empty array");
  return crypto.createHash("sha256").update(JSON.stringify(canonical(rules.map(rule=>({from:rule.from,to:rule.to,matchType:rule.matchType,caseSensitive:rule.caseSensitive}))))).digest("hex");
}

/** Create a channel-scoped AI33 v3 pronunciation dictionary through an injected client. */
export async function createAi33PronunciationDictionary(client, {name, rules} = {}) {
  if (!client || typeof client.postJson !== "function") throw new TypeError("AI33 client with postJson(path, body) is required");
  if (typeof name !== "string" || !name.trim()) throw new TypeError("dictionary name must be a non-empty string");
  if (!Array.isArray(rules) || !rules.length) throw new TypeError("dictionary rules must be a non-empty array");

  const normalizedRules = rules.map((rule, index) => {
    if (!rule || typeof rule !== "object") throw new TypeError(`dictionary rule ${index + 1} must be an object`);
    if (typeof rule.from !== "string" || !rule.from.trim()) throw new TypeError(`dictionary rule ${index + 1}.from must be a non-empty string`);
    if (typeof rule.to !== "string" || !rule.to.trim()) throw new TypeError(`dictionary rule ${index + 1}.to must be a non-empty string`);
    if (typeof rule.matchType !== "string" || !rule.matchType.trim()) throw new TypeError(`dictionary rule ${index + 1}.matchType must be a non-empty string`);
    if (typeof rule.caseSensitive !== "boolean") throw new TypeError(`dictionary rule ${index + 1}.caseSensitive must be a boolean`);
    return {from: rule.from, to: rule.to, matchType: rule.matchType, caseSensitive: rule.caseSensitive};
  });

  const response = await client.postJson("/v3/dictionaries", {name: name.trim(), rules: normalizedRules});
  const candidates = [response?.dictionaryId, response?.dictionary_id, response?.id, response?.data?.dictionaryId, response?.data?.dictionary_id, response?.data?.id];
  const dictionaryId = candidates.find(value => typeof value === "string" && value.trim());
  if (!dictionaryId) throw new Error("AI33 dictionary response did not include a dictionary id");
  return {dictionaryId, name: name.trim(), rules: normalizedRules, rulesSha256:ai33PronunciationDictionaryHash(normalizedRules), response};
}
