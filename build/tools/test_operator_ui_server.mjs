import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import net from "node:net";
import {createOperatorServer, parseOperatorArgs} from "./operator_ui/server.mjs";

const EP = "EP123";
const sha = "a".repeat(64);

function fixtureDto() {
  return {
    schemaVersion: "OperatorSnapshotV1",
    observedAt: "2026-10-10T10:00:00.000Z",
    channel: {slug: "fixture-channel", name: "Fixture Channel"},
    selection: {episodeId: EP, jobId: "job-fixture", runId: "run-fixture", reason: "requested"},
    episodes: [{episodeId: EP, jobId: "job-fixture", manifestStatus: "running", location: "active", sourceRefs: ["src-jobs"]}],
    stages: Array.from({length: 14}, (_, index) => ({
      stageId: `P${String(index).padStart(2, "0")}`, name: `Stage ${index}`, status: "not-observed", rawStatus: null,
      runId: null, stageRunId: null, receiptCompletedAt: null, recordedGateStatus: null,
      verificationScope: "record-shape-and-binding-only", attempts: [],
      duration: {ms: null, kind: "unknown", basis: null},
      reuse: {latestOutcome: null, scope: "episode-ledger", ordinal: null, counts: null, missReason: null},
      errorSummary: null, sourceRefs: [],
    })),
    jobs: [], routes: [],
    release: {adopted: null, releaseEvidence: null, shipMarker: null, syncObservations: [], steps: [], sourceRefs: []},
    spend: {scope: "episode-llm-recorded", episodeId: EP, totalUsd: null, completeness: "unavailable", unpricedCalls: null, ceilingUsd: null,
      tokens: {prompt: null, completion: null, cached: null, cacheWrite: null}, nonLlmCoverage: "unavailable", sourceRefs: []},
    logs: null,
    sources: [{id: "src-jobs", root: "channel", path: "production/jobs", quality: "ok", observedAt: "2026-10-10T10:00:00.000Z", mtime: null, sha256: sha, bytesRead: 0, truncated: false}],
    diagnostics: [],
  };
}

function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "operator ui server "));
  fs.mkdirSync(path.join(root, "build"), {recursive: true});
  fs.writeFileSync(path.join(root, "build", "channel_project.json"), JSON.stringify({slug: "fixture-channel", name: "Fixture Channel"}));
  return root;
}

function inventory(root) {
  const out = {};
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
      const filename = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(filename);
      else out[path.relative(root, filename).replaceAll("\\", "/")] = fs.readFileSync(filename);
    }
  }
  walk(root);
  return out;
}

function request(port, pathname, {method = "GET", headers = {}, host = `127.0.0.1:${port}`} = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({host: "127.0.0.1", port, path: pathname, method, headers: {Host: host, ...headers}}, res => {
      const chunks = [];
      res.on("data", chunk => chunks.push(chunk));
      res.on("end", () => resolve({status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks)}));
    });
    req.on("error", reject);
    req.end();
  });
}

async function server(t, options = {}) {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const app = await createOperatorServer({root, port: 0, readSnapshot: async () => fixtureDto(), ...options});
  t.after(() => app.close());
  return {root, app, port: Number(new URL(app.url).port)};
}

test("CLI options are bounded and root paths with spaces are preserved", () => {
  const root = path.join(os.tmpdir(), "a channel root with spaces");
  assert.deepEqual(parseOperatorArgs(["--root", root, "--port", "0"]), {root: path.resolve(root), engineRoot: null, port: 0});
  assert.throws(() => parseOperatorArgs(["--port", "65536"]), /usage:/);
  assert.throws(() => parseOperatorArgs(["--root", "one", "--root", "two"]), /usage:/);
  assert.throws(() => parseOperatorArgs(["--read-snapshot", "module.mjs"]), /usage:/);
});

