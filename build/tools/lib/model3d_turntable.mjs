import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import sharp from "sharp";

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

function walkForBrowser(directory, depth = 0) {
  if (!directory || depth > 5 || !fs.existsSync(directory)) return null;
  let entries;
  try { entries = fs.readdirSync(directory, { withFileTypes: true }); } catch { return null; }
  for (const entry of entries) {
    const candidate = path.join(directory, entry.name);
    if (entry.isFile() && /(?:chrome-headless-shell|chrome)\.exe$/i.test(entry.name)) return candidate;
    if (entry.isDirectory()) {
      const found = walkForBrowser(candidate, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

/** Resolve only already-installed browsers. This function never downloads or mutates caches. */
export function resolveTurntableBrowser({ home = os.homedir() } = {}) {
  const explicit = [process.env.HYPERFRAMES_BROWSER_PATH, process.env.PRODUCER_HEADLESS_SHELL_PATH]
    .map(value => String(value || "").trim())
    .find(value => value && fs.existsSync(value));
  if (explicit) return { executablePath: path.resolve(explicit), source: "env" };

  const managed = walkForBrowser(path.join(home, ".cache", "hyperframes", "chrome"));
  if (managed) return { executablePath: managed, source: "hyperframes-cache" };
  const puppeteerCache = walkForBrowser(path.join(home, ".cache", "puppeteer", "chrome-headless-shell"));
  if (puppeteerCache) return { executablePath: puppeteerCache, source: "puppeteer-cache" };

  const systemCandidates = process.platform === "win32"
    ? [
      process.env.PROGRAMFILES && path.join(process.env.PROGRAMFILES, "Google", "Chrome", "Application", "chrome.exe"),
      process.env["PROGRAMFILES(X86)"] && path.join(process.env["PROGRAMFILES(X86)"], "Google", "Chrome", "Application", "chrome.exe"),
    ]
    : process.platform === "darwin"
      ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
      : ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"];
  const system = systemCandidates.filter(Boolean).find(candidate => fs.existsSync(candidate));
  return system ? { executablePath: path.resolve(system), source: "system" } : null;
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
loader.load(MODEL_URL,gltf=>{try{root.add(gltf.scene);root.traverse(node=>{if(node.isMesh&&!node.material)node.material=new THREE.MeshStandardMaterial({color:0xd9e2ea,roughness:.58,metalness:.08,side:THREE.DoubleSide});});const stats=inspect(root);const box=new THREE.Box3().setFromObject(root),size=box.getSize(new THREE.Vector3()),center=box.getCenter(new THREE.Vector3()),radius=Math.max(size.x,size.y,size.z,.001)*.5;root.position.sub(center);state.triangles=stats.triangles;state.maxTextureDimension=stats.maxTextureDimension;renderer.setViewport(0,0,CONFIG.width,CONFIG.height);renderer.setScissor(0,0,CONFIG.width,CONFIG.height);renderer.clear(true,true,true);for(let i=0;i<CONFIG.angles;i++){const col=i%CONFIG.columns,row=Math.floor(i/CONFIG.columns),angle=(i/CONFIG.angles)*Math.PI*2,elevation=.2,distance=radius*4.6;camera.aspect=CONFIG.tileWidth/CONFIG.tileHeight;camera.position.set(Math.sin(angle)*Math.cos(elevation)*distance,Math.sin(elevation)*distance,Math.cos(angle)*Math.cos(elevation)*distance);camera.lookAt(0,0,0);renderer.setViewport(col*CONFIG.tileWidth,row*CONFIG.tileHeight,CONFIG.tileWidth,CONFIG.tileHeight);renderer.setScissor(col*CONFIG.tileWidth,row*CONFIG.tileHeight,CONFIG.tileWidth,CONFIG.tileHeight);renderer.render(scene,camera);}state.ready=true;}catch(error){fail(String(error?.code||'MODEL3D_CONTACT_RENDER_FAILED'),String(error?.message||error));}},undefined,error=>fail('MODEL3D_LOAD_FAILED',String(error?.message||error)));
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
  if (!browser) throw typedError("MODEL3D_CHROME_UNAVAILABLE", "no installed HyperFrames/system Chrome executable is available for model3d contact-sheet review");
  const html = sceneHtml({ modelUrl: urlPathForFile(source, root), width, height, angles: count, columns: cols, tileWidth: tileW, tileHeight: tileH, downscaleTextures: downscaleTextures === true });
  const serverState = await startStaticServer({ root, html });
  const target = path.resolve(outputFile);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temporary = `${target}.tmp-${process.pid}`;
  let browserInstance;
  try {
    const puppeteer = (await import("puppeteer-core")).default;
    browserInstance = await puppeteer.launch({
      executablePath: browser.executablePath,
      headless: true,
      args: ["--disable-dev-shm-usage", "--enable-webgl", "--ignore-gpu-blocklist", ...(process.platform === "linux" ? ["--no-sandbox", "--disable-setuid-sandbox"] : [])],
    });
    const page = await browserInstance.newPage();
    await page.setViewport({ width, height, deviceScaleFactor: 1 });
    await page.goto(serverState.url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
    await page.waitForFunction(() => Boolean(window.__w18Contact?.ready || window.__w18Contact?.error), { timeout: timeoutMs });
    const state = await page.evaluate(() => window.__w18Contact);
    if (!state?.ready) throw typedError(state?.error?.code || "MODEL3D_CONTACT_RENDER_FAILED", state?.error?.message || "model3d contact-sheet render failed");
    await page.screenshot({ path: temporary, type: "png" });
    const metadata = await sharp(temporary).metadata();
    if (metadata.width !== width || metadata.height !== height) throw typedError("MODEL3D_CONTACT_DIMENSIONS_INVALID", `contact sheet dimensions ${metadata.width}x${metadata.height} do not match ${width}x${height}`);
    fs.rmSync(target, { force: true });
    fs.renameSync(temporary, target);
    return { file: target, width, height, angles: count, columns: cols, triangles: state.triangles, maxTextureDimension: state.maxTextureDimension, browser: browser.source };
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    if (error?.code) throw error;
    throw typedError("MODEL3D_CONTACT_RENDER_FAILED", String(error?.message || error), { cause: error });
  } finally {
    await browserInstance?.close().catch(() => {});
    serverState.server.close();
  }
}
