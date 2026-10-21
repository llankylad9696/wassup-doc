#!/usr/bin/env node
// Every outbound provider request identifies itself: with no explicit default, lib/http.mjs sends the configured
// DOCUMENTARY_USER_AGENT (Wikimedia limits unidentified clients to 10 requests/minute; EP001 A02 2026-10-21), a caller's own
// User-Agent (any case) still wins, and an explicit setDefaultUserAgent still applies.
import assert from "node:assert/strict";
import {FALLBACK_USER_AGENT, requestJson, requestUserAgent, setDefaultUserAgent} from "./lib/http.mjs";

assert.equal(requestUserAgent({env: {DOCUMENTARY_USER_AGENT: "Bot/1.0 (bot@example.org)"}}), "Bot/1.0 (bot@example.org)");
assert.equal(requestUserAgent({env: {DOCUMENTARY_USER_AGENT: "PENDING"}}), FALLBACK_USER_AGENT);
assert.equal(requestUserAgent({env: {}}), FALLBACK_USER_AGENT);
assert.notEqual(requestUserAgent(), "", "the process default is never empty (never the bare node agent)");

const seen = [];
globalThis.fetch = async (url, options) => { seen.push(options.headers); return new Response("{}", {status: 200, headers: {"content-type": "application/json"}}); };
await requestJson("https://www.wikidata.org/w/api.php?action=wbsearchentities", {}, 5000, 1);
assert.equal(seen.at(-1)["user-agent"], requestUserAgent(), "requests without their own agent carry the configured one");
await requestJson("https://example.org/x", {headers: {"User-Agent": "Caller/2.0 (https://example.org)"}}, 5000, 1);
assert.deepEqual(Object.keys(seen.at(-1)).filter(key => key.toLowerCase() === "user-agent"), ["User-Agent"], "a caller agent is not duplicated");
setDefaultUserAgent("Explicit/3.0 (https://example.org)");
assert.equal(requestUserAgent(), "Explicit/3.0 (https://example.org)");
setDefaultUserAgent("");
console.log("test_http_user_agent: PASS");