test("only a valid channel root starts; optional engine root must match explicit config", async t => {
  const neutral = fs.mkdtempSync(path.join(os.tmpdir(), "neutral engine "));
  t.after(() => fs.rmSync(neutral, {recursive: true, force: true}));
  await assert.rejects(createOperatorServer({root: neutral, port: 0}), /neutral engine roots are not supported/);
  const root = makeRoot();
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const engine = fs.mkdtempSync(path.join(os.tmpdir(), "explicit engine "));
  t.after(() => fs.rmSync(engine, {recursive: true, force: true}));
  fs.writeFileSync(path.join(root, "build", "channel_project.json"), JSON.stringify({slug: "fixture-channel", name: "Fixture Channel", engineRoot: engine}));
  const app = await createOperatorServer({root, engineRoot: engine, port: 0, readSnapshot: async () => fixtureDto()});
  t.after(() => app.close());
  assert.match(app.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  await assert.rejects(createOperatorServer({root, engineRoot: neutral, port: 0}), /does not match/);
});

test("loopback API returns the fixture DTO with secure same-origin headers", async t => {
  const {app, port} = await server(t);
  const response = await request(port, `/api/snapshot?episode=${EP}&logs=0`);
  assert.equal(response.status, 200);
  const dto = JSON.parse(response.body);
  assert.equal(dto.schemaVersion, "OperatorSnapshotV1");
  assert.equal(dto.stages.length, 14);
  assert.equal(dto.stages[0].verificationScope, "record-shape-and-binding-only");
  assert.equal(response.headers["cache-control"], "no-store");
  assert.equal(response.headers["x-content-type-options"], "nosniff");
  assert.equal(response.headers["referrer-policy"], "no-referrer");
  assert.match(response.headers["content-security-policy"], /frame-ancestors 'none'/);
  assert.match(response.headers["content-security-policy"], /connect-src 'self'/);
  assert.equal(response.headers["access-control-allow-origin"], undefined);
  assert.equal(new URL(app.url).hostname, "127.0.0.1");
});

test("GET and HEAD mirror endpoint status; bad queries and unknown paths fail closed", async t => {
  const {port} = await server(t);
  const get = await request(port, `/api/snapshot?episode=${EP}&logs=0`);
  const head = await request(port, `/api/snapshot?episode=${EP}&logs=0`, {method: "HEAD"});
  assert.equal(head.status, get.status);
  assert.equal(head.headers["content-type"], get.headers["content-type"]);
  assert.equal(head.headers["content-length"], get.headers["content-length"]);
  assert.equal(head.body.length, 0);
  for (const url of ["/api/snapshot?episode=../EP123", "/api/snapshot?episode=EP123&episode=EP124", "/api/snapshot?logs=true", "/api/snapshot?root=C%3A%5Csecret", "/api/snapshot?episode=constructor"]) {
    assert.equal((await request(port, url)).status, 400, url);
  }
  assert.equal((await request(port, "/api/snapshot?episode=EP124")).status, 404);
  assert.equal((await request(port, "/api/snapshot/../production/jobs")).status, 404);
  assert.equal((await request(port, "/api/file?path=.env")).status, 404);
});

test("all mutation methods are refused and foreign Host, Origin, fetch metadata and upgrades are rejected", async t => {
  const {port} = await server(t);
  for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS", "TRACE"]) {
    const response = await request(port, "/api/snapshot", {method});
    assert.equal(response.status, 405, method);
    assert.equal(response.headers.allow, "GET, HEAD");
  }
  assert.equal((await request(port, "/api/snapshot", {host: `evil.example:${port}`})).status, 421);
  assert.equal((await request(port, "/api/snapshot", {headers: {Origin: `http://evil.example:${port}`}})).status, 421);
  assert.equal((await request(port, "/api/snapshot", {headers: {"Sec-Fetch-Site": "cross-site"}})).status, 421);
  const upgrade = await new Promise((resolve, reject) => {
    const socket = net.connect(port, "127.0.0.1");
    let data = "";
    socket.on("connect", () => socket.write(`GET / HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n`));
    socket.on("data", chunk => { data += chunk.toString(); });
    socket.on("end", () => resolve(data));
    socket.on("error", () => resolve(data));
    setTimeout(() => socket.destroy(), 1000).unref();
  });
  assert.ok(upgrade === "" || /^HTTP\/1\.1 403 Forbidden/.test(upgrade), `upgrade was not refused: ${upgrade}`);
  assert.equal(/^HTTP\/1\.1 101 Switching Protocols/.test(upgrade), false);
});

