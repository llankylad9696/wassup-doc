import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {bundle} from "@remotion/bundler";
import {renderMedia, selectComposition} from "@remotion/renderer";
import sharp from "sharp";
import {hyperframesBrowserLaunchArgs, HYPERFRAMES_NETWORK_ISOLATION_ARGS, resolveHyperframesBinaries} from "./hyperframes_binaries.mjs";

const HASH = /^[a-f0-9]{64}$/i;
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const rendererImplementationHash = sha256(fs.readFileSync(new URL(import.meta.url)));
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const safeName = value => /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(String(value || ""));
const placeHolderPattern = /\b(?:placeholder|lorem ipsum|todo|replace me|sample text|insert text|your text here)\b/i;

function projectFile(root, relative, {allowRoot = false} = {}) {
  if (typeof relative !== "string" || !relative || path.isAbsolute(relative) || path.win32.isAbsolute(relative) || relative.replaceAll("\\", "/").split("/").some(part => !part || part === "." || part === "..")) throw new TypeError("unsafe Remotion sidecar path");
  const base = path.resolve(root), file = path.resolve(base, relative);
  if (!(file.startsWith(`${base}${path.sep}`) || allowRoot && file === base)) throw new TypeError("Remotion sidecar path escapes the project root");
  return file;
}

function collectStrings(value, out = []) {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const row of value) collectStrings(row, out);
  else if (object(value)) for (const row of Object.values(value)) collectStrings(row, out);
  return out;
}

export function validateRemotionProps(item, props = {}) {
  if (!object(item?.propsSchema) || !object(item.propsSchema.properties) || !object(props)) throw new TypeError("Remotion item props schema and bound props must be objects");
  const schema = item.propsSchema, properties = schema.properties;
  const missing = (schema.required || []).filter(name => !Object.hasOwn(props, name) && !Object.hasOwn(item.defaultProps || {}, name));
  if (missing.length) throw Object.assign(new Error(`missing required Remotion props: ${missing.join(", ")}`), {code: "REMOTION_PROPS_INVALID"});
  for (const key of Object.keys(props)) {
    if (!Object.hasOwn(properties, key)) throw Object.assign(new Error(`unknown Remotion prop: ${key}`), {code: "REMOTION_PROPS_INVALID"});
  }
  const merged = {...structuredClone(item.defaultProps || {}), ...structuredClone(props)};
  for (const [key, value] of Object.entries(merged)) {
    const descriptor = properties[key];
    if (!object(descriptor)) throw Object.assign(new Error(`Remotion prop ${key} is absent from the schema`), {code: "REMOTION_PROPS_INVALID"});
    const rawType = Array.isArray(descriptor.type) ? descriptor.type.find(type => type !== "null") : descriptor.type;
    const valid = rawType === "string" ? typeof value === "string"
      : rawType === "number" ? Number.isFinite(value)
      : rawType === "integer" ? Number.isInteger(value)
      : rawType === "boolean" ? typeof value === "boolean"
      : rawType === "array" ? Array.isArray(value)
      : rawType === "object" ? object(value)
      : false;
    if (!valid) throw Object.assign(new Error(`Remotion prop ${key} has the wrong type`), {code: "REMOTION_PROPS_INVALID"});
    if (typeof value === "number" && (descriptor.minimum !== undefined && value < descriptor.minimum || descriptor.maximum !== undefined && value > descriptor.maximum)) throw Object.assign(new Error(`Remotion prop ${key} is outside its declared range`), {code: "REMOTION_PROPS_INVALID"});
    if (Array.isArray(descriptor.enum) && !descriptor.enum.includes(value)) throw Object.assign(new Error(`Remotion prop ${key} is outside its declared enum`), {code: "REMOTION_PROPS_INVALID"});
  }
  return merged;
}

