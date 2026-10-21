#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {buildDelta, authorQueries, classifyResearchSource, discoverSources, discoverySearchText, extractClaims, fetchCachedText, ledgerSeedUrls, pageMentionsAnchor, RESEARCH_EXTRACT_SCHEMA, researchAnchor, selectCandidatePageUrls} from "./lib/research_retrieval.mjs";
import {createModelCaller, createPoliteRequest, DEFAULT_RESEARCH_USER_AGENT, hostIntervalMs, parseRetryAfterMs, researchUserAgent, STRUCTURED_REPLY_ATTEMPTS, TRANSIENT_FETCH_DELAYS_MS, WIKIMEDIA_UNIDENTIFIED_INTERVAL_MS, withTransientRetry} from "./research_retrieve.mjs";
import {validateStructuredSchema, validateStructuredValue} from "./lib/llm_limits.mjs";
import {assessClaimSources} from "./lib/claim_sources.mjs";
import {verifyAndMergeResearchDelta} from "./lib/research_evidence.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const hash = value => crypto.createHash("sha256").update(value).digest("hex");
const root = makeTestTempDir("w690n-research-retrieval-");

function queryRows() {
  const rows = [
    ["who", "Who designed the Hoover Dam?"],
    ["what", "What structures form the Hoover Dam project?"],
    ["when", "When was Hoover Dam completed?"],
    ["where", "Where is Hoover Dam located?"],
    ["how-many", "How many feet long is the Hoover Dam crest?"],
    ["why", "Why was Hoover Dam constructed?"],
  ];
  while (rows.length < 20) rows.push([`detail-${rows.length}`, `What documented detail ${rows.length} describes the Hoover Dam project?`]);
  return rows.map(([id, query]) => ({id, query, subject: "Hoover Dam", evidenceIntent: query, preferredSourceTypes: ["primary government records"], sourceUrls: []}));
}

function fixturePages({primaryCount = 2, includeWikipedia = true} = {}) {
  const quote = "The Hoover Dam crest measures 1,244 feet.";
  const pages = [];
  if (primaryCount >= 1) pages.push({
    url: "https://www.usbr.gov/history/hoover.html",
    text: `Project facts. ${quote}`,
    candidates: [{claim: quote, quoted_passage: quote, locator: "Project facts, paragraph one", confidence: "high"}],
  });
  if (primaryCount >= 2) pages.push({
    url: "https://www.nps.gov/hoov/learn/historyculture/index.htm",
    title: "Hoover Dam history | National Park Service",
    text: `History page. ${quote}`,
    candidates: [{claim: quote, quoted_passage: quote, locator: "History page, paragraph one", confidence: "high"}],
  });
  if (includeWikipedia) pages.push({
    url: "https://en.wikipedia.org/wiki/Hoover_Dam",
    title: "Hoover Dam - Wikipedia",
    text: `Encyclopedia page. ${quote}`,
    candidates: [{claim: quote, quoted_passage: quote, locator: "History", confidence: "high"}],
  });
  return pages;
}

