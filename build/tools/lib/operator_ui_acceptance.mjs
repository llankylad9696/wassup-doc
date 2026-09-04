import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import puppeteer from "puppeteer-core";
import {createOperatorUiServer} from "./operator_ui.mjs";
import {evaluateOperatorRealAcceptance, OPERATOR_REAL_CHANNEL, OPERATOR_REAL_EPISODE} from "./operator_control.mjs";
import {
  OPERATOR_UI_HEADLESS_ACCEPTANCE_PROTOCOL,
  currentOperatorUiGitHead,
  recordOperatorUiAdoption,
  validateOperatorUiAdoptionReceipt,
} from "./operator_ui_adoption.mjs";

const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const CHROME_NAMES = new Set(process.platform === "win32" ? ["chrome-headless-shell.exe"] : ["chrome-headless-shell"]);

function versionTuple(value) {
  const match = String(value).match(/(?:win64|linux64|mac[^\\/]*)-(\d+(?:\.\d+){1,4})/i);
  return (match?.[1] || "0").split(".").map(Number);
}
function compareVersionPath(a, b) {
  const aa = versionTuple(a), bb = versionTuple(b), size = Math.max(aa.length, bb.length);
  for (let i = 0; i < size; i++) { const diff = (bb[i] || 0) - (aa[i] || 0); if (diff) return diff; }
  return a.localeCompare(b);
}
function walkChrome(dir, out, depth = 0) {
  if (depth > 8 || !fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) walkChrome(target, out, depth + 1);
    else if (entry.isFile() && CHROME_NAMES.has(entry.name.toLowerCase())) out.push(target);
  }
}

export function resolveInstalledHyperframesChrome({home = os.homedir(), env = process.env} = {}) {
  const explicit = String(env.HYPERFRAMES_BROWSER_PATH || env.PRODUCER_HEADLESS_SHELL_PATH || "").trim();
  if (explicit && fs.existsSync(explicit) && fs.statSync(explicit).isFile()) return {path: path.resolve(explicit), source: "hyperframes-env"};
  const root = path.join(home, ".cache", "hyperframes", "chrome");
  const candidates = [];
  walkChrome(root, candidates);
  candidates.sort(compareVersionPath);
  if (!candidates.length) throw new Error(`operator UI acceptance requires an already-installed HyperFrames chrome-headless-shell under ${root}; no download/network fallback is allowed`);
  return {path: path.resolve(candidates[0]), source: "hyperframes-cache"};
}

async function text(page, selector) { return page.$eval(selector, node => node.textContent || ""); }