test("concurrent identical polls share one sanitized snapshot read", async t => {
  let calls = 0;
  const {port} = await server(t, {readSnapshot: async () => { calls += 1; await new Promise(resolve => setTimeout(resolve, 35)); return fixtureDto(); }});
  const [a, b, c] = await Promise.all([1, 2, 3].map(() => request(port, `/api/snapshot?episode=${EP}&logs=1`)));
  assert.deepEqual([a.status, b.status, c.status], [200, 200, 200]);
  assert.equal(calls, 1);
});

test("snapshot failures expose stable diagnostics and redact exception details", async t => {
  const canary = "Bearer secret-canary-token user@example.test C:\\private\\folder";
  const {port} = await server(t, {readSnapshot: async () => { throw new Error(canary); }});
  const response = await request(port, "/api/snapshot");
  assert.equal(response.status, 503);
  assert.deepEqual(JSON.parse(response.body), {error: {code: "SNAPSHOT_UNAVAILABLE"}});
  assert.equal(response.body.toString().includes(canary), false);
  assert.equal(response.body.toString().includes("secret-canary-token"), false);
});

test("error and opted-in log text receive a redaction pass before caching and serialization", async t => {
  const {port} = await server(t, {readSnapshot: async () => {
    const dto = fixtureDto();
    dto.stages[0].errorSummary = "Bearer token-canary api_key=key-canary person@example.test C:\\private\\case";
    dto.logs = {stdout: {lines: ["Authorization: secret-canary", "request https://host.invalid/path?token=secret"], truncated: false, sourceRef: "log-out"},
      stderr: {lines: [], truncated: false, sourceRef: "log-err"}};
    return dto;
  }});
  const response = await request(port, `/api/snapshot?logs=1`);
  assert.equal(response.status, 200);
  const body = response.body.toString();
  for (const canary of ["token-canary", "key-canary", "person@example.test", "C:\\private\\case", "secret-canary", "https://host.invalid", "token=secret"]) assert.equal(body.includes(canary), false, canary);
  const dto = JSON.parse(body);
  assert.equal(dto.stages[0].errorSummary.includes("[redacted]"), true);
  assert.equal(dto.logs.stdout.lines.length, 2);
});

test("static assets are exact paths and unavailable files return a stable response", async t => {
  const {port} = await server(t);
  for (const asset of ["/", "/app.js", "/style.css"]) {
    const response = await request(port, asset);
    assert.ok([200, 503].includes(response.status));
    if (response.status === 503) assert.deepEqual(JSON.parse(response.body), {error: {code: "STATIC_ASSET_UNAVAILABLE"}});
    assert.equal((await request(port, `${asset}?path=../../.env`)).status, 404);
  }
});

test("port conflicts are reported and close stops accepting connections", async t => {
  const occupied = http.createServer();
  await new Promise((resolve, reject) => { occupied.once("error", reject); occupied.listen(0, "127.0.0.1", resolve); });
  const port = occupied.address().port;
  const root = makeRoot();
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  await assert.rejects(createOperatorServer({root, port, readSnapshot: async () => fixtureDto()}), error => error.code === "EADDRINUSE");
  await new Promise(resolve => occupied.close(resolve));

  const running = await createOperatorServer({root, port: 0, readSnapshot: async () => fixtureDto()});
  const actualPort = Number(new URL(running.url).port);
  assert.equal((await request(actualPort, "/api/snapshot")).status, 200);
  await running.close();
  await running.close();
  await assert.rejects(request(actualPort, "/api/snapshot"));
});

test("server performs no workspace writes, subprocess launches, or provider/network calls", async t => {
  const {root, app, port} = await server(t);
  const before = inventory(root);
  for (const pathName of ["/api/snapshot", `/api/snapshot?episode=${EP}&logs=1`]) assert.equal((await request(port, pathName)).status, 200);
  assert.deepEqual(inventory(root), before);
  const source = fs.readFileSync(new URL("./operator_ui/server.mjs", import.meta.url), "utf8");
  for (const forbidden of ["child_process", "spawnSync(", "execSync(", "writeFileSync", "appendFileSync", "createWriteStream", "fetch(", "https://"]) assert.equal(source.includes(forbidden), false, forbidden);
  await app.close();
});
