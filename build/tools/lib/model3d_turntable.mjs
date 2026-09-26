import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { once } from "node:events";
import sharp from "sharp";
import { hyperframesBrowserLaunchArgs, resolveHyperframesBinaries } from "./hyperframes_binaries.mjs";
import {renameWithRetry} from "./files.mjs";

const ROOT = path.resolve(process.cwd());
const MAX_TRIANGLES = 300_000;
const MAX_TEXTURE_DIMENSION = 2048;

export const CONTACT_SHEET_DEFAULTS = Object.freeze({
  angles: 8,
  columns: 4,
  tileWidth: 512,
  tileHeight: 512,
  timeoutMs: 30_000,
});

function typedError(code, message, details = {}) {
  const error = new Error(message);
  error.code = code;
  Object.assign(error, details);
  return error;
}

/** Resolve only HyperFrames' pinned browser (or its explicit env override), never system Chrome. */
export function resolveTurntableBrowser() {
  try {
    const { browserPath } = resolveHyperframesBinaries();
    return { executablePath: browserPath, source: process.env.HYPERFRAMES_BROWSER_PATH ? "env" : "hyperframes-cache" };
  } catch {
    return null;
  }
}

function assertProjectFile(file, root) {
  const absolute = path.resolve(file);
  const base = path.resolve(root);
  if (absolute === base || !absolute.startsWith(`${base}${path.sep}`)) {
    throw typedError("MODEL3D_PATH_OUTSIDE_PROJECT", `model3d file is outside the project root: ${file}`);
  }
  if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) {
    throw typedError("MODEL3D_SOURCE_MISSING", `model3d source is missing: ${file}`);
  }
  if (!/\.(?:gltf|glb)$/i.test(absolute)) {
    throw typedError("MODEL3D_UNSUPPORTED_FORMAT", `turntable review requires a glTF or GLB model: ${file}`);
  }
  return absolute;
}

function contentType(file) {
  const extension = path.extname(file).toLowerCase();
  return {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".json": "application/json",
    ".glb": "model/gltf-binary",
    ".gltf": "model/gltf+json",
    ".bin": "application/octet-stream",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".hdr": "image/vnd.radiance",
  }[extension] || "application/octet-stream";
}

function urlPathForFile(file, root) {
  const relative = path.relative(path.resolve(root), path.resolve(file));
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) throw typedError("MODEL3D_PATH_OUTSIDE_PROJECT", `file is outside the project root: ${file}`);
  return `/${relative.split(path.sep).map(encodeURIComponent).join("/")}`;
}

