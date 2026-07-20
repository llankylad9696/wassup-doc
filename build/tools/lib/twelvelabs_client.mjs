import fs from "node:fs";
import path from "node:path";
import {request, requestJson} from "./http.mjs";
import {loadEnv, requireCredential} from "./env.mjs";

const BASE = "https://api.twelvelabs.io/v1.3";

// Free-tier budget: 600 minutes (10 hours) shared across indexing, analysis, and segmentation
// (TwelveLabs' own quickstart docs, 2026-07). We track cumulative consumed minutes locally --
// the API does not expose remaining balance on every call -- and refuse new work once the
// ledger shows we'd cross the cap, asking the user for a fresh key instead of risking a
// mid-batch 402/429 from the account running dry.
const LEDGER_PATH = (root) => path.join(root, "build", "analysis", "twelvelabs_usage.json");
const FREE_TIER_MINUTES = 600;
const SAFETY_MARGIN_MINUTES = 30; // stop asking for more work once within this margin of the cap

function loadLedger(root) {
  const file = LEDGER_PATH(root);
  if (!fs.existsSync(file)) return {totalMinutesUsed: 0, events: []};
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch { return {totalMinutesUsed: 0, events: []}; }
}

function saveLedger(root, ledger) {
  fs.mkdirSync(path.dirname(LEDGER_PATH(root)), {recursive: true});
  fs.writeFileSync(LEDGER_PATH(root), JSON.stringify(ledger, null, 2) + "\n");
}

