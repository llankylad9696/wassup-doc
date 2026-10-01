#!/usr/bin/env node
// Generic secret-token redaction must not rewrite URL slugs, and the S12 candidate batch must be sealed over exactly the
// bytes that are persisted. 2026-09-28: a Pixabay page URL "...keyboard-enter-enter-key-notebook-453795/" was redacted on
// write, so the fresh Video 1 batch failed its own batchHash and S13 refused it.
import assert from "node:assert/strict";
import fs from "node:fs";
import {fileURLToPath} from "node:url";
import {redactPersistedSecrets, redactSecretText} from "./lib/secret_redaction.mjs";

const env = {};
const slug = "https://pixabay.com/photos/keyboard-enter-enter-key-notebook-453795/";
assert.equal(redactSecretText(slug, {env}), slug, "a URL slug containing -key- is not a secret");
assert.equal(redactSecretText("/key-abcdefghijklmnop/x", {env}), "/key-abcdefghijklmnop/x", "a path segment is not a secret");
assert.equal(redactSecretText("sk-abcdefghijklmnopqrst", {env}), "[REDACTED]", "a standalone generic token is still redacted");
assert.equal(redactSecretText("value: token_ABCDEFGHIJKLMNOP", {env}), "value: [REDACTED]", "a token after whitespace is still redacted");
assert.equal(redactSecretText("api_key=abc123", {env}), "api_key=[REDACTED]", "assignments are still redacted");
assert.deepEqual(redactPersistedSecrets({recordUrl: slug}, {env}), {recordUrl: slug}, "persisted candidate URLs survive intact");

const source = fs.readFileSync(fileURLToPath(new URL("./fetch_history_media.mjs", import.meta.url)), "utf8");
assert.match(source, /sheet\.batchHash = computeBatchHash\(redactPersistedSecrets\(sheet\)\)/, "the legacy S12 batch is sealed over its persisted (redacted) form");
assert.match(source, /batch\.batchHash = computeBatchHash\(redactPersistedSecrets\(batch\)\)|const persisted = redactPersistedSecrets\(batch\);\s*persisted\.batchHash = computeBatchHash\(persisted\)/, "the pool S12 batch is sealed over its persisted (redacted) form");
console.log("test_secret_redaction_slugs: PASS (slugs/paths kept, standalone tokens redacted, S12 seals persisted bytes)");
