export function inspectRateLimits({ routing = {}, catalogs = {} } = {}) {
  const findings = [];
  const configured = [];
  for (const [provider, limits] of [["gemini", routing.geminiModelLimits || {}], ["alibaba", routing.alibabaModelLimits || {}]]) {
    for (const [model, value] of Object.entries(limits)) configured.push({ provider, model, configured: value });
  }
  for (const row of configured) {
    const snapshot = catalogs.providers?.[row.provider];
    const rows = row.provider === "gemini" && Array.isArray(snapshot?.keys) ? snapshot.keys : [snapshot];
    for (const source of rows) {
      const reported = source?.rateLimitHints || {};
      const headers = source?.rateLimitHeaders || {};
      const pairs = [["rpm", reported.rpm || reported.requestsPerMinute || headers["x-ratelimit-limit-requests"]], ["rpd", reported.rpd || reported.requestsPerDay]].filter(([, value]) => value !== undefined && value !== null && value !== "");
      for (const [field, value] of pairs) if (Number(value) !== Number(row.configured[field])) findings.push({ type: "rate-limit-drift", severity: "medium", provider: row.provider, model: row.model, field, configured: row.configured[field], reported: value, source: source?.keyName || null });
    }
  }
  return { schemaVersion: 1, configuredCount: configured.length, findings };
}