async function startStaticServer({ root, html }) {
  const base = path.resolve(root);
  const server = http.createServer((request, response) => {
    try {
      const requestPath = decodeURIComponent(new URL(request.url || "/", "http://127.0.0.1").pathname);
      if (requestPath === "/__w18_2_contact_sheet.html") {
        response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(html);
        return;
      }
      const file = path.resolve(base, `.${requestPath}`);
      if (file === base || !file.startsWith(`${base}${path.sep}`)) {
        response.writeHead(403).end("forbidden");
        return;
      }
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
        response.writeHead(404).end("not found");
        return;
      }
      response.writeHead(200, { "Content-Type": contentType(file), "Cache-Control": "no-store" });
      fs.createReadStream(file).pipe(response);
    } catch (error) {
      response.writeHead(error?.code === "URIError" ? 400 : 500).end(String(error?.message || error));
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  return { server, url: `http://127.0.0.1:${address.port}/__w18_2_contact_sheet.html` };
}

function sceneHtml({ modelUrl, width, height, angles, columns, tileWidth, tileHeight, downscaleTextures }) {
  const safeJson = value => JSON.stringify(value).replaceAll("<", "\\u003c");
  const rows = Math.ceil(angles / columns);
  const threeUrl = "/node_modules/three/build/three.module.js";
  const addonUrl = "/node_modules/three/examples/jsm/";
  return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden;background:#121820}canvas{display:block;width:${width}px;height:${height}px}</style></head><body>
<script type="importmap">{"imports":{"three":${safeJson(threeUrl)},"three/addons/":${safeJson(addonUrl)}}}</script>
<canvas id="contact" width="${width}" height="${height}"></canvas>
<script type="module">
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
const MODEL_URL=${safeJson(modelUrl)};
const CONFIG=${safeJson({ width, height, angles, columns, rows, tileWidth, tileHeight, downscaleTextures })};
const CAP_TRIANGLES=${MAX_TRIANGLES};
const CAP_TEXTURE=${MAX_TEXTURE_DIMENSION};
const state=window.__w18Contact={ready:false,error:null,triangles:0,maxTextureDimension:0};
const fail=(code,message)=>{state.error={code,message};};
const canvas=document.querySelector('#contact');
const renderer=new THREE.WebGLRenderer({canvas,antialias:true,preserveDrawingBuffer:true});
renderer.setPixelRatio(1); renderer.setSize(CONFIG.width,CONFIG.height,false); renderer.setScissorTest(true); renderer.autoClear=false;
renderer.outputColorSpace=THREE.SRGBColorSpace;
const scene=new THREE.Scene(); scene.background=new THREE.Color(0x121820);
scene.add(new THREE.HemisphereLight(0xf6f2e9,0x17212a,1.5));
const key=new THREE.DirectionalLight(0xffffff,2.4); key.position.set(3,5,4); scene.add(key);
const fill=new THREE.DirectionalLight(0xa8c6e8,.8); fill.position.set(-4,2,1); scene.add(fill);
const camera=new THREE.PerspectiveCamera(32,CONFIG.tileWidth/CONFIG.tileHeight,.01,1000);
const root=new THREE.Group(); scene.add(root);
const capError=(code,message)=>{const e=new Error(message);e.code=code;return e;};
const inspect=object=>{let triangles=0,maxTextureDimension=0;object.traverse(node=>{if(!node.isMesh||!node.geometry)return;const index=node.geometry.getIndex?.();const position=node.geometry.getAttribute?.('position');triangles+=Math.floor((index?index.count:(position?.count||0))/3);for(const material of (Array.isArray(node.material)?node.material:[node.material]))for(const value of Object.values(material||{})){if(!value?.isTexture)continue;const image=value.image;const w=Number(image?.naturalWidth||image?.videoWidth||image?.width||0),h=Number(image?.naturalHeight||image?.videoHeight||image?.height||0);maxTextureDimension=Math.max(maxTextureDimension,w,h);if(Math.max(w,h)>CAP_TEXTURE&&CONFIG.downscaleTextures!==true)throw capError('MODEL3D_TEXTURE_CAP_EXCEEDED','MODEL3D_TEXTURE_CAP_EXCEEDED: texture exceeds 2048px');if(Math.max(w,h)>CAP_TEXTURE&&CONFIG.downscaleTextures===true){const scale=CAP_TEXTURE/Math.max(w,h),target=document.createElement('canvas');target.width=Math.max(1,Math.round(w*scale));target.height=Math.max(1,Math.round(h*scale));const context=target.getContext('2d');if(!context)throw capError('MODEL3D_TEXTURE_DOWNSCALE_FAILED','MODEL3D_TEXTURE_DOWNSCALE_FAILED: 2D canvas unavailable');context.drawImage(image,0,0,target.width,target.height);value.image=target;value.needsUpdate=true;maxTextureDimension=CAP_TEXTURE;}}});if(triangles>CAP_TRIANGLES)throw capError('MODEL3D_TRIANGLE_CAP_EXCEEDED','MODEL3D_TRIANGLE_CAP_EXCEEDED: model exceeds 300000 triangles');return{triangles,maxTextureDimension};};
const loader=new GLTFLoader();
 loader.load(MODEL_URL,gltf=>{try{root.add(gltf.scene);root.traverse(node=>{if(node.isMesh&&!node.material)node.material=new THREE.MeshStandardMaterial({color:0xd9e2ea,roughness:.58,metalness:.08,side:THREE.DoubleSide});});const stats=inspect(root);const box=new THREE.Box3().setFromObject(root),center=box.getCenter(new THREE.Vector3()),sphere=box.getBoundingSphere(new THREE.Sphere()),radius=Math.max(sphere.radius,.001),margin=.1,projectedRadius=1-margin*2,verticalFov=THREE.MathUtils.degToRad(camera.fov),distance=radius*Math.sqrt(1+1/(projectedRadius*Math.tan(verticalFov/2))**2)*1.06;root.position.sub(center);state.triangles=stats.triangles;state.maxTextureDimension=stats.maxTextureDimension;renderer.setViewport(0,0,CONFIG.width,CONFIG.height);renderer.setScissor(0,0,CONFIG.width,CONFIG.height);renderer.clear(true,true,true);for(let i=0;i<CONFIG.angles;i++){const col=i%CONFIG.columns,row=Math.floor(i/CONFIG.columns),angle=(i/CONFIG.angles)*Math.PI*2,elevation=.2;camera.aspect=CONFIG.tileWidth/CONFIG.tileHeight;camera.position.set(Math.sin(angle)*Math.cos(elevation)*distance,Math.sin(elevation)*distance,Math.cos(angle)*Math.cos(elevation)*distance);camera.lookAt(0,0,0);renderer.setViewport(col*CONFIG.tileWidth,row*CONFIG.tileHeight,CONFIG.tileWidth,CONFIG.tileHeight);renderer.setScissor(col*CONFIG.tileWidth,row*CONFIG.tileHeight,CONFIG.tileWidth,CONFIG.tileHeight);renderer.render(scene,camera);}state.ready=true;}catch(error){fail(String(error?.code||'MODEL3D_CONTACT_RENDER_FAILED'),String(error?.message||error));}},undefined,error=>fail('MODEL3D_LOAD_FAILED',String(error?.message||error)));
</script></body></html>`;
}

/** Render a deterministic N-angle PNG contact sheet for independent model review. */
export async function renderTurntableContactSheet({
  modelFile,
  outputFile,
  root = ROOT,
  angles = CONTACT_SHEET_DEFAULTS.angles,
  columns = CONTACT_SHEET_DEFAULTS.columns,
  tileWidth = CONTACT_SHEET_DEFAULTS.tileWidth,
  tileHeight = CONTACT_SHEET_DEFAULTS.tileHeight,
  timeoutMs = CONTACT_SHEET_DEFAULTS.timeoutMs,
  downscaleTextures = false,
} = {}) {
  const source = assertProjectFile(modelFile, root);
  if (!outputFile) throw typedError("MODEL3D_OUTPUT_MISSING", "turntable contact-sheet outputFile is required");
  const count = Number(angles);
  const cols = Number(columns);
  const tileW = Number(tileWidth);
  const tileH = Number(tileHeight);
  if (![count, cols, tileW, tileH].every(Number.isInteger) || count < 1 || count > 16 || cols < 1 || cols > count || tileW < 64 || tileH < 64) {
    throw typedError("MODEL3D_CONTACT_OPTIONS_INVALID", "angles, columns and tile dimensions are outside the bounded contact-sheet limits");
  }
  const width = cols * tileW;
  const height = Math.ceil(count / cols) * tileH;
  const browser = resolveTurntableBrowser();
  if (!browser) throw typedError("MODEL3D_CHROME_UNAVAILABLE", "the pinned HyperFrames browser executable is unavailable for model3d contact-sheet review");
  const html = sceneHtml({ modelUrl: urlPathForFile(source, root), width, height, angles: count, columns: cols, tileWidth: tileW, tileHeight: tileH, downscaleTextures: downscaleTextures === true });
  const serverState = await startStaticServer({ root, html });
  const target = path.resolve(outputFile);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temporary = `${target}.tmp-${process.pid}`;
  let browserInstance;
  let phase = "launch";
  try {
    const puppeteer = (await import("puppeteer-core")).default;
    browserInstance = await puppeteer.launch({
      executablePath: browser.executablePath,
      headless: true,
      dumpio: process.env.HYPERFRAMES_BROWSER_DUMPIO === "1",
      args: hyperframesBrowserLaunchArgs(process.platform === "linux" ? ["--no-sandbox", "--disable-setuid-sandbox"] : []),
    });
    phase = "new-page";
    const page = await browserInstance.newPage();
    const pageErrors = [];
    const failedRequests = [];
    let rejectPageFailure;
    const pageFailure = new Promise((_, reject) => { rejectPageFailure = reject; });
    page.on("pageerror", error => {
      const message = String(error?.message || error);
      pageErrors.push(message);
      rejectPageFailure(typedError("MODEL3D_CONTACT_PAGE_FAILED", message));
    });
    page.on("error", error => {
      const message = `page crashed: ${String(error?.message || error)}`;
      pageErrors.push(message);
      rejectPageFailure(typedError("MODEL3D_CONTACT_PAGE_FAILED", message));
    });
    page.on("requestfailed", request => {
      failedRequests.push(`${request.url()}: ${request.failure()?.errorText || "request failed"}`);
    });
    phase = "viewport";
    await page.setViewport({ width, height, deviceScaleFactor: 1 });
    phase = "navigation";
    phase = "readiness";
    try {
      await Promise.race([
        page.goto(serverState.url, { waitUntil: "domcontentloaded", timeout: timeoutMs }),
        pageFailure,
      ]);
    } catch (error) {
      if (error?.code) throw error;
      throw typedError("MODEL3D_CONTACT_NAVIGATION_TIMEOUT", `model3d contact page did not load: ${JSON.stringify({ pageErrors, failedRequests, cause: String(error?.message || error) })}`);
    }
    let contactReady = false;
    let readinessError = null;
    const readinessDeadline = Date.now() + timeoutMs;
    while (!contactReady && Date.now() < readinessDeadline && !page.isClosed()) {
      try {
        contactReady = await page.evaluate(() => Boolean(window.__w18Contact?.ready || window.__w18Contact?.error));
      } catch (error) {
        readinessError = error;
      }
      if (!contactReady) await new Promise(resolve => setTimeout(resolve, 50));
    }
    if (!contactReady) {
      throw typedError("MODEL3D_CONTACT_TIMEOUT", `model3d contact sheet did not become ready: ${JSON.stringify({ pageErrors, failedRequests, pageClosed: page.isClosed(), browserConnected: browserInstance.connected, cause: String(readinessError?.message || readinessError || "deadline exceeded") })}`);
    }
    phase = "state";
    const state = await page.evaluate(() => window.__w18Contact);
    if (!state?.ready) throw typedError(state?.error?.code || "MODEL3D_CONTACT_RENDER_FAILED", state?.error?.message || "model3d contact-sheet render failed");
    phase = "screenshot";
    await page.screenshot({ path: temporary, type: "png" });
    const metadata = await sharp(temporary).metadata();
    if (metadata.width !== width || metadata.height !== height) throw typedError("MODEL3D_CONTACT_DIMENSIONS_INVALID", `contact sheet dimensions ${metadata.width}x${metadata.height} do not match ${width}x${height}`);
    fs.rmSync(target, { force: true });
    renameWithRetry(temporary, target, {removeSourceOnFailure: true});
    return { file: target, width, height, angles: count, columns: cols, triangles: state.triangles, maxTextureDimension: state.maxTextureDimension, browser: browser.source };
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    if (error?.code) throw error;
    throw typedError("MODEL3D_CONTACT_RENDER_FAILED", `${phase}: ${String(error?.message || error)}`, { cause: error, phase });
  } finally {
    await browserInstance?.close().catch(() => {});
    serverState.server.close();
  }
}