export async function testResearchRetrieval() {
  let modelCalls = 0;
  const authored = await authorQueries({
    topic: {title: "Hoover Dam"},
    outline: null,
    callModel: async (task, payload) => {
      modelCalls += 1;
      assert.equal(task, "research-queries");
      assert.match(payload.system, /who, what, when, where, how many, and why/);
      const rows = queryRows();
      rows[0].sourceUrls = ["https://example.com/invented"];
      return JSON.stringify({items: rows});
    },
  });
  assert.equal(authored.length, 20);
  assert.deepEqual(authored[0].sourceUrls, [], "unprovided model-invented source URLs are discarded");
  assert.equal(modelCalls, 1);

  const exactQuote = "Hoover Dam's crest is 1,244 feet long.";
  const extracted = await extractClaims({
    query: {id: "q-crest", query: "How many feet long is the crest?", evidenceIntent: "Record the crest length."},
    page: {url: "https://www.usbr.gov/projects/hoover", text: `Facts: ${exactQuote} More text.`},
    callModel: async (task, payload) => {
      assert.equal(task, "research-extract");
      assert.equal(payload.responseJsonSchema, RESEARCH_EXTRACT_SCHEMA, "extraction sends its reply schema to the provider");
      return JSON.stringify({claims: [
        {claim: exactQuote, quoted_passage: exactQuote, locator: "Facts, paragraph one", confidence: "high"},
        {claim: "Unsupported alteration", quoted_passage: "This altered sentence is not present.", locator: "Facts", confidence: "high"},
      ]});
    },
  });
  assert.equal(extracted.length, 1, "non-substring model quotations are dropped before return");
  assert.equal(extracted[0].quoted_passage, exactQuote);

  // A bare array reply (free-tier flash-lite, EP001 2026-10-21) fails the schema; the object shape passes.
  assert.equal(validateStructuredSchema(RESEARCH_EXTRACT_SCHEMA).ok, true);
  assert.equal(validateStructuredValue([], RESEARCH_EXTRACT_SCHEMA).ok, false);
  assert.equal(validateStructuredValue({claims: []}, RESEARCH_EXTRACT_SCHEMA).ok, true);
  const callerFor = replies => {
    const seen = [];
    const caller = createModelCaller({root: ".", episode: "EP900", routing: {tasks: {"research-extract": {provider: "gemini", model: "m"}, "research-queries": {provider: "claude-local", model: "o"}}},
      supervisorPolicy: {creativeAuthor: {maxCallsPerEpisode: {"research-extract": 3, "research-queries": 2}}},
      runTask: async (_root, task, input) => { seen.push({task, input}); return replies.shift(); }});
    return {caller, seen};
  };
  const retried = callerFor([{fallback: true, errorClass: "invalid-structured-completion"}, {text: '{"claims":[]}'}]);
  assert.equal(await retried.caller("research-extract", {system: "s", user: "u", responseJsonSchema: RESEARCH_EXTRACT_SCHEMA}), '{"claims":[]}');
  assert.equal(retried.seen.length, STRUCTURED_REPLY_ATTEMPTS, "a malformed bulk reply is retried once on the same route");
  assert.equal(retried.seen[0].input.responseJsonSchema, RESEARCH_EXTRACT_SCHEMA);
  const twice = callerFor([{fallback: true, errorClass: "invalid-structured-completion"}, {fallback: true, errorClass: "invalid-structured-completion"}]);
  await assert.rejects(twice.caller("research-extract", {system: "s", user: "u"}), /invalid-structured-completion/u, "a second malformed reply fails closed");
  const ceiling = callerFor([{fallback: true, errorClass: "invalid-structured-completion"}, {fallback: true, errorClass: "invalid-structured-completion"}]);
  await ceiling.caller("research-extract", {}).catch(() => {});
  await assert.rejects(ceiling.caller("research-extract", {}), /configured route/u);
  await assert.rejects(ceiling.caller("research-extract", {}), /call ceiling/u, "retries count against the episode call ceiling");
  const creative = callerFor([{fallback: true, errorClass: "invalid-structured-completion"}, {text: "{}"}]);
  await assert.rejects(creative.caller("research-queries", {}), /invalid-structured-completion/u);
  assert.equal(creative.seen.length, 1, "creative Opus calls are never retried here (their budget is per call)");
  // A burst 429 from a discovery endpoint is waited out (Retry-After honoured) instead of aborting A02 (EP001 2026-10-21).
  {
    const waits = [];
    const replies = [{ok: false, status: 429, retryAfterMs: 20_000}, {ok: false, status: 503}, {ok: true, status: 200, text: "{}"}];
    const fetchText = withTransientRetry(async () => replies.shift(), {sleep: async ms => { waits.push(ms); }});
    assert.equal((await fetchText("https://en.wikipedia.org/w/api.php")).ok, true);
    assert.deepEqual(waits, [20_000, TRANSIENT_FETCH_DELAYS_MS[1]], "Retry-After wins when longer than the backoff step");
    const persistent = withTransientRetry(async () => ({ok: false, status: 429}), {sleep: async () => {}});
    assert.equal((await persistent("https://archive.org/advancedsearch.php")).status, 429, "a persistent limit still surfaces as the typed retryable stop");
    let calls = 0;
    const notFound = withTransientRetry(async () => { calls += 1; return {ok: false, status: 404}; }, {sleep: async () => {}});
    await notFound("https://example.com/x");
    assert.equal(calls, 1, "non-transient statuses are not retried");
    assert.equal(parseRetryAfterMs("7"), 7000);
    assert.equal(parseRetryAfterMs(""), null);
  }
  // Wikimedia: unidentified agents are paced under 10 requests/minute; a configured agent with a contact gets the normal pace.
  assert.equal(researchUserAgent({}), DEFAULT_RESEARCH_USER_AGENT);
  assert.equal(researchUserAgent({DOCUMENTARY_USER_AGENT: "Bot/1.0 (contact: someone)"}), DEFAULT_RESEARCH_USER_AGENT, "no URL or email is not a compliant contact");
  assert.equal(researchUserAgent({DOCUMENTARY_USER_AGENT: "Bot/1.0 (https://example.org/bot)"}), "Bot/1.0 (https://example.org/bot)");
  assert.equal(researchUserAgent({DOCUMENTARY_USER_AGENT: "Bot/1.0 (bot@example.org)"}), "Bot/1.0 (bot@example.org)");
  assert.equal(hostIntervalMs("en.wikipedia.org"), WIKIMEDIA_UNIDENTIFIED_INTERVAL_MS);
  assert.ok(60_000 / WIKIMEDIA_UNIDENTIFIED_INTERVAL_MS < 10, "unidentified pace stays under ten requests per minute");
  assert.equal(hostIntervalMs("commons.wikimedia.org", "Bot/1.0 (https://example.org/bot)"), 1000);
  assert.equal(hostIntervalMs("archive.org"), 1000);
  assert.equal(hostIntervalMs("notwikipedia.org"), 1000);
  {
    const starts = [];
    const polite = createPoliteRequest(async () => { starts.push(Date.now()); return {}; }, () => 40);
    await Promise.all([polite("https://en.wikipedia.org/a"), polite("https://en.wikipedia.org/b"), polite("https://en.wikipedia.org/c")]);
    assert.ok(starts[1] - starts[0] >= 35 && starts[2] - starts[1] >= 35, "requests to one host are spaced by its interval");
  }
  // Anchored discovery (EP001 2026-10-21: full question sentences found unrelated articles; 2 of 47 pages yielded claims).
  assert.equal(researchAnchor({id: "hoover-dam", title: "How They Built the Hoover Dam"}), "Hoover Dam");
  assert.equal(discoverySearchText({query: "Why did the government build it?", subject: "Colorado River Compact"}, "Hoover Dam"), '"Hoover Dam" Colorado River Compact');
  assert.equal(discoverySearchText({query: "q", subject: "Hoover Dam spillways"}, "Hoover Dam"), "Hoover Dam spillways");
  assert.equal(discoverySearchText({query: "full question?", subject: "s"}, ""), "full question?", "no anchor keeps the old behaviour");
  assert.equal(pageMentionsAnchor("Ted Bundy: a timeline", "Hoover Dam"), false);
  assert.equal(pageMentionsAnchor("Boulder Dam, renamed Hoover Dam in 1947", "Hoover Dam"), true);
  assert.equal(pageMentionsAnchor("the HOOVER project's dam", "Hoover Dam"), true);
  assert.equal(pageMentionsAnchor("anything", ""), true);
  assert.equal(classifyResearchSource("https://web.archive.org/web/20100101000000/http://www.usbr.gov/lc/hooverdam/"), "primary", "a Wayback copy of an official page keeps its tier");
  assert.equal(classifyResearchSource("https://web.archive.org/web/20100101000000/https://www.example.com/blog"), "secondary", "a Wayback copy of a blog is not primary");
  {
    const searched = [];
    await discoverSources({query: {id: "q1", query: "Why was it built?", subject: "Colorado River Compact", sourceUrls: []}, anchor: "Hoover Dam",
      fetchText: async url => { searched.push(new URL(url)); return {ok: true, status: 200, text: JSON.stringify({query: {search: []}, response: {docs: []}}), finalUrl: url}; }});
    assert.equal(searched[0].searchParams.get("srsearch"), '"Hoover Dam" Colorado River Compact');
    assert.match(searched.at(-1).searchParams.get("q"), /^"Hoover Dam" Colorado River Compact AND mediatype:texts$/u);
  }
  // Verified-ledger primary sources seed matching queries; secondary or weak matches never seed.
  {
    const ledger = [
      {url: "https://www.usbr.gov/lc/hooverdam/faqs/tunlfaqs.html", title: "Hoover Dam Tunnel FAQs", locator: "diversion tunnels; cofferdams", type: "official FAQ"},
      {url: "https://www.example.com/tunnels-cofferdams", title: "Diversion tunnels and cofferdams", type: "blog"},
      {url: "https://www.usbr.gov/lc/hooverdam/history/essays/hscaler.html", title: "High Scalers", type: "essay"},
    ];
    assert.deepEqual(ledgerSeedUrls({subject: "Cofferdams", query: "How were the cofferdams and diversion tunnels built?"}, ledger), ["https://www.usbr.gov/lc/hooverdam/faqs/tunlfaqs.html"]);
    assert.deepEqual(ledgerSeedUrls({subject: "Design engineers", query: "Who designed it?"}, ledger), []);
  }
  const discoverCalls = [];
  const discovered = await discoverSources({
    query: {query: "Hoover Dam crest dimensions", sourceUrls: ["https://www.usbr.gov/projects/hoover"]},
    fetchText: async url => {
      discoverCalls.push(url);
      const parsed = new URL(url);
      if (parsed.searchParams.get("action") === "query") return {ok: true, status: 200, text: JSON.stringify({query: {search: [{title: "Hoover Dam"}, {title: "Hoover Dam Bypass"}]}}), finalUrl: url};
      if (parsed.searchParams.get("action") === "parse") return {ok: true, status: 200, text: JSON.stringify({parse: {externallinks: ["https://www.nps.gov/hoov/index.htm", "https://example.invalid/not-allowed"]}}), finalUrl: url};
      if (parsed.hostname === "archive.org") return {ok: true, status: 200, text: JSON.stringify({response: {docs: [{identifier: "hoover-dam-record"}]}}), finalUrl: url};
      return {ok: false, status: 404, text: "", finalUrl: url};
    },
  });
  assert.ok(discovered.length <= 8);
  assert.ok(discovered.includes("https://www.usbr.gov/projects/hoover"));
  assert.ok(discovered.some(url => url.startsWith("https://en.wikipedia.org/wiki/")));
  assert.ok(discovered.includes("https://www.nps.gov/hoov/index.htm"));
  assert.ok(discovered.includes("https://archive.org/details/hoover-dam-record"));
  assert.ok(!discovered.some(url => url.includes("example.invalid")));
  assert.equal(discoverCalls.length, 3, "Wikipedia search, top-page references, and archive search are injected");
  const selectedUrls = selectCandidatePageUrls([...fixturePages().map(page => page.url), "https://example.com/secondary", "https://www.usbr.gov/history/hoover.html"]);
  assert.equal(selectedUrls.length, 3, "the producer fetches only the unchanged verifier's three representable result pages");
  assert.ok(selectedUrls.some(url => url.includes("wikipedia.org")), "the selected result set retains Wikipedia as tertiary context when space permits");

  const cacheUrl = "https://www.usbr.gov/research/cache-fixture";
  let fetchCalls = 0;
  const fakeFetchText = async url => {
    fetchCalls += 1;
    assert.equal(url, cacheUrl);
    return {ok: true, status: 200, text: "Cached plain source text.", finalUrl: url};
  };
  const firstCache = await fetchCachedText({root, url: cacheUrl, fetchText: fakeFetchText});
  const secondCache = await fetchCachedText({root, url: cacheUrl, fetchText: fakeFetchText});
  assert.equal(firstCache.text, "Cached plain source text.");
  assert.equal(secondCache.text, firstCache.text);
  assert.equal(fetchCalls, 1, "a fresh cache entry skips the injected refetch");

  const oneQuery = [{id: "q-crest", query: "How many feet long is the Hoover Dam crest?", subject: "Hoover Dam", evidenceIntent: "Find a documented crest measurement."}];
  const queryPlan = {schemaVersion: 1, episode: "EP777", domainStrategy: "generic", items: oneQuery};
  const queryPlanSha256 = hash(JSON.stringify(queryPlan));
  const pages = fixturePages();
  const delta = buildDelta({
    episode: "EP777",
    queries: oneQuery,
    perQueryResults: [{queryId: "q-crest", pages}],
    queryPlanSha256,
  });
  assert.equal(delta.claims[0].status, "verified");
  assert.equal(delta.claims[0].support.length, 2, "two independent primary pages support the verified candidate");
  assert.equal(classifyResearchSource("https://en.wikipedia.org/wiki/Hoover_Dam"), "tertiary");
  assert.ok(!delta.claims[0].support.some(row => row.source_url.includes("wikipedia.org")), "Wikipedia never supplies either independent support row");
  assert.equal(delta.searchResults[0].results.find(row => row.url.includes("wikipedia.org")).tier, "Tier 3 (tertiary)");
  const usbrSource = delta.sources.find(row => row.url.includes("usbr.gov"));
  assert.equal(usbrSource.publisher, "usbr.gov", "publisher falls back to the registrable source domain");
  const npsSource = delta.sources.find(row => row.url.includes("nps.gov"));
  assert.equal(npsSource.publisher, "National Park Service", "publisher uses the site part of a supplied page title when available");

  const claimsLedger = {
    schema: "claim-ledger.v1",
    topic: "fixture",
    access_date: "2026-10-20",
    status_definitions: {verified: "supported", disputed: "conflicting", unverifiable: "unconfirmed"},
    status_counts: {verified: 0, disputed: 0, unverifiable: 0},
    claims: [],
  };
  const sourcesLedger = {schema: "source-register.v1", topic: "fixture", access_date: "2026-10-20", source_tier_guide: "Tier 1 is primary or official.", sources: []};
  const merged = await verifyAndMergeResearchDelta({
    root,
    episode: "EP777",
    queryPlan,
    expectedQueryPlanSha256: queryPlanSha256,
    delta,
    claimsLedger,
    sourcesLedger,
    fetchImpl: async url => {
      assert.ok(url.includes("usbr.gov") || url.includes("nps.gov"));
      return new Response(`Page. ${delta.claims[0].support[0].quoted_passage}`, {status: 200, headers: {"content-type": "text/plain; charset=utf-8"}});
    },
    now: new Date("2026-10-20T12:00:00.000Z"),
  });
  assert.equal(merged.claimsLedger.claims[0].status, "verified", "the generated delta passes the existing live research validator and exact quote verifier");
  assert.equal(merged.claimsLedger.claims[0].support.length, 2);
  assert.ok(merged.sourcesLedger.sources.every(source => source.supports.includes(merged.claimsLedger.claims[0].id)));

  const onePrimaryAndWiki = buildDelta({
    episode: "EP777",
    queries: oneQuery,
    perQueryResults: [{queryId: "q-crest", pages: fixturePages({primaryCount: 1, includeWikipedia: true})}],
    queryPlanSha256,
  });
  assert.equal(onePrimaryAndWiki.claims[0].status, "unverifiable", "one primary and Wikipedia do not meet the independent two-source rule");
  assert.ok(!onePrimaryAndWiki.claims[0].support.some(row => row.source_url.includes("wikipedia.org")));
  const independent = assessClaimSources({
    claims: [{id: "fixture-claim", status: "verified", sourceIds: delta.claims[0].support.map(row => row.source_id)}],
    sources: delta.sources,
    beats: [],
  });
  assert.deepEqual(independent.violations, []);
  assert.equal(delta.sources.filter(source => delta.claims[0].support.some(row => row.source_id === source.id)).length, 2);
}

try {
  await testResearchRetrieval();
  console.log("W690N RESEARCH RETRIEVAL TESTS PASS");
} finally {
  removeTempDirSafe(root);
}
