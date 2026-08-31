#!/usr/bin/env node
import assert from "node:assert/strict";
import { requireActingAgent } from "./lib/agent_identity.mjs";

assert.equal(requireActingAgent({ PRODUCTION_AGENT: "Codex-Build-Worker" }), "codex-build-worker");
assert.equal(requireActingAgent({ PRODUCTION_AGENT: "user" }), "user");
assert.throws(() => requireActingAgent({}), /must identify/);
assert.throws(() => requireActingAgent({ PRODUCTION_AGENT: "claude worker with spaces" }), /invalid/);
assert.throws(() => requireActingAgent({ PRODUCTION_AGENT: "unknown" }), /concrete/);
assert.throws(() => requireActingAgent({ PRODUCTION_AGENT: "user" }, { allowUser: false }), /never present/);

console.log("AGENT IDENTITY PASS");