export function createTwelveLabsClient(root = process.cwd()) {
  const env = loadEnv(root);
  const key = requireCredential(env, "TWELVELABS_API_KEY");
  const headers = {"x-api-key": key};

  return {
    base: BASE,

    // ---- budget ledger -----------------------------------------------------------------
    usage() {
      const ledger = loadLedger(root);
      return {
        usedMinutes: ledger.totalMinutesUsed,
        remainingMinutes: Math.max(0, FREE_TIER_MINUTES - ledger.totalMinutesUsed),
        capMinutes: FREE_TIER_MINUTES,
      };
    },
    // Call BEFORE starting a new indexing task with the video's duration in minutes. Throws
    // (refusing to proceed) if this would cross the safety-margined cap, so a batch stops
    // cleanly instead of failing mid-run on a real account-exhausted error.
    requireBudget(minutesNeeded, label = "operation") {
      const {usedMinutes} = this.usage();
      if (usedMinutes + minutesNeeded > FREE_TIER_MINUTES - SAFETY_MARGIN_MINUTES) {
        throw new Error(
          `TwelveLabs free-tier budget: ${usedMinutes.toFixed(1)}/${FREE_TIER_MINUTES} min already used; ` +
          `${label} needs ~${minutesNeeded.toFixed(1)} more, which would cross the ${SAFETY_MARGIN_MINUTES}min safety margin. ` +
          `Stop and ask the user for a new TWELVELABS_API_KEY before continuing.`
        );
      }
    },
    recordUsage(minutes, label, meta = {}) {
      const ledger = loadLedger(root);
      ledger.totalMinutesUsed = (ledger.totalMinutesUsed || 0) + minutes;
      ledger.events = ledger.events || [];
      ledger.events.push({at: new Date().toISOString(), minutes, label, ...meta});
      saveLedger(root, ledger);
      return ledger.totalMinutesUsed;
    },

    // ---- indexes -------------------------------------------------------------------------
    async createIndex(indexName, {modelName = "marengo3.0", modelOptions = ["visual", "audio"], addPegasus = true} = {}) {
      const models = [{model_name: modelName, model_options: modelOptions}];
      if (addPegasus) models.push({model_name: "pegasus1.2", model_options: ["visual", "audio"]});
      return requestJson(`${BASE}/indexes`, {
        method: "POST",
        headers: {...headers, "content-type": "application/json"},
        body: JSON.stringify({index_name: indexName, models}),
      }, 30000);
    },
    async listIndexes() {
      return requestJson(`${BASE}/indexes`, {headers}, 30000);
    },
    async findIndexByName(indexName) {
      const list = await this.listIndexes();
      const items = list.data || list.indexes || [];
      return items.find((ix) => ix.index_name === indexName) || null;
    },

    // ---- tasks (upload + index a video file) ---------------------------------------------
    async uploadVideoFile(indexId, filePath, {userMetadata} = {}) {
      const form = new FormData();
      form.set("index_id", indexId);
      form.set("video_file", new Blob([fs.readFileSync(filePath)]), path.basename(filePath));
      if (userMetadata) form.set("user_metadata", JSON.stringify(userMetadata));
      return requestJson(`${BASE}/tasks`, {method: "POST", headers, body: form}, 120000);
    },
    async createTaskFromUrl(indexId, videoUrl, {userMetadata} = {}) {
      // The /tasks endpoint rejects application/json even for video_url (confirmed live,
      // despite the docs' JSON-body example) -- it always wants multipart/form-data.
      // Confirmed live 2026-07-20: for a video_url, this call blocks synchronously while
      // TwelveLabs itself fetches/validates the remote file before responding -- proportional
      // to file size (a 60MB/1min clip: ~10s; a 506MB/31min competitor video: ~222s). A 30s
      // timeout was fine for our own short chapter renders but starved every real competitor
      // video, each retry burning several more minutes before failing. 900s covers the largest
      // staged file (~570MB) with real margin.
      const form = new FormData();
      form.set("index_id", indexId);
      form.set("video_url", videoUrl);
      if (userMetadata) form.set("user_metadata", JSON.stringify(userMetadata));
      return requestJson(`${BASE}/tasks`, {method: "POST", headers, body: form}, 900000);
    },
    async getTask(taskId) {
      return requestJson(`${BASE}/tasks/${encodeURIComponent(taskId)}`, {headers}, 30000);
    },
    async pollTask(taskId, {intervalMs = 10000, timeoutMs = 60 * 60 * 1000} = {}) {
      const started = Date.now();
      while (Date.now() - started < timeoutMs) {
        const task = await this.getTask(taskId);
        const status = String(task.status || "").toLowerCase();
        if (status === "ready") return task;
        if (["failed", "error"].includes(status)) throw new Error(`TwelveLabs task ${taskId} failed: ${JSON.stringify(task).slice(0, 500)}`);
        await new Promise((resolve) => setTimeout(resolve, intervalMs));
      }
      throw new Error(`TwelveLabs task ${taskId} timed out after ${Math.round(timeoutMs / 1000)}s`);
    },

    // ---- search (Marengo) -----------------------------------------------------------------
    async search(indexId, queryText, {searchOptions = ["visual"], groupBy = "clip", operator = "or", pageLimit = 20, filterVideoIds} = {}) {
      // Like /tasks, /search rejects application/json -- multipart/form-data only, with
      // array fields (search_options) sent as repeated form entries, not a JSON array value.
      const form = new FormData();
      form.set("index_id", indexId);
      form.set("query_text", queryText);
      for (const opt of searchOptions) form.append("search_options", opt);
      form.set("group_by", groupBy);
      form.set("operator", operator);
      form.set("page_limit", String(pageLimit));
      if (filterVideoIds?.length) form.set("filter", JSON.stringify({id: filterVideoIds}));
      return requestJson(`${BASE}/search`, {method: "POST", headers, body: form}, 30000);
    },

    // ---- analyze (Pegasus, open-ended prompt-driven text/JSON generation) -----------------
    async analyze(videoId, prompt, {temperature = 0.2, maxTokens = 3000, responseFormat} = {}) {
      const body = {video_id: videoId, prompt, temperature, stream: false, max_tokens: maxTokens};
      if (responseFormat) body.response_format = responseFormat;
      return requestJson(`${BASE}/analyze`, {
        method: "POST",
        headers: {...headers, "content-type": "application/json"},
        body: JSON.stringify(body),
      }, 180000);
    },

    request,
  };
}
