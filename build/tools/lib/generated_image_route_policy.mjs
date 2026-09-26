import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {readJson} from "./files.mjs";

export const APPROVED_IMAGE_MODELS = Object.freeze(["gpt-image-2.5-flare", "gpt-image-2"]);
export const APPROVED_IMAGE_ROUTES = Object.freeze(["agent-space-api", "codex-in-house"]);
export const IMAGE_ROUTE_FAILURE_CODES = Object.freeze(["auth", "quota", "5xx", "timeout"]);
export const IMAGE_ROUTE_HEALTH_FILE = path.join("build", "runtime", "image_route_health.json");
export const IMAGE_ROUTE_HEALTH_TTL_MS = 30 * 60 * 1000;
const MODES = Object.freeze(["automatic", "declaredRun", "manual"]);
const APPROVED_MODEL_SET = new Set(APPROVED_IMAGE_MODELS);
const APPROVED_ROUTE_SET = new Set(APPROVED_IMAGE_ROUTES);

export class GeneratedImageRoutePolicyError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "GeneratedImageRoutePolicyError";
    this.code = code;
    this.details = details;
  }
}

const clean = value => String(value ?? "").trim();
const routeModes = route => MODES.filter(mode => route?.[mode] === true);

function routeModelErrors(route) {
  const models = Array.isArray(route?.models) ? route.models.map(clean) : [];
  return models.filter(model => !APPROVED_MODEL_SET.has(model));
}

function assertModelList(routeId, route) {
  const invalid = routeModelErrors(route);
  if (route?.enabled === true && (!Array.isArray(route.models) || !route.models.length || invalid.length)) {
    throw new GeneratedImageRoutePolicyError(
      "generated_image_model_policy_invalid",
      `${routeId} lists a model outside the approved image model set`,
      {route: routeId, models: route.models, invalidModels: invalid, approvedModels: [...APPROVED_IMAGE_MODELS]},
    );
  }
  if (route?.enabled === true && route.models.some(model => !clean(model))) {
    throw new GeneratedImageRoutePolicyError("generated_image_model_policy_invalid", `${routeId} contains an empty image model`, {route: routeId});
  }
}

export function validateGeneratedImageProfile(profile) {
  const routes = profile?.routes && typeof profile.routes === "object" ? profile.routes : null;
  if (!routes) throw new GeneratedImageRoutePolicyError("generated_image_route_policy_invalid", "generated image profile has no routes");
  const order = profile?.routeOrder;
  if (!Array.isArray(order) || JSON.stringify(order) !== JSON.stringify(APPROVED_IMAGE_ROUTES)) {
    throw new GeneratedImageRoutePolicyError("generated_image_route_policy_invalid", "routeOrder must be agent-space-api then codex-in-house", {routeOrder: order, expected: [...APPROVED_IMAGE_ROUTES]});
  }
  for (const routeId of APPROVED_IMAGE_ROUTES) {
    const route = routes[routeId];
    if (!route || typeof route !== "object") throw new GeneratedImageRoutePolicyError("generated_image_route_policy_invalid", `${routeId} must be declared`, {route: routeId});
    if (route.enabled !== true && route.enabled !== false) throw new GeneratedImageRoutePolicyError("generated_image_route_policy_invalid", `${routeId}.enabled must be boolean`, {route: routeId});
    assertModelList(routeId, route);
  }
  for (const [routeId, route] of Object.entries(routes)) {
    if (!APPROVED_ROUTE_SET.has(routeId)) {
      if (route?.enabled !== false || routeModes(route).length) {
        throw new GeneratedImageRoutePolicyError("generated_image_route_disabled", `non-approved image route ${routeId} is not fully disabled`, {route: routeId, modes: routeModes(route)});
      }
      continue;
    }
    assertModelList(routeId, route);
  }
  return {routeOrder: [...order], routes};
}

