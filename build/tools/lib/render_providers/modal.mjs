import { RenderProvider, readModalWorkspaces } from "./provider.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import ffprobeStatic from "ffprobe-static";
import { verifyShardProvenance } from "./provenance.mjs";

function modalCli(args, workspace, extraEnv = {}) {
  const env = { ...process.env, ...extraEnv, MODAL_TOKEN_ID: workspace.tokenId, MODAL_TOKEN_SECRET: workspace.tokenSecret };
  const result = spawnSync(process.env.PYTHON || "python", ["-m", "modal", ...args], {
    cwd: process.cwd(), env, shell: false, windowsHide: true, encoding: "utf8", maxBuffer: 8 * 1024 * 1024,
  });
  if (result.status !== 0) throw new Error(`Modal ${args[0]} failed (${result.status ?? "spawn"}); provider output suppressed`);
  return result;
}

function stageRunInputs(shards) {
  const runId = shards[0]?.renderRunId;
  if (!runId || shards.some(shard => shard.renderRunId !== runId)) throw new Error("Modal upload requires one renderRunId");
  const sourceRoot = path.resolve(shards[0].localInputRoot || "");
  if (!shards[0].localInputRoot || shards.some(shard => path.resolve(shard.localInputRoot || "") !== sourceRoot)) throw new Error("Modal shards require one explicit localInputRoot");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "wassup-modal-run-"));
  const inputRoot = path.join(root, runId);
  try {
    fs.mkdirSync(inputRoot, { recursive: true });
    const copied = new Set();
    for (const shard of shards) {
      const chapterPrefix = `${String(shard.chapterPath || "").replaceAll("\\", "/").replace(/\/$/, "")}/`;
      if (chapterPrefix === "/" || !(shard.inputFiles || []).some(item => {
        const destination = typeof item === "string" ? item : item.path;
        return destination?.replaceAll("\\", "/") === `${chapterPrefix}index.html`;
      })) throw new Error("Modal shard inputs must include the chapter index.html");
      for (const item of shard.inputFiles || []) {
        const sourceRel = typeof item === "string" ? item : item.source;
        const destinationRel = typeof item === "string" ? item : item.path;
        if (!sourceRel || !destinationRel || path.isAbsolute(sourceRel) || path.isAbsolute(destinationRel) ||
            sourceRel.split(/[\\/]/).includes("..") || destinationRel.split(/[\\/]/).includes("..")) {
          throw new Error("Modal input manifest contains an unsafe path");
        }
        const source = path.resolve(sourceRoot, sourceRel);
        if (!source.startsWith(`${sourceRoot}${path.sep}`) || !fs.statSync(source).isFile()) throw new Error("Modal input is missing or escapes localInputRoot");
        const realSource = fs.realpathSync(source);
        if (!realSource.startsWith(`${fs.realpathSync(sourceRoot)}${path.sep}`)) throw new Error("Modal input link escapes localInputRoot");
        const key = path.resolve(inputRoot, destinationRel);
        if (!key.startsWith(`${inputRoot}${path.sep}`)) throw new Error("Modal input destination escapes run root");
        if (copied.has(key)) continue;
        fs.mkdirSync(path.dirname(key), { recursive: true });
        fs.copyFileSync(realSource, key);
        copied.add(key);
      }
    }
    return { root, inputRoot, outputsRoot: path.join(root, "outputs", runId), runId, inputCount: copied.size };
  } catch (error) { fs.rmSync(root, { recursive: true, force: true }); throw error; }
}

