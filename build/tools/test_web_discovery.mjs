import test from "node:test";
import assert from "node:assert/strict";
import {agencyCreditOnOwnDomain, extractWebPageEvidence, originalHostOf, parallelKeys, robotsAllows, searchWebDiscovery, tavilyKeys, webDomainClass, webPageRights} from "./lib/providers/web_discovery.mjs";

const page = (body, extra = "") => `<html><head><title>Building Hoover Dam</title>${extra}</head><body>${body}</body></html>`;
const bigImg = (src, alt) => `<img src="${src}" width="1600" alt="${alt}">`;

test("domain classes: institutional allowed, stock and social refused, others unused", () => {
  assert.equal(webDomainClass("https://www.usbr.gov/lc/hooverdam/"), "institutional");
  assert.equal(webDomainClass("https://www.nps.gov/articles/x.htm"), "institutional");
  assert.equal(webDomainClass("https://www.gettyimages.com/detail/123"), "refused");
  assert.equal(webDomainClass("https://www.pinterest.com/pin/1"), "refused");
  assert.equal(webDomainClass("https://someblog.example.com/post"), "other");
  assert.equal(originalHostOf("https://web.archive.org/web/20120520123627/http://www.usbr.gov/lc/hooverdam/faqs"), "usbr.gov");
});

test("agency site policy admits an uncredited agency page, a copyright mark or third-party credit refuses it", () => {
  const plain = extractWebPageEvidence(page(bigImg("/img/highscalers.jpg", "Men rappelling down side of the Hoover Dam.")), "https://www.nps.gov/articles/hoover.htm");
  const ok = webPageRights("https://www.nps.gov/articles/hoover.htm", plain);
  assert.equal(ok.usable, true); assert.equal(ok.reason, "agency-site-policy"); assert.equal(ok.creditLine, "National Park Service");
  const marked = extractWebPageEvidence(page(`${bigImg("/a.jpg", "dam")}<p>© 2014 Example Photo Agency. All rights reserved.</p>`), "https://www.nps.gov/a.htm");
  assert.equal(webPageRights("https://www.nps.gov/a.htm", marked).usable, false, "a copyright mark on the page refuses agency-policy admission");
  const credited = extractWebPageEvidence(page(`${bigImg("/b.jpg", "dam")}<p>Photo: Jane Smith Studios</p>`), "https://www.usbr.gov/b.html");
  assert.equal(webPageRights("https://www.usbr.gov/b.html", credited).usable, false, "a non-agency credit refuses agency-policy admission");
  const agencyCredit = extractWebPageEvidence(page(`${bigImg("/c.jpg", "dam")}<p>Photo: Bureau of Reclamation</p>`), "https://www.usbr.gov/c.html");
  assert.equal(webPageRights("https://www.usbr.gov/c.html", agencyCredit).usable, true);
  assert.equal(agencyCreditOnOwnDomain("https://www.usbr.gov/c.html", "Photo: Bureau of Reclamation")?.name, "Bureau of Reclamation");
  const other = extractWebPageEvidence(page(bigImg("/d.jpg", "dam")), "https://www.example.edu/d.html");
  assert.equal(webPageRights("https://www.example.edu/d.html", other).usable, false, "a non-agency institution needs an explicit licence statement");
  const cc = extractWebPageEvidence(page(`${bigImg("/e.jpg", "dam")}<a rel="license" href="https://creativecommons.org/licenses/by/4.0/">CC BY</a>`), "https://www.example.edu/e.html");
  assert.equal(webPageRights("https://www.example.edu/e.html", cc).license, "cc-by");
});

test("robots.txt rules are honoured for our agent and *", () => {
  const robots = "User-agent: *\nDisallow: /private/\nAllow: /private/open/\n";
  assert.equal(robotsAllows(robots, "/lc/hooverdam/"), true);
  assert.equal(robotsAllows(robots, "/private/x"), false);
  assert.equal(robotsAllows(robots, "/private/open/x"), true);
});

test("tavily key pool reads TAVILY_KEY, TAVILY_KEY2.. in order and skips empty values", () => {
  assert.deepEqual(tavilyKeys({TAVILY_KEY: "a", TAVILY_KEY3: "c", TAVILY_KEY2: " b ", TAVILY_KEY4: "", OTHER: "x"}), ["a", "b", "c"]);
});

