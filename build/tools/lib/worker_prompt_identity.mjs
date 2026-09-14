// Prompt versions participate in worker-task identity. Keep them explicit but
// bounded so callers cannot smuggle paths, control characters, or oversized
// values into the task fingerprint.
const SAFE_PROMPT_VERSION = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,120}$/;
export const DEFAULT_WORKER_PROMPT_VERSION = "episode-artifact-v2";

export function normalizeWorkerPromptVersion(value) {
  const candidate = String(value ?? "").trim();
  return SAFE_PROMPT_VERSION.test(candidate) ? candidate : DEFAULT_WORKER_PROMPT_VERSION;
}

