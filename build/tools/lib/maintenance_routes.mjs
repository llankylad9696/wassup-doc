const text = (value) => String(value ?? "").trim();
const unique = (values) => [...new Set(values.filter(Boolean))];

function providerOf(task) {
  const rawProvider = text(task?.provider).toLowerCase();
  const provider = rawProvider === "agentspace" || rawProvider === "agent_space" ? "agent-space" : rawProvider;
  if (provider) return provider;
  const model = text(task?.model).toLowerCase();
  if (model.includes("gemini") || model.includes("gemma")) return "gemini";
  return "unknown";
}

function modelFamily(model) {
  const value = text(model).toLowerCase().replace(/^(?:models\/|[^/]+\/)/, "");
  return value.replace(/(?:[-_.](?:flash|pro|lite|preview|plus|it|instruct|thinking|a\d+b|\d+b).*)$/i, "").replace(/[-_.]\d+(?:\.\d+)?$/, "");
}

function providerCatalog(catalogs, provider) {
  const row = catalogs?.providers?.[provider] || catalogs?.[provider] || (provider === "agent-space" ? catalogs?.providers?.agentspace || catalogs?.agentspace : {}) || {};
  if (provider === "gemini") return unique((row.keys || []).flatMap((key) => key.models || []));
  return unique(row.models || []);
}

function catalogStatus(catalogs, provider, model) {
  const row = catalogs?.providers?.[provider] || catalogs?.[provider] || (provider === "agent-space" ? catalogs?.providers?.agentspace || catalogs?.agentspace : {}) || {};
  if (provider === "gemini") {
    const keys = row.keys || [];
    const listed = keys.filter((key) => key.status === "ok" && (key.models || []).includes(model));
    return { exists: listed.length > 0, deprecated: false, healthyKeys: listed.length, providerStatus: row.status || "unknown" };
  }
  const exists = providerCatalog(catalogs, provider).includes(model);
  return { exists, deprecated: false, healthyKeys: exists ? 1 : 0, providerStatus: row.status || "unknown" };
}

function sameTierCandidates({ provider, model, catalogs, task }) {
  const catalog = providerCatalog(catalogs, provider);
  const family = modelFamily(model);
  const explicit = unique([...(task?.fallback || []), ...(task?.fallbackModels || [])]);
  const matching = catalog.filter((candidate) => modelFamily(candidate) === family && candidate !== model);
  return unique([...explicit.filter((candidate) => catalog.includes(candidate)), ...matching]);
}

export function routeChain(task = {}, routing = {}) {
  const provider = providerOf(task);
  const explicit = Array.isArray(task.fallbackModels) ? task.fallbackModels : null;
  const chain = [task.model, ...(Array.isArray(task.chain) ? task.chain : []), ...(Array.isArray(task.fallback) ? task.fallback : []), ...(explicit || [])];
  // Mirrors llm_client: an explicit task chain is the whole order; only legacy tasks inherit the global lists.
  if (provider === "gemini" && !explicit) chain.push(...(routing.gemmaModelFallback || []), ...(routing.geminiModelFallback || []));
  return { provider, models: unique(chain.map(text)) };
}

export async function qualifyFreeReplacement({ provider, model, qualifier } = {}) {
  if (provider !== "gemini") return { ok: false, status: "not-qualified", reason: "replacement-qualification-is-free-gemini-only" };
  if (typeof qualifier !== "function") return { ok: false, status: "not-qualified", reason: "no-free-fixture-qualifier" };
  try {
    const result = await qualifier({ provider, model, maxOutputTokens: 8, fixture: "Reply with exactly OK." });
    return result?.ok === true ? { ok: true, status: "qualified", requestCount: 1 } : { ok: false, status: "failed", reason: text(result?.reason || result?.error || "fixture request failed") };
  } catch (error) { return { ok: false, status: "failed", reason: text(error?.message || error).slice(0, 240) }; }
}

export async function inspectRoutes({ routing = {}, catalogs = {}, qualifier, autoApply = false, deprecatedModelPrefixes = [] } = {}) {
  const tasks = routing.tasks && typeof routing.tasks === "object" ? routing.tasks : {};
  const retiredProviders = Object.entries(routing.deprecatedProviders || {})
    .filter(([, status]) => status === "provider-deprecated")
    .map(([provider]) => String(provider).toLowerCase());
  const retiredPrefixes = [...new Set(deprecatedModelPrefixes.map(value => String(value || "").toLowerCase()).filter(Boolean))];
  const findings = [], changes = [], health = [];
  const qualificationCache = new Map();
  for (const [taskName, task] of Object.entries(tasks)) {
    const { provider, models } = routeChain(task, routing);
    for (const model of models) {
      const normalizedModel = String(model).toLowerCase();
      const deprecated = retiredProviders.includes(provider) || retiredProviders.some(id => normalizedModel.includes(id)) || retiredPrefixes.some(prefix => normalizedModel.startsWith(prefix));
      const status = catalogStatus(catalogs, provider, model);
      const missing = !status.exists && !deprecated;
      const row = { task: taskName, provider, model, status: deprecated ? "deprecated" : status.exists ? "available" : "missing", healthyKeys: status.healthyKeys };
      health.push(row);
      if (deprecated) {
        findings.push({ type: "provider-deprecated", severity: "high", task: taskName, provider, model, message: "A retired provider or model family remains referenced by routing." });
        continue;
      }
      if (!missing) continue;
      // W744: a route with no model listing (desktop bridge, Codex subscription) cannot be judged missing from a catalog; its route
      // health and qualification ledger judge it (2026-10-25: 30 false "routed-model-unavailable" findings buried the real ones).
      const listing = catalogs?.providers?.[provider] || catalogs?.[provider];
      if (provider !== "gemini" && !(Number(listing?.modelCount) > 0)) { row.status = "uncatalogued"; continue; }
      const candidates = sameTierCandidates({ provider, model, catalogs, task });
      let replacement = null;
      const paid = provider !== "gemini";
      if (paid && candidates.length) {
        replacement = { model: candidates[0], qualification: { ok: false, status: "director-required", reason: "paid route qualification and application require director approval" } };
      } else for (const candidate of candidates.slice(0, 1)) {
        const cacheKey = `${provider}::${candidate}`;
        const qualification = qualificationCache.has(cacheKey)
          ? qualificationCache.get(cacheKey)
          : await qualifyFreeReplacement({ provider, model: candidate, qualifier });
        qualificationCache.set(cacheKey, qualification);
        if (qualification.ok) { replacement = { model: candidate, qualification }; break; }
      }
      if (!replacement) {
        findings.push({ type: "routed-model-unavailable", severity: "high", task: taskName, provider, model, candidates, message: "No same-family free replacement passed the bounded fixture qualification." });
        continue;
      }
      const change = { schemaVersion: 1, task: taskName, provider, fromModel: model, toModel: replacement.model, qualification: replacement.qualification, paid, autoApplied: false, reason: "live-model-disappeared" };
      // W22-R owns the checked-in routing policy. This lane emits a hash-bound change record
      // but never edits that concurrent owner; the director integrates it through the canonical
      // routing change path. `autoApply` is retained as an input for forward-compatible callers,
      // but cannot bypass ownership here.
      change.autoApplied = false;
      if (!paid) changes.push(change);
      findings.push({ type: paid ? "paid-route-change-requires-director" : "qualified-replacement-pending-owner", severity: paid ? "high" : "medium", ...change, message: paid ? "Paid route replacement requires director approval." : "Free replacement qualified; W22-R owns routing-policy integration." });
    }
  }
  return { schemaVersion: 1, health, findings, changes };
}