test("search: Wikipedia subject article + keyword pages -> agency images with credit, third-party captions and furniture refused", async () => {
  const calls = [];
  const requestJson = async (url, options = {}) => {
    calls.push(String(url));
    if (String(url).includes("list=search")) return {query: {search: [{title: "Glen Canyon Dam"}, {title: "Hoover Dam"}]}};
    if (String(url).includes("prop=externallinks")) return {parse: {externallinks: ["https://www.usbr.gov/lc/hooverdam/history.html", "https://www.gettyimages.com/x"]}};
    if (String(url).includes("api.tavily.com")) {
      const key = options.headers.authorization;
      if (key === "Bearer k1") { const error = new Error("432 plan limit"); error.status = 432; throw error; }
      return {results: [{url: "https://www.nps.gov/articles/hoover.htm", title: "Building Hoover Dam"}]};
    }
    throw new Error(`unexpected ${url}`);
  };
  const html = {
    "https://www.usbr.gov/lc/hooverdam/history.html": page(`${bigImg("/images/H005.jpg", "Early work underway on Hoover Dam")}<img src="/images/loading.gif" width="1600">`),
    "https://www.nps.gov/articles/hoover.htm": page(`${bigImg("/images/highscalers.jpg", "Men rappelling down side of the Hoover Dam.")}${bigImg("/images/unlv.jpg", "Workers, courtesy of UNLV Special Collections")}`),
  };
  const result = await searchWebDiscovery("Hoover Dam construction", {limit: 10, env: {TAVILY_KEY: "k1", TAVILY_KEY2: "k2"}, requestJson, requestHtml: async url => html[url]});
  const urls = result.candidates.map(row => row.downloadUrl).sort();
  assert.deepEqual(urls, ["https://www.nps.gov/images/highscalers.jpg", "https://www.usbr.gov/images/H005.jpg"]);
  assert.equal(result.diagnostics.refused["third-party-image-credit"], 1);
  const usbr = result.candidates.find(row => row.downloadUrl.includes("H005"));
  assert.equal(usbr.creator, "U.S. Department of the Interior - Bureau of Reclamation");
  assert.equal(usbr.recordUrl, "https://www.usbr.gov/lc/hooverdam/history.html");
  assert.equal(usbr.license, "public-domain");
  assert.equal(usbr.providerMetadata.discoverySource, "wikipedia-reference");
  assert.ok(calls.some(url => url.includes("page=Hoover%20Dam") || url.includes("page=Hoover+Dam")), "the subject article (not Glen Canyon Dam) supplies the references");
  assert.equal(calls.filter(url => url.includes("api.tavily.com")).length, 2, "a quota-exhausted Tavily key rotates to the next key");
});

test("non-image media and refused domains return nothing", async () => {
  assert.equal((await searchWebDiscovery("Hoover Dam", {mediaType: "video", requestJson: async () => ({}), requestHtml: async () => ""})).candidates.length, 0);
});

test("parallel key pool: PARALLEL_API_KEY, PARALLEL_API_KEY2.. in order; an exhausted key rotates; parallel results feed pages", async () => {
  assert.deepEqual(parallelKeys({PARALLEL_API_KEY: "p1", PARALLEL_API_KEY3: "p3", PARALLEL_API_KEY2: "p2", PARALLEL_X: "no"}), ["p1", "p2", "p3"]);
  const seen = [];
  const requestJson = async (url, options = {}) => {
    if (String(url).includes("wikipedia.org")) return {query: {search: []}};
    if (String(url).includes("api.parallel.ai")) { seen.push(options.headers["x-api-key"]); if (options.headers["x-api-key"] === "p1") { const error = new Error("402 credits exhausted"); error.status = 402; throw error; } return {results: [{url: "https://www.usbr.gov/lc/hooverdam/x.html", title: "x", excerpts: []}]}; }
    throw new Error("tavily must not be called when parallel answered");
  };
  const html = page(bigImg("/images/H010.jpg", "Concrete pour, Hoover Dam"));
  const result = await searchWebDiscovery("Hoover Dam", {limit: 5, env: {PARALLEL_API_KEY: "p1", PARALLEL_API_KEY2: "p2", TAVILY_KEY: "t1"}, requestJson, requestHtml: async () => html});
  assert.deepEqual(seen, ["p1", "p2"]);
  assert.equal(result.candidates[0].providerMetadata.discoverySource, "parallel");
});

test("qualification probe measures the top image by HEAD; a non-image content type adds no technical evidence", async () => {
  const requestJson = async url => String(url).includes("api.parallel.ai") ? {results: [{url: "https://www.usbr.gov/lc/hooverdam/x.html", title: "x", excerpts: []}]} : {query: {search: []}};
  const html = page(bigImg("/images/H010.jpg", "Concrete pour, Hoover Dam"));
  const head = type => async () => ({headers: new Headers({"content-type": type, "content-length": "123456"})});
  const measured = await searchWebDiscovery("Hoover Dam", {limit: 1, env: {PARALLEL_API_KEY: "p1"}, requestJson, requestHtml: async () => html, qualificationProbe: true, requestHead: head("image/jpeg")});
  assert.equal(measured.candidates[0].technicalEvidence.mimeType, "image/jpeg");
  assert.equal(measured.candidates[0].technicalEvidence.bytes, 123456);
  const notImage = await searchWebDiscovery("Hoover Dam", {limit: 1, env: {PARALLEL_API_KEY: "p1"}, requestJson, requestHtml: async () => html, qualificationProbe: true, requestHead: head("text/html")});
  assert.notEqual(notImage.candidates[0].technicalEvidence?.mimeType, "text/html");
});

test("qualification canary (pageHosts) stays keyless: no Parallel/Tavily call even when keys are configured", async () => {
  const calls = [];
  const requestJson = async url => { calls.push(String(url)); if (String(url).includes("action=query")) return {query: {search: [{title: "Hoover Dam"}]}}; if (String(url).includes("action=parse")) return {parse: {externallinks: ["https://www.usbr.gov/lc/hooverdam/x.html"]}}; throw new Error(`unexpected ${url}`); };
  const html = page(bigImg("/images/H010.jpg", "Concrete pour, Hoover Dam"));
  const result = await searchWebDiscovery("Hoover Dam", {limit: 1, env: {PARALLEL_API_KEY: "p1", TAVILY_KEY: "t1"}, requestJson, requestHtml: async () => html, pageHosts: ["www.usbr.gov"], maxPages: 1});
  assert.equal(calls.some(url => /parallel|tavily/.test(url)), false);
  assert.equal(result.candidates.length, 1);
});
