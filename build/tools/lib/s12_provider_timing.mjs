const quantile = (values, fraction) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1)];
};

function failureCode(value) {
  const text = String(value || "");
  if (/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/.test(text)) return text.toLowerCase();
  const status = text.match(/\b(?:HTTP|status|code)\s*[:=]?\s*(\d{3})\b/i)?.[1];
  if (status) return `http-${status}`;
  const network = text.match(/\b(ECONNRESET|ECONNREFUSED|ECONNABORTED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN)\b/i)?.[1];
  if (network) return network.toLowerCase();
  if (/429|rate.?limit/i.test(text)) return "rate-limited";
  if (/timeout|timed out|deadline/i.test(text)) return "timeout";
  return "other";
}

export function summarizeS12ProviderTiming(items = {}, providerPassMatrix = [], completedRequests = {}) {
  const providers = new Map();
  const rowFor = provider => {
    if (!providers.has(provider)) providers.set(provider, {
      jobs: 0, successfulJobs: 0, positiveJobs: 0, returnedCount: 0, candidates: 0,
      failuresByCode: {}, durationsMs: [], firstStartedAt: null, lastFinishedAt: null,
    });
    return providers.get(provider);
  };

  const addAttempt = (providerValue, attempt, successful) => {
    {
      const provider = String(providerValue || attempt?.provider || "unknown");
      const row = rowFor(provider);
      row.jobs += 1;
      const returned = Math.max(0, Number(attempt.returnedCount) || 0);
      row.returnedCount += returned;
      if (successful) {
        row.successfulJobs += 1;
        if (returned > 0) row.positiveJobs += 1;
      } else {
        const code = failureCode(attempt.failureCode || attempt.error || attempt.failureProof?.failure?.code || attempt.failureProof?.code || attempt.status);
        row.failuresByCode[code] = (row.failuresByCode[code] || 0) + 1;
      }
      const duration = Number(attempt.durationMs);
      if (Number.isFinite(duration) && duration >= 0) row.durationsMs.push(duration);
      if (Number.isFinite(Date.parse(attempt.startedAt || "")) && (!row.firstStartedAt || attempt.startedAt < row.firstStartedAt)) row.firstStartedAt = attempt.startedAt;
      const finishedAt = attempt.finishedAt || attempt.fetchedAt;
      if (Number.isFinite(Date.parse(finishedAt || "")) && (!row.lastFinishedAt || finishedAt > row.lastFinishedAt)) row.lastFinishedAt = finishedAt;
    }
  };

  if (Array.isArray(providerPassMatrix) && providerPassMatrix.length) {
    for (const pass of providerPassMatrix) for (const request of pass?.requests || []) {
      const completed = completedRequests?.[request.requestId] || {};
      addAttempt(pass.providerId, {...request, startedAt: completed.startedAt || request.startedAt, finishedAt: completed.finishedAt || request.finishedAt, durationMs: completed.durationMs ?? request.durationMs}, ["complete", "early-stopped"].includes(request.status));
    }
  } else {
    for (const item of Object.values(items || {})) for (const attempt of item?.providersAttempted || [])
      addAttempt(attempt.provider, attempt, attempt.status === "ok");
  }
  for (const item of Object.values(items || {})) {
    for (const candidate of item?.candidates || []) rowFor(String(candidate?.provider || "unknown")).candidates += 1;
  }

  return Object.fromEntries([...providers.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([provider, row]) => {
    const {durationsMs, ...summary} = row;
    summary.hitRate = summary.jobs ? summary.positiveJobs / summary.jobs : 0;
    summary.candidatesPerJob = summary.jobs ? summary.returnedCount / summary.jobs : 0;
    summary.retainedCandidates = summary.candidates;
    summary.timing = {
      samples: durationsMs.length,
      medianMs: quantile(durationsMs, 0.5),
      p95Ms: quantile(durationsMs, 0.95),
      maxMs: durationsMs.length ? Math.max(...durationsMs) : null,
    };
    return [provider, summary];
  }));
}