export class ModalRenderProvider extends RenderProvider {
  constructor({ workspaceId, tokenId, tokenSecret, clientFactory, cliRunner = modalCli, videoVerifier = verifyRenderedChapter, functionName = "render_shard" }) {
    super(`modal:${workspaceId}`);
    this.workspaceId = workspaceId;
    this.workspace = { workspaceId, tokenId, tokenSecret };
    this.auth = { tokenId, tokenSecret };
    this.clientFactory = clientFactory;
    this.cliRunner = cliRunner;
    this.videoVerifier = videoVerifier;
    this.functionName = functionName;
    this.client = null;
    this.runs = new Map();
  }
  async prepareRun(shards) {
    const runId = shards[0]?.renderRunId;
    if (this.runs.has(runId)) return this.runs.get(runId).ready;
    const state = { ready: null, volumeName: `wassup-render-${runId}`, temp: null };
    state.ready = (async () => {
      if (!/^[a-zA-Z0-9_-]+$/.test(runId || "")) throw new Error("invalid renderRunId for Modal Volume");
      state.temp = stageRunInputs(shards);
      const childEnv = { RENDER_VOLUME_NAME: state.volumeName };
      this.cliRunner(["deploy", "cloud/modal_render/app.py"], this.workspace, childEnv);
      this.cliRunner(["volume", "put", state.volumeName, state.temp.inputRoot, `inputs/${runId}`], this.workspace, childEnv);
      return state;
    })();
    this.runs.set(runId, state);
    try { return await state.ready; } catch (error) {
      try { this.cliRunner(["volume", "delete", state.volumeName, "--yes"], this.workspace); } catch {}
      if (state.temp?.root) fs.rmSync(state.temp.root, { recursive: true, force: true });
      this.runs.delete(runId);
      throw error;
    }
  }
  async renderShard(manifest) {
    const state = this.runs.get(manifest.renderRunId);
    if (!state) throw new Error("Modal render run was not prepared");
    await state.ready;
    if (!this.client) this.client = await this.clientFactory(this.auth);
    let fn = await this.client.functions.fromName("wassup-render-worker", this.functionName);
    if (manifest.resources && typeof fn.withOptions === "function") fn = fn.withOptions({
      cpu: manifest.resources.cpu,
      memoryMiB: manifest.resources.memoryGiB * 1024,
      maxContainers: manifest.maxContainers,
      scaledownWindowMs: 0,
    });
    const result = await fn.remote([{ ...manifest, workspaceId: this.workspaceId,
      inputRoot: `inputs/${manifest.renderRunId}`,
      inputFiles: (manifest.inputFiles || []).map(item => typeof item === "string" ? item : item.path) }]);
    verifyShardProvenance([result], {
      videoId: manifest.videoId, renderRunId: manifest.renderRunId,
      expectedFrameCount: manifest.expectedFrameCount, expectedShardIds: [manifest.shardId],
    });
    if (result.workspaceId !== this.workspaceId) throw new Error("Modal result workspace failed provenance check");
    if (result.outputPath !== `outputs/${manifest.renderRunId}/${manifest.shardId}.mp4`) throw new Error("Modal output path failed run provenance check");
    const outputPath = path.join(state.temp.outputsRoot, `${manifest.shardId}.mp4`);
    fs.mkdirSync(state.temp.outputsRoot, { recursive: true });
    this.cliRunner(["volume", "get", state.volumeName, result.outputPath, outputPath], this.workspace, { RENDER_VOLUME_NAME: state.volumeName, MODAL_TOKEN_ID: this.auth.tokenId, MODAL_TOKEN_SECRET: this.auth.tokenSecret });
    if (!fs.existsSync(outputPath) || createSha256(outputPath) !== result.segmentSha256) throw new Error("downloaded Modal segment failed hash verification");
    const localCheck = await this.videoVerifier(outputPath, manifest);
    if (localCheck.frameCount !== manifest.expectedFrameCount || Number.isFinite(manifest.expectedDurationSeconds) && Math.abs(localCheck.durationSeconds - manifest.expectedDurationSeconds) > 0.5) {
      throw new Error("downloaded Modal segment failed chapter duration/frame checks");
    }
    return { ...result, localOutputPath: outputPath };
  }
  async cleanupRuns() {
    for (const [runId, state] of this.runs) {
      try {
        await state.ready.catch(() => {});
        this.cliRunner(["volume", "delete", state.volumeName, "--yes"], this.workspace);
      }
      finally {
        if (state.temp?.inputRoot) fs.rmSync(state.temp.inputRoot, { recursive: true, force: true });
        if (state.temp?.root && fs.existsSync(state.temp.root) && fs.readdirSync(state.temp.root).length === 0) fs.rmdirSync(state.temp.root);
        this.runs.delete(runId);
      }
    }
  }
  async close() {
    await this.client?.close();
    this.client = null;
    this.auth = null;
    this.workspace.tokenId = null;
    this.workspace.tokenSecret = null;
  }
}

export async function createModalProviders({ env, dotEnvPath, clientFactory } = {}) {
  const createClient = clientFactory || (async auth => {
    const { ModalClient } = await import("modal");
    return new ModalClient({ ...auth, logLevel: "error" });
  });
  return readModalWorkspaces(env, dotEnvPath).map(workspace => new ModalRenderProvider({ ...workspace, clientFactory: createClient }));
}

function createSha256(file) {
  return requireCrypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}
import requireCrypto from "node:crypto";

function verifyRenderedChapter(file, manifest) {
  const probe = spawnSync(ffprobeStatic.path, ["-v", "error", "-count_frames", "-select_streams", "v:0",
    "-show_entries", "stream=nb_read_frames:format=duration", "-of", "json", file], {
    encoding: "utf8", shell: false, windowsHide: true,
  });
  if (probe.status !== 0) throw new Error("downloaded Modal segment could not be probed");
  let data;
  try { data = JSON.parse(probe.stdout); } catch { throw new Error("downloaded Modal segment probe data was invalid"); }
  const durationSeconds = Number(data.format?.duration);
  const frameCount = Number(data.streams?.[0]?.nb_read_frames);
  if (!Number.isFinite(durationSeconds) || !Number.isInteger(frameCount) || frameCount < 1 ||
      Number.isInteger(manifest.expectedFrameCount) && frameCount !== manifest.expectedFrameCount) {
    throw new Error("downloaded Modal segment has invalid duration or frame count");
  }
  return { durationSeconds, frameCount };
}