function assertNoNetworkAccess(source) {
  const text = String(source || "");
  if (/\b(?:fetch\s*\(|XMLHttpRequest|WebSocket\s*\(|EventSource\s*\()/.test(text)) throw Object.assign(new Error("Remotion composition declares browser network access"), {code: "REMOTION_NETWORK_DECLARED"});
  return true;
}

function assertNetworkIsolationArgs(args) {
  const present = new Set(args);
  const missing = HYPERFRAMES_NETWORK_ISOLATION_ARGS.filter(arg => !present.has(arg));
  if (missing.length) throw new Error(`Remotion browser network isolation args are missing: ${missing.join(", ")}`);
}

function encodeEntryPoint(item, width, height, fps, durationInFrames) {
  if (item.entryPoint !== "generated") return null;
  if (!/^[a-zA-Z_$][\w$]*$/.test(String(item.componentExport || "")) || !/^@[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(String(item.componentPackage || ""))) throw new TypeError("generated Remotion item requires a validated component package and export");
  if (item.componentPackage !== "@remotion/shapes" || item.componentExport !== "Circle") throw Object.assign(new Error(`no local adapter is registered for ${item.componentPackage}:${item.componentExport}`), {code: "REMOTION_ADAPTER_UNAVAILABLE"});
  const id = JSON.stringify(String(item.compositionId || item.id));
  const defaults = JSON.stringify(item.defaultProps || {}).replace(/</g, "\\u003c");
  const safeWidth = Number(width), safeHeight = Number(height), safeFps = Number(fps), safeDuration = Number(durationInFrames);
  return `import React from "react";\nimport {AbsoluteFill, Composition, interpolate, registerRoot, useCurrentFrame} from "remotion";\nimport {Circle} from "@remotion/shapes";\nimport {z} from "zod";\nconst propsSchema=z.object({fill:z.string(),radius:z.number()});\nconst defaults=${defaults};\nconst Visual=({fill,radius})=>{const frame=useCurrentFrame();const scale=interpolate(frame,[0,${Math.max(1, safeDuration - 1)}],[0.68,1],{extrapolateLeft:"clamp",extrapolateRight:"clamp"});return React.createElement(AbsoluteFill,{style:{backgroundColor:"#111820",alignItems:"center",justifyContent:"center"}},React.createElement("div",{style:{transform:"scale("+scale+")"}},React.createElement(Circle,{radius,fill,style:{filter:"drop-shadow(0 18px 30px rgba(0,0,0,.28))"}})));};\nconst Root=()=>React.createElement(Composition,{id:${id},component:Visual,width:${safeWidth},height:${safeHeight},fps:${safeFps},durationInFrames:${safeDuration},defaultProps:defaults,schema:propsSchema});\nregisterRoot(Root);\n`;
}

function directoryHash(directory) {
  const rows = [];
  const visit = current => {
    for (const entry of fs.readdirSync(current, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = path.join(current, entry.name);
      if (entry.isDirectory()) visit(file);
      else if (entry.isFile()) rows.push([path.relative(directory, file).replaceAll("\\", "/"), sha256(fs.readFileSync(file))]);
    }
  };
  visit(directory);
  return sha256(JSON.stringify(rows));
}

async function bundleOnce({root, item, width, height, fps, durationInFrames, bundleFn = bundle} = {}) {
  const packageLockHash = sha256(fs.readFileSync(path.join(root, "package-lock.json")));
  const identity = sha256(JSON.stringify({itemHash: item.itemHash, packageLockHash, rendererImplementationHash, width, height, fps, durationInFrames}));
  const cacheRel = `build/runtime/remotion_sidecar_bundles/${identity}`;
  const cacheDir = projectFile(root, cacheRel);
  const serveUrl = path.join(cacheDir, "bundle");
  const marker = path.join(cacheDir, "bundle.identity.json");
  if (fs.existsSync(path.join(serveUrl, "index.html")) && fs.existsSync(marker)) {
    try {
      const cached = JSON.parse(fs.readFileSync(marker, "utf8"));
      if (cached.identity === identity && cached.bundleHash === directoryHash(serveUrl)) return {serveUrl, identity, bundleHash: cached.bundleHash, cached: true};
    } catch {}
  }
  fs.rmSync(cacheDir, {recursive: true, force: true, maxRetries: 10, retryDelay: 100});
  fs.mkdirSync(cacheDir, {recursive: true});
  const entryPoint = path.join(cacheDir, "entry.mjs");
  const generated = encodeEntryPoint(item, width, height, fps, durationInFrames);
  if (generated) fs.writeFileSync(entryPoint, generated);
  else {
    const sourceRoot = projectFile(root, String(item.sourceRootRelative || ""));
    const relativeEntry = String(item.entryPoint || "");
    if (!relativeEntry || relativeEntry === "generated" || path.isAbsolute(relativeEntry) || relativeEntry.replaceAll("\\", "/").split("/").includes("..")) throw new TypeError("Remotion composition entrypoint is invalid");
    const sourceEntry = path.resolve(sourceRoot, relativeEntry);
    if (!sourceEntry.startsWith(`${sourceRoot}${path.sep}`) || !fs.existsSync(sourceEntry)) throw new Error("pinned Remotion composition entrypoint is missing");
    assertNoNetworkAccess(fs.readFileSync(sourceEntry, "utf8"));
    const localEntryRel = path.relative(root, sourceEntry);
    return await bundleFn({entryPoint: localEntryRel, outDir: serveUrl, enableCaching: false, logLevel: "error"}).then(url => {
      const hash = directoryHash(serveUrl); fs.writeFileSync(marker, `${JSON.stringify({identity, bundleHash: hash})}\n`); return {serveUrl: url || serveUrl, identity, bundleHash: hash, cached: false};
    });
  }
  const localEntryRel = path.relative(root, entryPoint);
  const url = await bundleFn({entryPoint: localEntryRel, outDir: serveUrl, enableCaching: false, logLevel: "error"});
  const hash = directoryHash(serveUrl);
  fs.writeFileSync(marker, `${JSON.stringify({identity, bundleHash: hash})}\n`);
  return {serveUrl: url || serveUrl, identity, bundleHash: hash, cached: false};
}

function probeHardwareEncoder(ffmpegPath, run = spawnSync) {
  const listed = run(ffmpegPath, ["-hide_banner", "-encoders"], {encoding: "utf8", windowsHide: true, shell: false, timeout: 15000});
  const text = `${listed.stdout || ""}\n${listed.stderr || ""}`;
  // Remotion's renderer selects NVENC for the H.264 hardware path on this Windows route;
  // probing QSV/AMF alone would not prove the encoder Remotion will actually invoke.
  const candidates = ["h264_nvenc"].filter(name => new RegExp(`\\b${name}\\b`).test(text));
  for (const encoder of candidates) {
    const probe = run(ffmpegPath, ["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=black:s=32x32:d=0.04", "-frames:v", "1", "-c:v", encoder, "-f", "null", "-"], {encoding: "utf8", windowsHide: true, shell: false, timeout: 15000});
    if (probe.status === 0) return {available: true, encoder};
  }
  return {available: false, encoder: null};
}

function validateRenderOptions({browserExecutable, chromiumArgs, outputPath, root}) {
  if (!browserExecutable || !fs.existsSync(browserExecutable) || !fs.statSync(browserExecutable).isFile()) throw Object.assign(new Error("an explicit installed browserExecutable is required; browser auto-download is disabled"), {code: "REMOTION_BROWSER_UNAVAILABLE"});
  assertNetworkIsolationArgs(chromiumArgs);
  if (!chromiumArgs.includes("--enable-gpu-rasterization") || !chromiumArgs.includes("--ignore-gpu-blocklist") || !chromiumArgs.includes("--use-angle=d3d11")) throw new Error("Remotion GPU browser flags are incomplete");
  const base = path.resolve(root);
  const target = path.isAbsolute(outputPath) ? path.resolve(outputPath) : path.resolve(base, outputPath);
  if (!target.startsWith(`${base}${path.sep}`) || !/\.mp4$/i.test(target)) throw new TypeError("Remotion output must be an MP4 path inside the project root");
  fs.mkdirSync(path.dirname(target), {recursive: true});
  return target;
}

export async function renderRemotionSidecar({
  root = process.cwd(), item, props = {}, width = item?.width || 1920, height = item?.height || 1080,
  fps = item?.fps || 24, durationInFrames = item?.durationInFrames || 48, outputPath,
  browserExecutable = null, bundleFn = bundle, selectCompositionFn = selectComposition, renderMediaFn = renderMedia,
  hardwareProbe = probeHardwareEncoder,
} = {}) {
  if (!object(item) || item.kind !== "remotion-sidecar" || !item.licenseVerified || !HASH.test(String(item.itemHash || ""))) throw Object.assign(new Error("a hash-bound, licence-verified Remotion item is required"), {code: "REMOTION_ITEM_INVALID"});
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1 || !Number.isFinite(fps) || fps <= 0 || !Number.isInteger(durationInFrames) || durationInFrames < 1) throw new TypeError("Remotion output canvas and frame rate are invalid");
  const boundProps = validateRemotionProps(item, props);
  if (collectStrings(boundProps).some(value => placeHolderPattern.test(value))) throw Object.assign(new Error("bound Remotion props contain a residual placeholder"), {code: "REMOTION_PLACEHOLDER_PRESENT"});
  const executable = browserExecutable || process.env.HYPERFRAMES_BROWSER_PATH || null;
  const binaries = resolveHyperframesBinaries(executable ? {...process.env, HYPERFRAMES_BROWSER_PATH: executable} : process.env);
  const args = hyperframesBrowserLaunchArgs();
  const target = validateRenderOptions({browserExecutable: executable, chromiumArgs: args, outputPath, root});
  const bundleResult = await bundleOnce({root, item, width, height, fps, durationInFrames, bundleFn});
  const inputProps = boundProps;
  const selected = await selectCompositionFn({serveUrl: bundleResult.serveUrl, id: String(item.compositionId || item.id), inputProps, browserExecutable: executable, chromiumOptions: {args}});
  if (!selected || selected.id !== String(item.compositionId || item.id)) throw new Error("Remotion selectComposition returned a different composition id");
  const encoder = hardwareProbe(binaries.ffmpegPath);
  const hardwareAcceleration = encoder?.available === true ? "if-possible" : "disable";
  fs.rmSync(target, {force: true});
  await renderMediaFn({
    composition: {...selected, width, height, fps, durationInFrames},
    serveUrl: bundleResult.serveUrl,
    codec: "h264",
    outputLocation: target,
    inputProps,
    browserExecutable: executable,
    chromiumOptions: {args},
    hardwareAcceleration,
    crf: encoder?.available === true ? null : 18,
    pixelFormat: "yuv420p",
    concurrency: 1,
    logLevel: "error",
  });
  if (!fs.existsSync(target) || fs.statSync(target).size < 256) throw Object.assign(new Error("Remotion render output is missing or too small"), {code: "REMOTION_OUTPUT_INVALID"});
  return {
    status: "rendered",
    outputPath: path.relative(root, target).replaceAll("\\", "/"),
    sha256: sha256(fs.readFileSync(target)),
    bytes: fs.statSync(target).size,
    itemHash: item.itemHash,
    propsHash: sha256(JSON.stringify(boundProps)),
    bundleIdentity: bundleResult.identity,
    bundleHash: bundleResult.bundleHash,
    bundleCached: bundleResult.cached,
    browserExecutable: path.resolve(executable),
    networkIsolationArgs: HYPERFRAMES_NETWORK_ISOLATION_ARGS,
    browserGpuArgs: args.filter(value => /gpu|angle|webgl/i.test(value)),
    hardwareEncodeProbe: encoder,
    hardwareAcceleration,
  };
}

export async function analyzeRemotionVideo({root = process.cwd(), file, sampleDir, ffmpegPath = null} = {}) {
  const binaries = resolveHyperframesBinaries(), ffmpeg = ffmpegPath || binaries.ffmpegPath;
  const input = path.resolve(root, file), base = path.resolve(root);
  if (!input.startsWith(`${base}${path.sep}`) || !fs.existsSync(input)) throw new TypeError("Remotion analysis input must be an existing worktree file");
  const probe = spawnSync(binaries.ffprobePath, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,nb_frames,duration,pix_fmt,r_frame_rate", "-of", "json", input], {encoding: "utf8", windowsHide: true, shell: false, timeout: 30000});
  if (probe.status !== 0) throw new Error("FFprobe could not read the Remotion output");
  const stream = JSON.parse(probe.stdout || "{}").streams?.[0];
  if (!stream) throw new Error("Remotion output contains no video stream");
  const frameResult = spawnSync(ffmpeg, ["-v", "error", "-i", input, "-map", "0:v:0", "-f", "framemd5", "-"], {encoding: "utf8", windowsHide: true, shell: false, timeout: 60000, maxBuffer: 8 * 1024 * 1024});
  if (frameResult.status !== 0) throw new Error("FFmpeg could not decode Remotion frames");
  const frameHashes = String(frameResult.stdout || "").split(/\r?\n/).filter(line => line && !line.startsWith("#")).map(line => line.split(",").at(-1).trim());
  if (!frameHashes.length || frameHashes.some(value => !/^[a-f0-9]{32}$/i.test(value))) throw new Error("Remotion frame fingerprint is malformed");
  const fingerprint = sha256(JSON.stringify(frameHashes));
  const frameCount = frameHashes.length;
  const times = [...new Set([0, Math.floor((frameCount - 1) / 2), frameCount - 1])];
  const targetDir = sampleDir ? path.resolve(root, sampleDir) : path.join(path.dirname(input), "remotion-frame-samples");
  if (!targetDir.startsWith(`${base}${path.sep}`)) throw new TypeError("Remotion sample frames must remain inside the project root");
  fs.mkdirSync(targetDir, {recursive: true});
  const samples = [];
  for (const [index, frame] of times.entries()) {
    const target = path.join(targetDir, `frame-${String(index).padStart(2, "0")}.png`);
    const time = (frame / Number(stream.r_frame_rate?.split("/")[0] || 24)).toFixed(4);
    const extracted = spawnSync(ffmpeg, ["-y", "-v", "error", "-ss", time, "-i", input, "-frames:v", "1", target], {encoding: "utf8", windowsHide: true, shell: false, timeout: 30000});
    if (extracted.status !== 0 || !fs.existsSync(target)) throw new Error("could not extract a Remotion validation frame");
    const {data, info} = await sharp(target).ensureAlpha().raw().toBuffer({resolveWithObject: true});
    let visible = 0, opaqueLuma = 0; const colors = new Set();
    for (let offset = 0; offset < data.length; offset += 4) {
      const alpha = data[offset + 3];
      if (alpha > 8) {
        visible++;
        opaqueLuma += data[offset] * 0.2126 + data[offset + 1] * 0.7152 + data[offset + 2] * 0.0722;
        if (colors.size < 80) colors.add(`${data[offset]},${data[offset + 1]},${data[offset + 2]}`);
      }
    }
    const visibleRatio = visible / Math.max(1, info.width * info.height);
    const meanLuma = visible ? opaqueLuma / visible : 0;
    samples.push({path: path.relative(root, target).replaceAll("\\", "/"), frame, visibleRatio, meanLuma, colorCount: colors.size, nonBlank: visibleRatio > 0.01 && colors.size > 1});
  }
  const frameSheetPath = path.join(targetDir, "frame-sheet.jpg");
  const tiles = [];
  for (let index = 0; index < samples.length; index++) {
    const frame = path.join(root, samples[index].path);
    const tile = await sharp(frame).resize({width: 480, height: 270, fit: "contain", background: "#101820"}).jpeg({quality: 86}).toBuffer();
    tiles.push({input: tile, left: index * 480, top: 0});
  }
  await sharp({create: {width: samples.length * 480, height: 270, channels: 3, background: "#101820"}}).composite(tiles).jpeg({quality: 86}).toFile(frameSheetPath);
  return {width: Number(stream.width), height: Number(stream.height), frameCount, frameHashes, fingerprint, samples,
    nonBlank: samples.every(row => row.nonBlank), frameSheet: path.relative(root, frameSheetPath).replaceAll("\\", "/"), frameSheetSha256: sha256(fs.readFileSync(frameSheetPath))};
}

/** Treatment adapter: P10 supplies an already qualified, hash-bound video-layer descriptor. */
export async function renderRemotionSidecarTreatment({beat, params = {}, context = {}, canvas = null} = {}) {
  const layer = context.node?.treatmentParameters?.remotionSidecarLayer || params.remotionSidecarLayer;
  if (!object(layer) || layer.kind !== "video" || !object(layer.item)) throw new TypeError("P10 Remotion video-layer descriptor is required");
  const root = context.root || process.cwd();
  const width = Number(canvas?.width || context.chapter?.width || layer.width), height = Number(canvas?.height || context.chapter?.height || layer.height), fps = Number(canvas?.fps || layer.fps);
  const outputPath = `build/runtime/remotion_sidecar_adapter/${safeName(beat?.id) ? beat.id : "beat"}.mp4`;
  const result = await renderRemotionSidecar({root, item: layer.item, props: layer.props, width, height, fps, durationInFrames: layer.durationInFrames, outputPath});
  return {html: `<video data-remotion-sidecar="${String(layer.item.id).replace(/[&<>\"]/g, "")}" src="${result.outputPath}" muted playsinline></video>`, css: "", timeline: [], supportingAssets: [{path: result.outputPath, sha256: result.sha256}], provenance: layer.provenance};
}

export {probeHardwareEncoder as probeRemotionHardwareEncoder};