export async function runOperatorUiHeadlessAcceptance({
  root = process.cwd(),
  browserExecutable = null,
  browserDriver = puppeteer,
  serverFactory = createOperatorUiServer,
  receiptValidator = validateOperatorUiAdoptionReceipt,
  adoptionRecorder = null,
  realAcceptanceEvaluator = evaluateOperatorRealAcceptance,
} = {}) {
  const head = currentOperatorUiGitHead(root);
  if (!head) throw new Error("operator UI acceptance requires a current Git HEAD");
  const prerequisite = realAcceptanceEvaluator({root});
  if (prerequisite?.eligible !== true || prerequisite?.episode !== OPERATOR_REAL_EPISODE || prerequisite?.channel !== OPERATOR_REAL_CHANNEL || !prerequisite?.passed) {
    throw new Error(`operator UI acceptance requires completed ${OPERATOR_REAL_CHANNEL} ${OPERATOR_REAL_EPISODE} proof on the exact current protected engine before browser acceptance`);
  }
  const resolved = browserExecutable ? {path: path.resolve(browserExecutable), source: "explicit-test"} : resolveInstalledHyperframesChrome();
  if (!fs.existsSync(resolved.path) || !fs.statSync(resolved.path).isFile()) throw new Error("operator UI acceptance browser executable is missing");
  const browserExecutableSha256 = sha(fs.readFileSync(resolved.path));
  let armedAcceptance = null;
  const recorder = adoptionRecorder || (args => {
    if (!armedAcceptance) throw new Error("operator UI acceptance control is not armed until canonical browser checks pass");
    return recordOperatorUiAdoption({...args, headlessAcceptance: armedAcceptance, realAcceptanceEvaluator});
  });
  const runtime = serverFactory({root, host: "127.0.0.1", port: 0, adoptionRecorder: recorder, adoptionEnabled: true});
  let browser = null;
  try {
    const listening = await runtime.listen();
    const origin = new URL(listening.url).origin;
    browser = await browserDriver.launch({
      executablePath: resolved.path,
      headless: true,
      args: ["--no-first-run", "--disable-background-networking", "--disable-default-apps", "--disable-extensions", "--disable-sync"],
    });
    const browserVersion = await browser.version();
    const page = await browser.newPage();
    await page.setRequestInterception(true);
    page.on("request", request => {
      const url = request.url();
      if (url.startsWith(origin) || url === "about:blank" || url.startsWith("data:")) request.continue();
      else request.abort();
    });

    const firstStateResponsePromise = page.waitForResponse(response => response.url() === `${origin}/api/state` && response.status() === 200);
    await page.goto(listening.url, {waitUntil: "domcontentloaded", timeout: 30000});
    const firstStateResponse = await firstStateResponsePromise;
    const firstState = await firstStateResponse.json();
    await page.waitForFunction(expected => document.body.dataset.snapshotSha256 === expected, {}, firstState.snapshot.snapshotSha256);

    const headings = await page.$$eval("h2", nodes => nodes.map(node => (node.textContent || "").trim()));
    for (const required of ["Goal", "ProfilePack / channel context", "Performance learning", "Canonical jobs", "Blockers"]) {
      if (!headings.includes(required)) throw new Error(`operator UI acceptance missing rendered section: ${required}`);
    }
    const goalText = await text(page, "#goal");
    if (!goalText.includes(firstState.goal.status) || !goalText.includes(firstState.goal.firstUnmet || "none")) throw new Error("operator UI Goal rendering does not match /api/state");
    const profileText = await text(page, "#profile");
    if (!profileText.includes(firstState.profilePack?.realCanary?.status || "NOT_YET_PROVEN")) throw new Error("operator UI ProfilePack rendering does not match /api/state");
    const performanceText = await text(page, "#performance");
    if (!performanceText.includes(firstState.performanceLearning?.status || "NO_EVIDENCE")) throw new Error("operator UI Performance rendering does not match /api/state");
    const jobRows = await page.$$eval("#jobs tbody tr", nodes => nodes.length);
    if (jobRows !== (firstState.snapshot.jobs || []).length) throw new Error("operator UI Jobs rendering does not match /api/state");
    const blockerRows = await page.$$eval("#blockers li", nodes => nodes.map(node => node.textContent || ""));
    if (blockerRows.length !== (firstState.goal.blockers || []).length || (firstState.goal.blockers || []).some(row => !blockerRows.some(textValue => textValue.includes(row.id)))) throw new Error("operator UI Blockers rendering does not match /api/state");
    const runOnceDisabled = await page.$eval("#runOnce", button => button.disabled === true);
    if (runOnceDisabled !== (firstState.actions?.enabled !== true)) throw new Error("operator UI run-once enabled state does not match canonical guarded actions");

    const refreshResponsePromise = page.waitForResponse(response => response.url() === `${origin}/api/state` && response.status() === 200);
    await page.click("#refresh");
    const refreshResponse = await refreshResponsePromise;
    const refreshedState = await refreshResponse.json();
    await page.waitForFunction(expected => document.body.dataset.snapshotSha256 === expected, {}, refreshedState.snapshot.snapshotSha256);

    armedAcceptance = {
      protocol: OPERATOR_UI_HEADLESS_ACCEPTANCE_PROTOCOL,
      renderedCanonicalSections: true,
      refreshRoundTrip: true,
      adoptionHttpRoundTrip: true,
      runOnceClicked: false,
      productionEligibleAtAcceptance: true,
      browserExecutableSha256,
      browserVersion,
      browserSource: resolved.source,
    };

    const adoptionResponsePromise = page.waitForResponse(response => response.url() === `${origin}/api/adopt`);
    await page.click("#adopt");
    const adoptionResponse = await adoptionResponsePromise;
    if (adoptionResponse.status() !== 200) throw new Error(`operator UI adoption endpoint returned HTTP ${adoptionResponse.status()}`);
    const adoptionPayload = await adoptionResponse.json();
    if (adoptionPayload?.ok !== true || !adoptionPayload.receipt) throw new Error("operator UI adoption endpoint did not return a receipt through the page HTTP path");
    const checked = receiptValidator({root, receipt: adoptionPayload.receipt, head, realAcceptanceEvaluator});
    if (!checked.ok) throw new Error(`operator UI headless acceptance receipt failed validation: ${checked.failures.join("; ")}`);
    return {
      schemaVersion: 1,
      status: "PASS",
      gitHead: head,
      browser: {source: resolved.source, version: browserVersion, executableSha256: browserExecutableSha256},
      renderedSections: ["Goal", "ProfilePack", "Performance", "Jobs", "Blockers"],
      refreshRoundTrip: true,
      adoptionHttpRoundTrip: true,
      runOnceClicked: false,
      productionEligibleAtAcceptance: armedAcceptance.productionEligibleAtAcceptance,
      receipt: checked.receipt,
      truthBoundary: "Deterministic headless-browser UI acceptance only. This does not make the operator UI or engine production-proven.",
    };
  } finally {
    if (browser) await browser.close().catch(() => {});
    await runtime.close().catch(() => {});
  }
}
