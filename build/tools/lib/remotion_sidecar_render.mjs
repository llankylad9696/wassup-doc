import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {bundle} from "@remotion/bundler";
import {renderMedia, selectComposition} from "@remotion/renderer";
import {z} from "zod";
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

function assertJsonValue(value, seen = new Set()) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number" && Number.isFinite(value)) return;
  if (typeof value !== "object" || seen.has(value)) throw Object.assign(new TypeError("Remotion inputProps must be finite, acyclic JSON data"), {code: "REMOTION_PROPS_INVALID"});
  const prototype = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) throw Object.assign(new TypeError("Remotion inputProps must be plain JSON data"), {code: "REMOTION_PROPS_INVALID"});
  seen.add(value);
  for (const child of Array.isArray(value) ? value : Object.values(value)) assertJsonValue(child, seen);
  seen.delete(value);
}

/** Merge caller values with documented defaults; Remotion's selected composition schema validates the result. */
export function resolveRemotionInputProps(item, props = {}) {
  if (!object(item?.defaultProps) || !object(props)) throw Object.assign(new TypeError("Remotion item defaults and inputProps must be objects"), {code: "REMOTION_PROPS_INVALID"});
  assertJsonValue(item.defaultProps);
  assertJsonValue(props);
  const merged = {...structuredClone(item.defaultProps), ...structuredClone(props)};
  assertJsonValue(merged);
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

function zodSchemaCode(schema) {
  if (!object(schema) || schema.type !== "object" || !object(schema.properties)) throw new TypeError("generated Remotion item requires a TypeScript-derived object schema");
  const required = new Set(schema.required || []);
  const fields = Object.entries(schema.properties).map(([name, descriptor]) => {
    if (!object(descriptor) || !/^[A-Za-z_$][\w$]*$/.test(name)) throw new TypeError("generated Remotion props schema contains an unsupported field");
    const type = Array.isArray(descriptor.type) ? descriptor.type.find(value => value !== "null") : descriptor.type;
    let expression = type === "string" ? "z.string()" : type === "number" ? descriptor.integer === true ? "z.number().int()" : "z.number()" : type === "integer" ? "z.number().int()"
      : type === "boolean" ? "z.boolean()" : type === "array" ? "z.array(z.unknown())" : type === "object" ? "z.record(z.string(), z.unknown())" : null;
    if (!expression) throw new TypeError(`generated Remotion schema has unsupported type for ${name}`);
    if (type === "number" || type === "integer") {
      if (Number.isFinite(descriptor.minimum)) expression += `.min(${descriptor.minimum})`;
      if (Number.isFinite(descriptor.maximum)) expression += `.max(${descriptor.maximum})`;
    }
    if (Array.isArray(descriptor.enum) && descriptor.enum.length > 0) expression = `z.enum(${JSON.stringify(descriptor.enum)})`;
    if (Object.hasOwn(descriptor, "default")) expression += `.default(${JSON.stringify(descriptor.default)})`;
    if (!required.has(name) && !Object.hasOwn(descriptor, "default")) expression += ".optional()";
    return `${JSON.stringify(name)}:${expression}`;
  });
  const objectCode = `z.object({${fields.join(",")}})`;
  return schema.additionalProperties === false ? `${objectCode}.strict()` : objectCode;
}

function runtimeZodSchema(schema) {
  if (!object(schema) || schema.type !== "object" || !object(schema.properties)) return null;
  const shape = {};
  for (const [name, descriptor] of Object.entries(schema.properties)) {
    if (!object(descriptor)) return null;
    const type = Array.isArray(descriptor.type) ? descriptor.type.find(value => value !== "null") : descriptor.type;
    let field = type === "string" ? z.string() : type === "number" || type === "integer" ? z.number() : type === "boolean" ? z.boolean()
      : type === "array" ? z.array(z.unknown()) : type === "object" ? z.record(z.string(), z.unknown()) : null;
    if (!field) return null;
    if ((type === "number" || type === "integer") && descriptor.integer === true) field = field.int();
    if ((type === "number" || type === "integer") && Number.isFinite(descriptor.minimum)) field = field.min(descriptor.minimum);
    if ((type === "number" || type === "integer") && Number.isFinite(descriptor.maximum)) field = field.max(descriptor.maximum);
    if (Array.isArray(descriptor.enum) && descriptor.enum.length > 0) field = z.enum(descriptor.enum);
    if (Object.hasOwn(descriptor, "default")) field = field.default(descriptor.default);
    else if (!(schema.required || []).includes(name)) field = field.optional();
    shape[name] = field;
  }
  const objectSchema = z.object(shape);
  return schema.additionalProperties === false ? objectSchema.strict() : objectSchema;
}

function assertCompositionPropsSchema(item, inputProps) {
  const schema = runtimeZodSchema(item.propsSchema);
  if (!schema) throw Object.assign(new Error("Remotion composition props schema could not be evaluated"), {code: "REMOTION_SCHEMA_UNAVAILABLE"});
  const result = schema.safeParse(inputProps);
  if (!result.success) throw Object.assign(new Error("Remotion composition schema rejected inputProps"), {code: "REMOTION_PROPS_INVALID", issues: result.error.issues});
}

function encodeEntryPoint(item) {
  if (item.entryPoint !== "generated") return null;
  if (!/^[a-zA-Z_$][\w$]*$/.test(String(item.componentExport || "")) || !/^@[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/.test(String(item.componentPackage || ""))) throw new TypeError("generated Remotion item requires a validated component package and export");
  const id = JSON.stringify(String(item.compositionId || item.id));
  const packageName = JSON.stringify(item.componentPackage);
  const componentExport = String(item.componentExport);
  const defaults = JSON.stringify(item.defaultProps || {}).replace(/</g, "\\u003c");
  const metadata = item.compositionSource?.calculatedMetadata || {};
  const width = Number(metadata.width || item.width), height = Number(metadata.height || item.height);
  const fps = Number(metadata.fps || item.fps), duration = Number(metadata.durationInFrames || item.durationInFrames);
  if (![width, height, fps, duration].every(Number.isFinite) || width < 1 || height < 1 || fps <= 0 || duration < 1) throw new TypeError("generated Remotion composition metadata is invalid");
  const schemaExport = item.publishedZodSchemaExport || null;
  const schemaImport = schemaExport
    ? `import {${schemaExport} as __RemotionPublishedSchema} from ${packageName};\n`
    : "import {z} from \"zod\";\n";
  const schemaDefinition = schemaExport ? "const propsSchema=__RemotionPublishedSchema;"
    : `const propsSchema=${zodSchemaCode(item.propsSchema)};`;
  return `import React from "react";\nimport {Composition,registerRoot} from "remotion";\nimport {${componentExport} as __RemotionVisual} from ${packageName};\n${schemaImport}${schemaDefinition}\nconst defaults=${defaults};\nconst Root=()=>React.createElement(Composition,{id:${id},component:__RemotionVisual,width:${width},height:${height},fps:${fps},durationInFrames:${duration},defaultProps:defaults,schema:propsSchema});\nregisterRoot(Root);\n`;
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

async function bundleOnce({root, item, bundleFn = bundle} = {}) {
  const packageLockHash = sha256(fs.readFileSync(path.join(root, "package-lock.json")));
  const identity = sha256(JSON.stringify({itemHash: item.itemHash, packageLockHash, rendererImplementationHash, entryPoint: item.entryPoint, compositionId: item.compositionId}));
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
  const generated = encodeEntryPoint(item);
  if (generated) fs.writeFileSync(entryPoint, generated);
  else {
    const sourceRoot = projectFile(root, String(item.sourceRootRelative || ""));
    const relativeEntry = String(item.entryPoint || "");
    if (!relativeEntry || relativeEntry === "generated" || path.isAbsolute(relativeEntry) || relativeEntry.replaceAll("\\", "/").split("/").includes("..")) throw new TypeError("Remotion composition entrypoint is invalid");
    const sourceEntry = path.resolve(sourceRoot, relativeEntry);
    if (!sourceEntry.startsWith(`${sourceRoot}${path.sep}`) || !fs.existsSync(sourceEntry)) throw new Error("pinned Remotion composition entrypoint is missing");
    for (const relative of item.scanFiles || [relativeEntry]) {
      const sourceFile = projectFile(sourceRoot, String(relative));
      assertNoNetworkAccess(fs.readFileSync(sourceFile, "utf8"));
    }
    const webpackOverride = config => ({...config, resolve: {...config.resolve, modules: [path.join(root, "node_modules"), ...(Array.isArray(config.resolve?.modules) ? config.resolve.modules : [])]}});
    const publicDir = path.join(sourceRoot, "public");
    return await bundleFn({entryPoint: sourceEntry, rootDir: sourceRoot, publicDir: fs.existsSync(publicDir) ? publicDir : null,
      webpackOverride, outDir: serveUrl, enableCaching: false, logLevel: "error"}).then(url => {
      const hash = directoryHash(serveUrl); fs.writeFileSync(marker, `${JSON.stringify({identity, bundleHash: hash})}\n`); return {serveUrl: url || serveUrl, identity, bundleHash: hash, cached: false};
    });
  }
  const url = await bundleFn({entryPoint, rootDir: root, outDir: serveUrl, enableCaching: false, logLevel: "error"});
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
  browserExecutable = null, puppeteerInstance = null, bundleFn = bundle, selectCompositionFn = selectComposition, renderMediaFn = renderMedia,
  hardwareProbe = probeHardwareEncoder,
} = {}) {
  if (!object(item) || item.kind !== "remotion-sidecar" || !item.licenseVerified || !HASH.test(String(item.itemHash || ""))) throw Object.assign(new Error("a hash-bound, licence-verified Remotion item is required"), {code: "REMOTION_ITEM_INVALID"});
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) throw new TypeError("Remotion episode output canvas is invalid");
  const boundProps = resolveRemotionInputProps(item, props);
  if (collectStrings(boundProps).some(value => placeHolderPattern.test(value))) throw Object.assign(new Error("bound Remotion props contain a residual placeholder"), {code: "REMOTION_PLACEHOLDER_PRESENT"});
  // Same pinned, installed browser the HyperFrames renderer resolves; never a Remotion auto-download.
  let managedBrowser = null; try { managedBrowser = resolveHyperframesBinaries(process.env).browserPath || null; } catch { managedBrowser = null; }
  const executable = browserExecutable || process.env.HYPERFRAMES_BROWSER_PATH || managedBrowser;
  if (!executable) throw Object.assign(new Error("an explicit installed browserExecutable is required; browser auto-download is disabled"), {code: "REMOTION_BROWSER_UNAVAILABLE"});
  const binaries = resolveHyperframesBinaries(executable ? {...process.env, HYPERFRAMES_BROWSER_PATH: executable} : process.env);
  const args = hyperframesBrowserLaunchArgs();
  const target = validateRenderOptions({browserExecutable: executable, chromiumArgs: args, outputPath, root});
  const bundleResult = await bundleOnce({root, item, bundleFn});
  const inputProps = boundProps;
  let selected;
  try {
    selected = await selectCompositionFn({serveUrl: bundleResult.serveUrl, id: String(item.compositionId || item.id), inputProps, browserExecutable: executable,
      ...(puppeteerInstance ? {puppeteerInstance} : {}), chromiumOptions: {args}, timeoutInMilliseconds: 30000});
  } catch (error) {
    const message = String(error?.message || error);
    if (error?.name === "ZodError" || /zod|invalid_type|expected .* received|too_small|too_big|unrecognized_keys/i.test(message)) {
      throw Object.assign(new Error("Remotion composition schema rejected inputProps"), {code: "REMOTION_PROPS_INVALID", cause: error});
    }
    throw Object.assign(new Error(`Remotion composition selection failed: ${message.slice(0, 240)}`), {code: "REMOTION_SELECTION_FAILED", cause: error});
  }
  // Remotion 4 retains Composition.schema for Studio controls, but its SSR selector only checks that props are objects.
  // Run the intake-bound Zod shape from that composition schema so bad input fails before renderMedia.
  assertCompositionPropsSchema(item, inputProps);
  if (!selected || selected.id !== String(item.compositionId || item.id)) throw new Error("Remotion selectComposition returned a different composition id");
  const selectedMetadata = {width: selected.width, height: selected.height, fps: selected.fps, durationInFrames: selected.durationInFrames};
  if (![selectedMetadata.width, selectedMetadata.height, selectedMetadata.fps, selectedMetadata.durationInFrames].every(Number.isFinite)
    || selectedMetadata.width < 1 || selectedMetadata.height < 1 || selectedMetadata.fps <= 0 || selectedMetadata.durationInFrames < 1) {
    throw Object.assign(new Error("selected Remotion composition has invalid calculated metadata"), {code: "REMOTION_COMPOSITION_METADATA_INVALID"});
  }
  const encoder = hardwareProbe(binaries.ffmpegPath);
  const hardwareAcceleration = encoder?.available === true ? "if-possible" : "disable";
  fs.rmSync(target, {force: true});
  const scale = Math.min(width / selectedMetadata.width, height / selectedMetadata.height);
  const renderOptions = {
    composition: selected,
    serveUrl: bundleResult.serveUrl,
    codec: "h264",
    outputLocation: target,
    inputProps,
    browserExecutable: executable,
    ...(puppeteerInstance ? {puppeteerInstance} : {}),
    chromiumOptions: {args},
    hardwareAcceleration,
    crf: encoder?.available === true ? null : 18,
    pixelFormat: "yuv420p",
    logLevel: "error",
    timeoutInMilliseconds: 30000,
  };
  if (Number.isFinite(scale) && Math.abs(scale - 1) > 0.000001) renderOptions.scale = scale;
  await renderMediaFn(renderOptions);
  if (!fs.existsSync(target) || fs.statSync(target).size < 256) throw Object.assign(new Error("Remotion render output is missing or too small"), {code: "REMOTION_OUTPUT_INVALID"});
  return {
    status: "rendered",
    outputPath: path.relative(root, target).replaceAll("\\", "/"),
    sha256: sha256(fs.readFileSync(target)),
    bytes: fs.statSync(target).size,
    itemHash: item.itemHash,
    propsHash: sha256(JSON.stringify(boundProps)),
    inputProps: boundProps,
    selectedMetadata,
    schemaSource: item.schemaSource || item.compositionSource?.schemaSource || "registered-composition",
    compositionId: selected.id,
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
    // Official quality bar F3/N5: the item must render its subject somewhere in its duration (a light leak is empty at its edges).
    nonBlank: samples.some(row => row.nonBlank), nonBlankSamples: samples.filter(row => row.nonBlank).length, frameSheet: path.relative(root, frameSheetPath).replaceAll("\\", "/"), frameSheetSha256: sha256(fs.readFileSync(frameSheetPath))};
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