function readHealth(root, healthFile = IMAGE_ROUTE_HEALTH_FILE) {
  const file = path.resolve(root, healthFile);
  if (!fs.existsSync(file)) return {schemaVersion: 1, routes: {}};
  try {
    const value = readJson(file);
    return value && typeof value === "object" ? value : {schemaVersion: 1, routes: {}};
  } catch {
    return {schemaVersion: 1, routes: {}};
  }
}

function freshFailure(root, routeId, {now = Date.now(), ttlMs = IMAGE_ROUTE_HEALTH_TTL_MS, healthFile = IMAGE_ROUTE_HEALTH_FILE} = {}) {
  const failures = readHealth(root, healthFile).routes?.[routeId]?.failures;
  if (!Array.isArray(failures)) return null;
  return failures.slice().reverse().find(row => IMAGE_ROUTE_FAILURE_CODES.includes(row?.code) && Number.isFinite(Date.parse(row.at)) && now - Date.parse(row.at) < ttlMs) || null;
}

function executableExists(command) {
  const value = clean(command);
  if (!value) return false;
  if (path.isAbsolute(value) || value.includes(path.sep)) return fs.existsSync(value);
  const dirs = clean(process.env.PATH).split(path.delimiter).filter(Boolean);
  const extensions = process.platform === "win32" ? ["", ".cmd", ".exe", ".bat"] : [""];
  return dirs.some(dir => extensions.some(extension => fs.existsSync(path.join(dir, `${value}${extension}`))));
}

export function codexSubscriptionAvailable({env = process.env, homeDir = os.homedir()} = {}) {
  const configuredHome = clean(env.CODEX_HOME);
  const authFile = clean(env.CODEX_AUTH_FILE) || (configuredHome
    ? path.join(configuredHome, path.basename(configuredHome).toLowerCase() === ".codex" ? "auth.json" : ".codex", "auth.json")
    : path.join(homeDir, ".codex", "auth.json"));
  const cli = clean(env.CODEX_CLI_PATH) || "codex";
  return executableExists(cli) && fs.existsSync(authFile);
}

export function defaultImageRouteAvailability(routeId, {root = process.cwd(), env = process.env, now = Date.now(), ttlMs = IMAGE_ROUTE_HEALTH_TTL_MS, healthFile = IMAGE_ROUTE_HEALTH_FILE} = {}) {
  if (freshFailure(root, routeId, {now, ttlMs, healthFile})) return false;
  if (routeId === "agent-space-api") return Boolean(clean(env.AGENT_SPACE_API_KEY) && !/^PENDING$/i.test(clean(env.AGENT_SPACE_API_KEY)));
  if (routeId === "codex-in-house") return codexSubscriptionAvailable({env});
  return false;
}

function injectedAvailability(availability, routeId, route) {
  if (typeof availability === "function") return availability(routeId, route);
  if (availability instanceof Map) {
    if (!availability.has(routeId)) return true;
    const value = availability.get(routeId);
    return value && typeof value === "object" ? value.available === true : value === true;
  }
  if (availability && typeof availability === "object") {
    if (!Object.hasOwn(availability, routeId)) return true;
    const value = availability[routeId];
    return value && typeof value === "object" ? value.available === true : value === true;
  }
  return undefined;
}

export function imageRouteAvailability(profile, routeId, {availability, root = process.cwd(), env = process.env, now = Date.now(), ttlMs = IMAGE_ROUTE_HEALTH_TTL_MS, healthFile = IMAGE_ROUTE_HEALTH_FILE} = {}) {
  const injected = injectedAvailability(availability, routeId, profile?.routes?.[routeId]);
  return injected === undefined ? defaultImageRouteAvailability(routeId, {root, env, now, ttlMs, healthFile}) : Boolean(injected);
}

