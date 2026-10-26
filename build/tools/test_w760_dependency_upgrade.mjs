#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { HYPERFRAMES_VERSION } from "./lib/hyperframes_version.mjs";
import { createNetworkIsolatedHyperFramesCli, resolveHyperFramesPackageRoot } from "./lib/hyperframes_render_wrapper.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const packageJson = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
assert.equal(HYPERFRAMES_VERSION, packageJson.devDependencies?.hyperframes || packageJson.dependencies?.hyperframes, "version constant must come from package.json");
const preshipSource = fs.readFileSync(path.join(ROOT, "plan/tools/preship_check.sh"), "utf8");
assert.match(preshipSource, /devDependencies\?\.hyperframes\s*\|\|\s*manifest\.dependencies\?\.hyperframes/, "preship must read the current package.json HyperFrames pin");
assert.doesNotMatch(preshipSource, /0\.8\.67/, "preship must not keep the retired HyperFrames version");

const remotionPackages = [
  "remotion", "@remotion/renderer", "@remotion/bundler", "@remotion/cli", "@remotion/captions", "@remotion/transitions",
  "@remotion/three", "@remotion/lottie", "@remotion/paths", "@remotion/shapes", "@remotion/rough-notation", "@remotion/noise",
  "@remotion/motion-blur", "@remotion/light-leaks", "@remotion/layout-utils", "@remotion/animation-utils", "@remotion/google-fonts",
  "@remotion/fonts", "@remotion/media-utils", "@remotion/media-parser", "@remotion/gsap", "@remotion/gif", "@remotion/zod-types",
  "@remotion/video-matting", "@remotion/sfx", "@remotion/licensing",
];
for (const name of remotionPackages) assert.equal(packageJson.dependencies?.[name], "4.0.538", `${name} must share the aligned Remotion version`);
for (const name of ["@remotion/lambda", "@remotion/cloudrun", "@remotion/vercel"]) assert.equal(packageJson.dependencies?.[name], undefined, `${name} is a deploy package and must stay absent`);
assert.equal(packageJson.dependencies?.zod, "4.6.7", "Zod must meet the current Remotion v4 requirement");
for (const [name, version] of Object.entries({
  "puppeteer-core": "25.16.0", undici: "8.12.3", "maplibre-gl": "6.15.0", react: "19.3.1", "react-dom": "19.3.1",
  "@react-three/fiber": "9.8.2", gsap: "3.15.0", "lottie-web": "5.13.0", "@huggingface/transformers": "4.2.0",
})) assert.equal(packageJson.dependencies?.[name], version, `${name} must match the qualified dependency set`);

const packageRoot = resolveHyperFramesPackageRoot(ROOT);
const installed = JSON.parse(fs.readFileSync(path.join(packageRoot, "package.json"), "utf8"));
assert.equal(installed.version, HYPERFRAMES_VERSION, "installed HyperFrames must match the package.json pin");
const isolated = createNetworkIsolatedHyperFramesCli(ROOT);
assert.ok(fs.existsSync(isolated.cli), "isolated HyperFrames bin must exist");
assert.match(isolated.isolation, /network-denial/);

function jsFiles(directory) {
  return fs.readdirSync(directory, {withFileTypes: true}).flatMap(entry => {
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? jsFiles(file) : entry.isFile() && entry.name.endsWith(".js") ? [file] : [];
  });
}
const isolatedDist = path.join(path.dirname(path.dirname(isolated.cli)), "dist");
const isolatedSources = jsFiles(isolatedDist).map(file => fs.readFileSync(file, "utf8"));
assert.equal(isolatedSources.reduce((sum, source) => sum + (source.match(/--host-resolver-rules=MAP/g) || []).length, 0), 2, "both browser launch paths must have network isolation applied");
for (const flag of ["--proxy-server=http://127.0.0.1:9", "--proxy-bypass-list=localhost;127.0.0.1;[::1]", "--disable-background-networking", "--disable-webrtc"]) {
  assert.equal(isolatedSources.reduce((sum, source) => sum + source.split(flag).length - 1, 0), 2, `${flag} must be present on both browser launch paths`);
}
const producer = createNetworkIsolatedHyperFramesCli(ROOT, {producerServer: true});
assert.ok(fs.existsSync(producer.server), "new CLI producer entry must be adapted");
assert.match(fs.readFileSync(producer.server, "utf8"), /isPublicServerEntry/);

const wrapperSource = fs.readFileSync(path.join(ROOT, "build/tools/lib/hyperframes_render_wrapper.mjs"), "utf8");
const renderStart = wrapperSource.indexOf("export function renderHyperFramesGpu");
const renderSource = wrapperSource.slice(renderStart);
assert.ok(renderStart >= 0);
assert.ok(renderSource.indexOf("runHyperFramesCheck(projectRoot, composition") < renderSource.indexOf("spawnSync(process.execPath, args"), "check must finish before the render spawn");
assert.match(renderSource, /"--gpu"/i, "the shared render wrapper must enforce --gpu");
assert.match(renderSource, /PRODUCER_EXPERIMENTAL_FAST_CAPTURE:\s*"false"/, "fast capture must be disabled for deterministic output");
assert.match(wrapperSource, /gpu: true/, "pooled producer render requests must enforce GPU mode");
assert.match(wrapperSource, /PRODUCER_FORCE_SCREENSHOT:\s*"true"/, "pooled producer renders must use deterministic screenshot capture");
assert.match(wrapperSource, /PRODUCER_EXPERIMENTAL_FAST_CAPTURE:\s*"false"/, "pooled producer renders must disable experimental fast capture");

const trackedAnnotation = fs.readFileSync(path.join(ROOT, "build/treatments/tracked-annotation.mjs"), "utf8");
assert.match(trackedAnnotation, /video\.load\(\)/, "tracked video readiness must trigger metadata loading for the upgraded renderer");

const mockRoot = path.join(ROOT, ".tmp", "w760-isolation-anchor-negative");
const mockPackage = path.join(mockRoot, "node_modules", "hyperframes");
fs.mkdirSync(path.join(mockPackage, "dist"), {recursive: true});
fs.mkdirSync(path.join(mockPackage, "bin"), {recursive: true});
fs.writeFileSync(path.join(mockPackage, "package.json"), JSON.stringify({version: HYPERFRAMES_VERSION, bin: {hyperframes: "bin/hyperframes.mjs"}}));
fs.writeFileSync(path.join(mockPackage, "bin", "hyperframes.mjs"), "// negative anchor fixture\n");
fs.writeFileSync(path.join(mockPackage, "dist", "cli.js"), "// new but unsupported layout\n");
const priorOverride = process.env.W760_HYPERFRAMES_PACKAGE_ROOT;
try {
  process.env.W760_HYPERFRAMES_PACKAGE_ROOT = mockPackage;
  assert.throws(() => createNetworkIsolatedHyperFramesCli(ROOT), /two supported browser-launch isolation anchors, found 0/, "unknown CLI layout must fail closed");
} finally {
  if (priorOverride === undefined) delete process.env.W760_HYPERFRAMES_PACKAGE_ROOT;
  else process.env.W760_HYPERFRAMES_PACKAGE_ROOT = priorOverride;
}

console.log(`test_w760_dependency_upgrade: PASS (HyperFrames ${HYPERFRAMES_VERSION}; ${remotionPackages.length} Remotion packages aligned; isolation and GPU invariants verified)`);
