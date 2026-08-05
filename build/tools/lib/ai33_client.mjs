import {request, requestJson, download} from "./http.mjs";
import {loadEnv, requireCredential} from "./env.mjs";

function deepFind(value, predicate, seen = new Set()) {
  if (value === null || value === undefined || seen.has(value)) return [];
  if (typeof value === "string") return predicate(value) ? [value] : [];
  if (typeof value !== "object") return [];
  seen.add(value);
  const output = [];
  for (const child of Array.isArray(value) ? value : Object.values(value)) output.push(...deepFind(child, predicate, seen));
  return output;
}

export function createAi33Client(root = process.cwd()) {
  const env = loadEnv(root);
  const key = requireCredential(env, "AI33_API_KEY");
  const base = String(env.AI33_BASE_URL || "https://api.ai33.pro").replace(/\/$/, "");
  const headers = {"xi-api-key": key};

  return {
    base,
    async get(path) {
      return requestJson(`${base}${path}`, {headers});
    },
    async postJson(path, body) {
      return requestJson(`${base}${path}`, {method: "POST", headers: {...headers, "content-type":"application/json"}, body: JSON.stringify(body)}, 60000);
    },
    async postForm(path, fields) {
      const form = new FormData();
      for (const [name, value] of Object.entries(fields)) if (value !== undefined && value !== null && value !== "") form.set(name, typeof value === "string" ? value : JSON.stringify(value));
      return requestJson(`${base}${path}`, {method: "POST", headers, body: form}, 60000);
    },
    async poll(taskOrId, {intervalMs = 3000, timeoutMs = 30 * 60 * 1000} = {}) {
      const taskId = typeof taskOrId === "string" ? taskOrId : taskOrId?.task_id || taskOrId?.taskId || taskOrId?.data?.task_id || taskOrId?.data?.taskId;
      if (!taskId) throw new Error(`AI33 response did not include task_id: ${JSON.stringify(taskOrId).slice(0, 500)}`);
      const started = Date.now();
      while (Date.now() - started < timeoutMs) {
        let task;
        try {
          task = await requestJson(`${base}/v1/task/${encodeURIComponent(taskId)}`, {headers}, 30000);
        } catch (error) {
          // Per docs (build/tools/lib/ai33_client.mjs's OpenSpeaker API doc): HTTP 503 with code
          // "server_busy" is temporary server capacity pressure, not a task failure or a user
          // rate-limit violation, and should be retried like any other transient poll -- a single
          // 503 during a 30-minute polling window must not kill an otherwise-succeeding task.
          if (error.status === 503 || /server_busy/i.test(String(error.message))) {
            await new Promise(resolve => setTimeout(resolve, intervalMs));
            continue;
          }
          throw error;
        }
        const status = String(task.status || task.state || task.data?.status || task.data?.state || "").toLowerCase();
        if (["completed", "complete", "succeeded", "success", "done"].includes(status)) return {taskId, task};
        if (["failed", "error", "cancelled", "canceled"].includes(status)) throw new Error(`AI33 task ${taskId} failed: ${JSON.stringify(task).slice(0, 1000)}`);
        await new Promise(resolve => setTimeout(resolve, intervalMs));
      }
      throw new Error(`AI33 task ${taskId} timed out after ${Math.round(timeoutMs / 1000)}s`);
    },
    outputUrls(task) {
      return [...new Set(deepFind(task, value => /^https?:\/\//i.test(value) && /\.(mp3|wav|m4a|aac|ogg|flac)(\?|$)/i.test(value)))];
    },
    imageOutputUrls(task) {
      return [...new Set(deepFind(task, value => /^https?:\/\//i.test(value) && /\.(png|jpe?g|webp|avif)(\?|$)/i.test(value)))];
    },
    async download(url, dest) {
      let sameOrigin = false;
      try { sameOrigin = new URL(url).host === new URL(base).host; } catch { sameOrigin = false; }
      return download(url, dest, {headers: sameOrigin ? headers : {}});
    },
    request
  };
}