export function selectApprovedImageRoute(profile, {mode = "automatic", availability, root = process.cwd(), env = process.env, now = Date.now(), ttlMs = IMAGE_ROUTE_HEALTH_TTL_MS, healthFile = IMAGE_ROUTE_HEALTH_FILE} = {}) {
  const validated = validateGeneratedImageProfile(profile);
  if (!MODES.includes(mode)) throw new GeneratedImageRoutePolicyError("generated_image_mode_invalid", `unknown image route mode ${mode}`, {mode});
  const attempted = [];
  for (const routeId of validated.routeOrder) {
    const route = validated.routes[routeId];
    if (route.enabled !== true || route[mode] !== true) { attempted.push({route: routeId, available: false, reason: route.enabled === true ? "mode-disabled" : "route-disabled"}); continue; }
    const available = imageRouteAvailability(profile, routeId, {availability, root, env, now, ttlMs, healthFile});
    attempted.push({route: routeId, available, reason: available ? null : freshFailure(root, routeId, {now, ttlMs, healthFile})?.code || "unavailable"});
    if (available) return {id: routeId, route, models: [...route.models], attempted};
  }
  throw new GeneratedImageRoutePolicyError("generated_image_no_available_route", `no approved image route is available for ${mode}`, {mode, attempted, routeOrder: validated.routeOrder});
}

export function assertApprovedImageRoute({profile, routeId, mode = "automatic"} = {}) {
  const validated = validateGeneratedImageProfile(profile);
  if (!MODES.includes(mode)) throw new GeneratedImageRoutePolicyError("generated_image_mode_invalid", `unknown image route mode ${mode}`, {mode});
  if (!APPROVED_ROUTE_SET.has(routeId)) throw new GeneratedImageRoutePolicyError("generated_image_route_unsupported", `image route ${routeId || "<missing>"} is not approved`, {route: routeId, allowedRoutes: [...APPROVED_IMAGE_ROUTES]});
  const route = validated.routes[routeId];
  if (route.enabled !== true || route[mode] !== true) throw new GeneratedImageRoutePolicyError("generated_image_route_unavailable", `${routeId} is not enabled for ${mode} image generation`, {route: routeId, mode});
  return {id: routeId, route, models: [...route.models]};
}

export function classifyImageRouteFailure(error) {
  const status = Number(error?.status || error?.statusCode || error?.result?.status || 0);
  const text = `${error?.errorClass || error?.code || ""} ${error?.message || ""} ${error?.stderr || ""}`.toLowerCase();
  const code = /auth|unauthor|forbidden|credential|login|api.?key/.test(text) || status === 401 || status === 403 ? "auth"
    : /quota|rate.?limit|429|credit|billing/.test(text) || status === 429 ? "quota"
      : /timeout|timed out|etimedout|deadline/.test(text) || status === 408 ? "timeout"
        : status >= 500 || /5\d\d|server error|unavailable|transport|failed/.test(text) ? "5xx" : "5xx";
  return {code, sourceCode: clean(error?.errorClass || error?.code) || null, status: status || null, message: clean(error?.message || error?.stderr || "image generation failed")};
}

export function recordApprovedImageRouteFailure({root = process.cwd(), routeId, error, code, at = new Date().toISOString(), healthFile = IMAGE_ROUTE_HEALTH_FILE} = {}) {
  if (!APPROVED_ROUTE_SET.has(routeId)) throw new GeneratedImageRoutePolicyError("generated_image_route_unsupported", `cannot record failure for unapproved route ${routeId}`, {route: routeId});
  const failure = classifyImageRouteFailure({...error, code: code || error?.code});
  const file = path.resolve(root, healthFile);
  const health = readHealth(root, healthFile);
  health.schemaVersion = 1;
  health.ttlMs = IMAGE_ROUTE_HEALTH_TTL_MS;
  health.routes ||= {};
  health.routes[routeId] ||= {failures: []};
  health.routes[routeId].failures = [...(Array.isArray(health.routes[routeId].failures) ? health.routes[routeId].failures : []), {...failure, code: code && IMAGE_ROUTE_FAILURE_CODES.includes(code) ? code : failure.code, at}].slice(-20);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, `${JSON.stringify(health, null, 2)}\n`);
  return health.routes[routeId].failures.at(-1);
}

export const recordImageRouteFailure = recordApprovedImageRouteFailure;
export const APPROVED_IMAGE_ROUTE = APPROVED_IMAGE_ROUTES[0];
