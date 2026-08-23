#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {freeFirstCacheIdentity, selectFreeFirstRoute} from "./lib/free_first_router.mjs";
import {freeFirstRouteForTask} from "./lib/llm_client.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "free-first-routing-"));
fs.mkdirSync(path.join(root, "build", "config"), {recursive: true});
fs.copyFileSync(path.join(process.cwd(), "build", "config", "free_first_routing.json"), path.join(root, "build", "config", "free_first_routing.json"));
const lane = (tierId, extra = {}) => ({tierId, laneId: `${tierId}-lane`, qualificationStatus: "qualified", healthy: true, transmissionAuthorized: true, admissiblePerMinute: 10, costUsd: 0, latencyMs: 100, ...extra});

let route = selectFreeFirstRoute({root, task: {operation: "preprocess", modality: "video", authoritativeRequired: true}, availableLanes: [lane("gemini-3.1-flash-live-preview"), lane("local-deterministic", {transmissionAuthorized: false})]});
assert.equal(route.tierId, "local-deterministic", "local deterministic work must win before network review");
route = selectFreeFirstRoute({root, task: {operation: "rank", modality: "image", authoritativeRequired: false}, availableLanes: [lane("gemini-embedding-2"), lane("gemma-4-26b")]});
assert.equal(route.tierId, "gemini-embedding-2", "embedding tier should handle non-authoritative ranking");
route = selectFreeFirstRoute({root, task: {operation: "rank", modality: "image", authoritativeRequired: true}, availableLanes: [lane("gemini-embedding-2")]});
assert.equal(route.ok, false); assert.equal(route.reasonCode, "NO_QUALIFIED_CAPABLE_AVAILABLE_LANE", "embedding must never be evidence");
route = selectFreeFirstRoute({root, task: {modality: "image", authoritativeRequired: true}, availableLanes: [lane("gemma-4-26b"), lane("gemma-4-31b", {costUsd: 1})]});
assert.equal(route.tierId, "gemma-4-26b", "qualified Gemma 26B must precede escalation");
route = selectFreeFirstRoute({root, task: {modality: "video", temporalRequired: true, authoritativeRequired: true}, availableLanes: [lane("gemma-4-26b"), lane("gemini-3.1-flash-live-preview")]});
assert.equal(route.tierId, "gemini-3.1-flash-live-preview", "temporal work must use a temporal-capable lane");
route = selectFreeFirstRoute({root, task: {modality: "video", temporalRequired: true, authoritativeRequired: true}, availableLanes: [lane("gemini-3.1-flash-live-preview", {qualificationStatus: "unqualified"})]});
assert.equal(route.ok, false); assert.equal(route.reasonCode, "NO_QUALIFIED_CAPABLE_AVAILABLE_LANE");
route = selectFreeFirstRoute({root, task: {modality: "image", authoritativeRequired: true}, availableLanes: [lane("optional-external", {transmissionAuthorized: false})]});
assert.equal(route.ok, false, "paid/external lanes require explicit transmission authority");
route = selectFreeFirstRoute({root, task: {modality: "image", authoritativeRequired: true}, availableLanes: [lane("omniroute-image", {model: "antigravity/gemini-3.5-flash-low", costUsd: 0, fundingState: "ROUTER_MANAGED"})]});
assert.equal(route.tierId, "omniroute-image", "an explicitly qualified OmniRoute image lane may be used after the free-first direct lanes");
route = selectFreeFirstRoute({root, task: {modality: "image", authoritativeRequired: true}, availableLanes: [lane("gemma-4-26b", {coolingUntil: Date.now() + 60_000}), lane("gemma-4-31b")]});
assert.equal(route.tierId, "gemma-4-31b", "cooldown is lane-local");
route = freeFirstRouteForTask(root, {modality: "image", authoritativeRequired: true}, [lane("gemma-4-26b")]);
assert.equal(route.tierId, "gemma-4-26b", "the canonical LLM client must expose the same free-first planner");
route = selectFreeFirstRoute({root, task: {modality: "image", authoritativeRequired: true}, availableLanes: [], cachedEvidence: true});
assert.equal(route.routeId, "cached-evidence"); assert.equal(route.requiresTransmission, false);
assert.equal(route.authorityMinted, undefined, "cached route must not mint authority");
assert.equal(freeFirstCacheIdentity({inputHash: "h", provider: "gemini", model: "m", contract: "c", reducerVersion: "r"}), "h|gemini|m|c|1|r");
fs.rmSync(root, {recursive: true, force: true});
console.log("free-first routing tests: ok");
