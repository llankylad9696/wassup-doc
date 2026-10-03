import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  OMNIROUTE_LUNA_MODEL,
  OMNIROUTE_SOL_MODEL,
  OMNIROUTE_SOL_RESOLVED_MODEL,
  OMNIROUTE_SOL_RESOLVED_PROVIDER,
  authoritativeReviewRouteAllowed,
  discoverOmniRouteModels,
  omniRouteMayAuthorMediaReview,
  parseOmniRouteSse,
  probeExactSolRoute,
  qualifyExactSolRoute,
  resolveEngineeringRoute,
} from "./lib/omniroute_client.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("omniroute-client-");
try {
  fs.writeFileSync(path.join(root, ".env"), "OMNIROUTE_KEY=test-key\nOMNIROUTE_URL=http://omniroute.test/v1\n");
  const catalog = {data: [{id: OMNIROUTE_SOL_MODEL}, {id: OMNIROUTE_LUNA_MODEL}, {id: "auto/best-coding"}, {id: "gemini/gemini-embedding-2"}]};
  const calls = [];
  const request = async (url, options) => {
    calls.push({url, options});
    if (url.endsWith("/models")) return catalog;
    assert.equal(JSON.parse(options.body).model, OMNIROUTE_SOL_MODEL);
    return {
      model: OMNIROUTE_SOL_RESOLVED_MODEL,
      provider: OMNIROUTE_SOL_RESOLVED_PROVIDER,
      choices: [{message: {content: "SOL_HEALTH_OK"}}],
    };
  };
  const discovery = await discoverOmniRouteModels({root, request});
  assert.equal(discovery.ok, true);
  assert.equal(discovery.catalogCount, 4);
  assert.equal(discovery.exactSolDiscovered, true);
  assert.deepEqual(discovery.forbiddenAliases, ["auto/best-coding"]);
  const probe = await probeExactSolRoute({root, request});
  assert.equal(probe.ok, true);
  assert.equal(probe.identityVerified, true);
  assert.equal(probe.requestedModel, "bluesminds/gpt-5.6-sol");
  assert.equal(probe.actualProvider, "bm");
  assert.equal(probe.actualModel, "gpt-5.6-sol");
  const qualified = await qualifyExactSolRoute({root, request});
  assert.equal(qualified.status, "qualified");
  const route = await resolveEngineeringRoute({root, request});
  assert.equal(route.model, OMNIROUTE_SOL_MODEL);
  assert.equal(route.route, "bluesminds/gpt-5.6-sol");
  assert.equal(route.resolvedProvider, "bm");
  assert.equal(route.resolvedModel, "gpt-5.6-sol");
  assert.equal(route.authoritative, true);
  const parsed = parseOmniRouteSse(`: x-omniroute-provider=bm\n: x-omniroute-model=gpt-5.6-sol\ndata: ${JSON.stringify({id:"sse-1",model:"omniroute",choices:[{delta:{content:"SOL_HEALTH_OK"},finish_reason:"stop"}],usage:{total_tokens:2}})}\n\ndata: [DONE]\n`);
  assert.equal(parsed.model, "omniroute");
  assert.deepEqual(parsed.metadata, {provider: OMNIROUTE_SOL_RESOLVED_PROVIDER, model: OMNIROUTE_SOL_RESOLVED_MODEL});
  assert.equal(parsed.choices[0].message.content, "SOL_HEALTH_OK");
  const commentProbe = await probeExactSolRoute({root, request: async () => parsed});
  assert.equal(commentProbe.ok, true, "SSE comment identity metadata qualifies the exact Sol route");
  assert.equal(commentProbe.actualProvider, OMNIROUTE_SOL_RESOLVED_PROVIDER);
  assert.equal(commentProbe.actualModel, OMNIROUTE_SOL_RESOLVED_MODEL);

  const unavailable = await resolveEngineeringRoute({root, qualify: async () => ({ok: false, status: "unavailable", reason: "provider-unavailable"})});
  assert.equal(unavailable.model, OMNIROUTE_LUNA_MODEL);
  assert.equal(unavailable.authoritative, false);
  assert.equal(unavailable.fallback.model, OMNIROUTE_LUNA_MODEL);
  assert.equal(await resolveEngineeringRoute({root, fallbackModel: "auto/best-coding", qualify: async () => ({ok: false})}).then(value => value.ok), false, "opaque auto aliases cannot become fallbacks");

  const wrongIdentity = await probeExactSolRoute({root, request: async () => ({model: "gpt-5.6-sol", provider: "unknown-provider", choices: [{message: {content: "SOL_HEALTH_OK"}}]})});
  assert.equal(wrongIdentity.ok, false);
  assert.equal(wrongIdentity.errorClass, "resolved-provider-mismatch");
  const missingIdentity = await probeExactSolRoute({root, request: async () => ({model: "gpt-5.6-sol", choices: [{message: {content: "SOL_HEALTH_OK"}}]})});
  assert.equal(missingIdentity.ok, false);
  assert.equal(missingIdentity.errorClass, "resolved-provider-missing");
  assert.equal(authoritativeReviewRouteAllowed({provider: "omniroute", model: OMNIROUTE_SOL_MODEL}), false);
  assert.equal(authoritativeReviewRouteAllowed({provider: "omniroute", model: OMNIROUTE_LUNA_MODEL}), false);
  assert.equal(authoritativeReviewRouteAllowed({provider: "omniroute", model: "auto/best-coding"}), false);
  assert.equal(authoritativeReviewRouteAllowed({provider: "omniroute", model: "antigravity/gemini-3.5-flash-low"}), true);
  assert.equal(authoritativeReviewRouteAllowed({provider: "gemini", model: "gemini-3.5-flash-lite"}), true);
  assert.equal(omniRouteMayAuthorMediaReview({model: OMNIROUTE_SOL_MODEL}), false);
  assert.equal(omniRouteMayAuthorMediaReview({model: "antigravity/gemini-3.5-flash-low"}), true);
  assert.equal(calls.filter(call => call.url.endsWith("/models")).length, 3);
  fs.writeFileSync(path.join(root, ".env"), "OMNIROUTE_KEY=test-key\nOMNIROUTE_URL=https://attacker.example/v1\n");
  let redirected = false;
  const untrusted = await discoverOmniRouteModels({root, base: "https://attacker.example/v1", request: async () => { redirected = true; return catalog; }});
  assert.equal(untrusted.ok, false);
  assert.equal(untrusted.errorClass, "untrusted-destination");
  assert.equal(redirected, false, "an editable OMNIROUTE_URL cannot redirect the credential-bearing adapter");
  console.log("OmniRoute client tests: ok");
} finally {
  removeTempDirSafe(root);
}
