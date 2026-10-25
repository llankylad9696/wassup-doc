import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import crypto from "node:crypto";
import {loadEnv, credential} from "./env.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const INVENTORY = path.join(ROOT, "plan/orders/W757/inventory");
const UPSTREAM = path.join(INVENTORY, "upstream");
const CACHE_FILE = path.join(INVENTORY, "http-cache.json");
const USER_AGENT = "WassupDoc-EcosystemCensus/1.0 (read-only capability inventory)";

const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
function readCachedListing(upstreamRoot, key) {
  const file = path.join(upstreamRoot, `${key}.json`);
  return fs.existsSync(file) ? readJson(file) : null;
}
async function readWithCachedFallback(fetcher, upstreamRoot, key) {
  try { return await fetcher(); }
  catch (error) {
    if (!/(?:http-(?:403|429|5\d\d)|fetch failed|timed? ?out|network)/i.test(String(error.message))) throw error;
    const snapshot = readCachedListing(upstreamRoot, key);
    if (!snapshot) throw error;
    return {...snapshot, cacheHit:true, refreshWarning:`upstream refresh deferred; retained prior fetched snapshot (${String(error.message).slice(0, 160)})`};
  }
}
const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), {recursive:true});
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
};
const clean = value => decodeEntities(String(value || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ")).trim();

function decodeEntities(value) {
  return value
    .replace(/&amp;/gi, "&").replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

function anchors(html, baseUrl) {
  return [...String(html).matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)].map(match => {
    const hrefMatch = match[1].match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const href = hrefMatch?.[1] || hrefMatch?.[2] || hrefMatch?.[3] || "";
    let url = href;
    try { url = new URL(href, baseUrl).href; } catch {}
    return {title:clean(match[2]), url};
  }).filter(row => row.title && row.url && !row.url.includes("#"));
}

function htmlSections(html, baseUrl) {
  const sections = [];
  const headings = [...String(html).matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi)];
  for (let index = 0; index < headings.length; index++) {
    const heading = clean(headings[index][1]);
    const start = headings[index].index + headings[index][0].length;
    const end = headings[index + 1]?.index ?? html.length;
    const body = html.slice(start, end);
    const records = [...body.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)].map(match => {
      const itemHtml = match[1];
      const links = anchors(itemHtml, baseUrl);
      const primary = links.find(link => !/^(source code|preview|docs|npm|use)$/i.test(link.title));
      const title = primary?.title || clean(itemHtml.replace(/<a\b[^>]*>[\s\S]*?<\/a>/gi, " ").replace(/<[^>]*>/g, " ")) || links[0]?.title || "";
      const candidate = links.find(link => githubRepo(link.url)) || links.find(link => !/remotion\.dev\/docs\/(resources|api|ai\/skills)/i.test(link.url)) || links[0];
      const visible = clean(itemHtml);
      const annotations = visible.replace(title, "").replace(/\b(?:Source code|Source Code|Source code and Preview|Preview|Docs|NPM|Use)\b/gi, "").trim();
      if (!title && !links.length) return null;
      return {title: title || links[0]?.title || visible, url:candidate?.url || baseUrl, links, description:annotations, sourceText:visible};
    }).filter(Boolean);
    if (records.length) sections.push({title:heading, records});
  }
  return sections;
}

function slug(value) {
  return String(value).toLowerCase().replace(/<[^>]*>/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function skillDescription(markdown) {
  return markdown.match(/^description:\s*["']?(.+?)["']?\s*$/mi)?.[1]?.trim() ||
    markdown.match(/^# .+\n+\n([^\n#].*)/m)?.[1]?.trim() || "Published HyperFrames agent skill.";
}

function githubRepo(url) {
  const match = String(url || "").match(/^https?:\/\/github\.com\/([^/]+)\/([^/#?]+)/i);
  return match ? `${match[1]}/${match[2].replace(/\.git$/, "")}` : null;
}

function markdownCells(line) {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map(cell => cell.trim().replace(/\\\|/g, "|"));
}

function markdownLibraryItems(markdown) {
  const lines = String(markdown || "").split(/\r?\n/);
  const items = [];
  for (let index = 0; index < lines.length - 1; index++) {
    if (!lines[index].includes("|") || !/^\s*\|?\s*:?-{2,}/.test(lines[index + 1])) continue;
    const headers = markdownCells(lines[index]).map(value => value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim());
    const nameIndex = headers.findIndex(value => /^(template|composition|component|name)$/.test(value));
    if (nameIndex < 0) continue;
    const descriptionIndex = headers.findIndex(value => /^(what it does|description|purpose)$/.test(value));
    const tagsIndex = headers.findIndex(value => /^(tags|category)$/.test(value));
    let next = index + 2;
    while (next < lines.length && lines[next].includes("|")) {
      const cells = markdownCells(lines[next]);
      const rawTitle = cells[nameIndex] || "";
      const title = clean(rawTitle.match(/\*\*([^*]+)\*\*/)?.[1] || rawTitle.split(/\s+\d{3,4}[×x]\d{3,4}|\r?\n/)[0]).replace(/[*_`]/g, "").trim();
      if (title && !/^[-:]+$/.test(title)) {
        items.push({
          name:title,
          title,
          description:clean(cells[descriptionIndex] || ""),
          tags:clean(cells[tagsIndex] || "").split(/[,/]/).map(value => value.trim()).filter(Boolean),
          rowText:lines[next],
        });
      }
      next++;
    }
    index = next - 1;
  }
  return [...new Map(items.map(row => [row.title.toLowerCase(), row])).values()];
}

function libraryPageItems(body, pageUrl, title, license) {
  const base = new URL(pageUrl);
  const lowerTitle = String(title || "").toLowerCase();
  const isCliphouse = /cliphou\.se/.test(lowerTitle) || /cliphou\.se/.test(base.hostname);
  const isRemocn = /remocn/.test(lowerTitle) || /remocn/.test(base.hostname);
  const isRemotionUI = /remotionui/.test(lowerTitle) || /remotionui/.test(base.hostname);
  const isSnapcn = /snapcn/.test(lowerTitle) || /snapcn/.test(base.hostname);
  const isRemotionBits = /remotion.?bits/.test(lowerTitle) || /remotion-bits/.test(base.hostname);
  const rows = anchors(body, pageUrl).filter(link => {
    const url = new URL(link.url);
    if (url.hostname !== base.hostname) return false;
    if (isCliphouse) return /^\/templates\/[^/]+\/?$/.test(url.pathname);
    if (isRemotionUI) return /^\/docs\/components\/[^/]+\/?$/.test(url.pathname);
    if (isRemocn) return /^\/docs\/.+/.test(url.pathname) && url.pathname.split("/").filter(Boolean).length >= 3;
    if (isSnapcn) return /^\/(?:docs|templates)\/.+/.test(url.pathname) && url.pathname.split("/").filter(Boolean).length >= 3;
    if (isRemotionBits) return /^\/docs\/reference\/[^/]+\/?$/.test(url.pathname);
    return false;
  });
  return [...new Map(rows.map(link => {
    const url = new URL(link.url);
    let name = link.title;
    if (isRemotionUI) name = name.replace(/\s+(?:Compositions|Data & media|Scenes|Maps & device|Transitions|Paths & shapes|BG Primitives)\b[\s\S]*$/i, "").trim();
    if (!name || name.length > 100) name = url.pathname.split("/").filter(Boolean).at(-1).replace(/[-_]+/g, " ");
    const row = {name, title:name, url:link.url, license:license || "UNKNOWN", tags:capabilityTagsFor(`${title} ${name}`)};
    return [`${name.toLowerCase()}|${link.url}`, row];
  }))].map(([, row]) => row);
}

function linkedLibrarySite(item) {
  if (!/(remocn|remotion.?ui|snapcn|remotion.?bits)/i.test(item.title || "")) return null;
  const links = Array.isArray(item.links) ? item.links : [];
  return links.map(link => link.url).find(url => url && !githubRepo(url) && !/remotion\.dev\//i.test(url)) || null;
}

async function readHttp(url, {cache, key, parse, fetchImpl = fetch, headers:extraHeaders = {}} = {}) {
  const previous = cache[key];
  const headers = {"user-agent":USER_AGENT, accept:"application/json, text/html, text/plain;q=0.9, */*;q=0.8", ...extraHeaders};
  if (previous?.etag) headers["if-none-match"] = previous.etag;
  if (previous?.lastModified) headers["if-modified-since"] = previous.lastModified;
  const response = await fetchImpl(url, {headers, redirect:"follow"});
  let body;
  if (response.status === 304 && previous?.snapshotPath && fs.existsSync(previous.snapshotPath)) {
    const snapshot = readJson(previous.snapshotPath);
    return {...snapshot, checkedAt:new Date().toISOString(), cacheHit:true};
  }
  if (!response.ok) throw new Error(`ecosystem-source-http-${response.status}: ${url}`);
  body = await response.text();
  const parsed = await parse(body, response, url);
  const fetchedAt = new Date().toISOString();
  const listing = {sourceUrl:url, fetchedAt, etag:response.headers.get("etag"), lastModified:response.headers.get("last-modified"), contentSha256:sha256(body), items:parsed};
  const snapshotPath = path.join(UPSTREAM, `${key}.json`);
  writeJson(snapshotPath, listing);
  cache[key] = {url, etag:listing.etag, lastModified:listing.lastModified, fetchedAt, contentSha256:listing.contentSha256, snapshotPath};
  return listing;
}

function githubHeaders(root) {
  const env = {...loadEnv(root), ...process.env};
  const token = credential(env, "GITHUB_TOKEN") || credential(env, "GH_TOKEN");
  return token ? {authorization:`Bearer ${token}`} : {};
}

function cachedGithubRecord(upstreamRoot, key) {
  const listing = readCachedListing(upstreamRoot, key);
  return listing?.items?.[0] || null;
}

async function githubCommit(repo, {cache, fetchImpl = fetch, headers = {}, upstreamRoot = UPSTREAM} = {}) {
  const key = `github-head-${slug(repo)}`;
  try {
    const listing = await readHttp(`https://api.github.com/repos/${repo}/commits?per_page=1`, {
      cache, key, fetchImpl, headers,
      parse:body => {
        const rows = JSON.parse(body);
        const sha = Array.isArray(rows) ? String(rows[0]?.sha || "") : "";
        if (!/^[a-f0-9]{40}$/i.test(sha)) throw new Error(`ecosystem-source-github-commit-invalid: ${repo}`);
        return [{sha}];
      },
    });
    return {sha:listing.items[0].sha, fetchedAt:listing.fetchedAt, sourceUrl:listing.sourceUrl};
  } catch (apiError) {
    try {
      const atom = await readHttp(`https://github.com/${repo}/commits.atom`, {
        cache, key:`github-head-atom-${slug(repo)}`, fetchImpl,
        parse:body => {
          const match = body.match(/(?:Grit::Commit\/|\/commit\/)([a-f0-9]{40})/i);
          if (!match) throw new Error(`ecosystem-source-github-commit-invalid: ${repo}`);
          return [{sha:match[1]}];
        },
      });
      return {sha:atom.items[0].sha, fetchedAt:atom.fetchedAt, sourceUrl:atom.sourceUrl};
    } catch {
      const snapshot = cachedGithubRecord(upstreamRoot, key) || cachedGithubRecord(upstreamRoot, `github-head-atom-${slug(repo)}`);
      if (snapshot?.sha) return {...snapshot, fetchedAt:snapshot.fetchedAt || null, sourceUrl:snapshot.sourceUrl || `https://github.com/${repo}`};
      throw apiError;
    }
  }
}

function normalizedSpdx(value) {
  const license = String(value || "").trim().toUpperCase().replace(/_/g, "-").replace(/\s+/g, " ");
  if (license === "BSD 2-CLAUSE" || license === "BSD-2-CLAUSE") return "BSD-2-Clause";
  if (license === "BSD 3-CLAUSE" || license === "BSD-3-CLAUSE") return "BSD-3-Clause";
  if (license === "CC0" || license === "CC0 1.0 UNIVERSAL" || license === "CC0-1.0") return "CC0-1.0";
  if (license === "MIT NO ATTRIBUTION" || license === "MIT-0") return "MIT-0";
  if (license === "APACHE 2.0" || license === "APACHE-2.0") return "Apache-2.0";
  if (["MIT", "ISC", "UNLICENSE"].includes(license)) return license === "UNLICENSE" ? "Unlicense" : license;
  return null;
}

function licenseFromText(text) {
  const body = String(text || "");
  const upper = body.toUpperCase();
  if (/\bNON[ -]?COMMERCIAL\b|\bNC[- ]?4\.0\b|NOT BE USED FOR COMMERCIAL PURPOSES/.test(upper)) return "NON-COMMERCIAL";
  if (/CC0 1\.0 UNIVERSAL|CREATIVE COMMONS ZERO/.test(upper)) return "CC0-1.0";
  if (/THIS IS FREE AND UNENCUMBERED SOFTWARE|THE UNLICENSE/.test(upper)) return "Unlicense";
  if (/APACHE LICENSE\s*\n\s*VERSION 2\.0|APACHE-2\.0/.test(upper)) return "Apache-2.0";
  if (/MIT NO ATTRIBUTION|NO ATTRIBUTION IS REQUIRED/.test(upper)) return "MIT-0";
  if (/PERMISSION IS HEREBY GRANTED, FREE OF CHARGE/.test(upper) && /THE ABOVE COPYRIGHT NOTICE AND THIS PERMISSION NOTICE/.test(upper)) return "MIT";
  if (/PERMISSION TO USE, COPY, MODIFY, AND\/OR DISTRIBUTE/.test(upper)) return "ISC";
  if (/REDISTRIBUTION AND USE IN SOURCE AND BINARY FORMS/.test(upper) && /NEITHER THE NAME/.test(upper)) return "BSD-3-Clause";
  if (/REDISTRIBUTION AND USE IN SOURCE AND BINARY FORMS/.test(upper)) return "BSD-2-Clause";
  return null;
}

export function classifyRepositoryLicenseText(text) {
  return licenseFromText(text);
}

async function readRawAtCommit(repo, sha, relativePath, {fetchImpl = fetch} = {}) {
  const encodedPath = relativePath.split("/").map(encodeURIComponent).join("/");
  const url = `https://raw.githubusercontent.com/${repo}/${sha}/${encodedPath}`;
  const response = await fetchImpl(url, {headers:{"user-agent":USER_AGENT}, redirect:"follow"});
  if (response.status === 404) return {text:null, url};
  if (!response.ok) throw new Error(`ecosystem-source-github-file-http-${response.status}: ${repo}/${relativePath}`);
  return {text:await response.text(), url};
}

async function resolveGithubRepositoryLicense(repo, {cache, fetchImpl = fetch, headers = {}, upstreamRoot = UPSTREAM} = {}) {
  const commit = await githubCommit(repo, {cache, fetchImpl, headers, upstreamRoot});
  const commitKey = `github-license-v2-${slug(repo)}-${commit.sha}`;
  const existing = cachedGithubRecord(upstreamRoot, commitKey);
  if (existing) return existing;
  const evidenceBase = `https://github.com/${repo}/commit/${commit.sha}`;
  const licensePaths = ["LICENSE", "LICENSE.md", "LICENSE.txt", "license", "license.md", "license.txt", "LICENCE", "LICENCE.md", "LICENCE.txt", "licence", "licence.md", "licence.txt", "COPYING", "COPYING.md", "COPYING.LESSER", "LICENSE-MIT", "MIT-LICENSE", "UNLICENSE", "Unlicense"];
  let record = null;
  try {
    const apiLicense = await readHttp(`https://api.github.com/repos/${repo}/license?ref=${commit.sha}`, {
      cache, key:`github-license-api-v2-${slug(repo)}-${commit.sha}`, fetchImpl, headers,
      parse:body => {
        const value = JSON.parse(body);
        return [{spdxId:String(value.license?.spdx_id || "NOASSERTION"), path:String(value.path || "LICENSE"), htmlUrl:String(value.html_url || "")}];
      },
    });
    const item = apiLicense.items[0];
    const spdx = normalizedSpdx(item.spdxId);
    const state = spdx ? spdx : item.spdxId === "NOASSERTION" ? null : item.spdxId;
    if (state) record = {license:state, licenseEvidence:item.htmlUrl || `${evidenceBase}/${item.path}`, commitSha:commit.sha, licenseFetchedAt:apiLicense.fetchedAt};
    else {
      const file = await readRawAtCommit(repo, commit.sha, item.path, {fetchImpl});
      const parsed = licenseFromText(file.text);
      record = {license:parsed || "CUSTOM", licenseEvidence:file.url, commitSha:commit.sha, licenseFetchedAt:new Date().toISOString()};
    }
  } catch (error) {
    const rateLimited = /ecosystem-source-http-(?:403|429)/i.test(String(error.message));
    if (!rateLimited && !/ecosystem-source-http-404/i.test(String(error.message))) {
      // Fall through to the immutable raw file checks below; a transient API failure is not evidence of no licence.
    }
  }
  if (!record) {
    let foundLicenseFile = false;
    for (const fileName of licensePaths) {
      const file = await readRawAtCommit(repo, commit.sha, fileName, {fetchImpl});
      if (file.text === null) continue;
      foundLicenseFile = true;
      record = {license:licenseFromText(file.text) || "CUSTOM", licenseEvidence:file.url, commitSha:commit.sha, licenseFetchedAt:new Date().toISOString()};
      break;
    }
    if (!foundLicenseFile) {
      const manifest = await readRawAtCommit(repo, commit.sha, "package.json", {fetchImpl});
      if (manifest.text === null) {
        record = {license:"NONE", licenseEvidence:`${evidenceBase} (no LICENSE file or package.json)`, commitSha:commit.sha, licenseFetchedAt:new Date().toISOString()};
      } else {
        let declared = "";
        try {
          const pkg = JSON.parse(manifest.text);
          declared = typeof pkg.license === "string" ? pkg.license : String(pkg.license?.type || "");
        } catch {
          record = {license:"UNKNOWN", licenseEvidence:`${manifest.url} (package.json is malformed)`, commitSha:commit.sha, licenseFetchedAt:new Date().toISOString()};
        }
        if (!record) {
          const seeFile = declared.match(/^SEE LICENSE IN\s+(.+)$/i)?.[1]?.trim();
          if (seeFile) {
            const file = await readRawAtCommit(repo, commit.sha, seeFile, {fetchImpl});
            record = {license:licenseFromText(file.text) || "CUSTOM", licenseEvidence:file.url, commitSha:commit.sha, licenseFetchedAt:new Date().toISOString()};
          } else {
            const normalized = normalizedSpdx(declared);
            record = {license:normalized || (declared ? declared.toUpperCase() === "UNLICENSED" ? "UNLICENSED" : "CUSTOM" : "NONE"),
              licenseEvidence:manifest.url, commitSha:commit.sha, licenseFetchedAt:new Date().toISOString()};
          }
        }
      }
    }
  }
  const listing = {sourceUrl:`https://api.github.com/repos/${repo}/license?ref=${commit.sha}`, fetchedAt:record.licenseFetchedAt, items:[record]};
  writeJson(path.join(upstreamRoot, `${commitKey}.json`), listing);
  cache[commitKey] = {url:listing.sourceUrl, fetchedAt:listing.fetchedAt, snapshotPath:path.join(upstreamRoot, `${commitKey}.json`)};
  return record;
}

export function nonInstallableReason(row) {
  if (row?.ecosystem !== "remotion") return null;
  const section = String(row.section || "").toLowerCase();
  const title = String(row.title || row.name || "").toLowerCase();
  const url = String(row.url || row.sourceUrl || "").toLowerCase();
  if (/products/.test(section)) return "Commercial product or SaaS listing; no reusable source package is listed.";
  if (/youtu\.be|youtube\.com|loom\.com|vimeo\.com/.test(url)) return "Showcase or tutorial video; no installable source package is listed.";
  if (/tutorials|blog posts|humans|see also/.test(section)) return "Editorial, people, support, or discovery page; no installable source package is listed.";
  if (/remotion\.dev\/(?:docs\/|elements\/)/.test(url) || /(?:npmjs\.com|registry\.npmjs\.org)/.test(url)) return null;
  if (row.repository || row.libraryRepository) return null;
  if (/^https?:\/\/github\.com\//.test(url)) return null;
  if (/remotion\.dev\/(?:experts|success-stories|discord)/.test(url)) return "Remotion community or success-story page; no installable source package is listed.";
  if (/\b(?:paid|subscription|saas|software as a service)\b/.test(`${section} ${title}`)) return "Paid product or SaaS listing; no reusable source package is listed.";
  if (url) return "Website listing without a source repository or installable package reference.";
  return "No source repository or installable package reference is listed.";
}

async function fetchGithubTree(repo, {cache, fetchImpl = fetch} = {}) {
  const url = `https://api.github.com/repos/${repo}/git/trees/HEAD?recursive=1`;
  const key = `github-tree-v2-${slug(repo)}`;
  const listing = await readHttp(url, {cache, key, fetchImpl, parse:body => {
    const parsed = JSON.parse(body);
    if (!Array.isArray(parsed.tree)) throw new Error(`ecosystem-source-github-tree-invalid: ${repo}`);
    return parsed.tree.map(row => ({path:row.path, type:row.type, url:row.url}));
  }});
  const items = listing.items.filter(row => {
    if (repo === "heygen-com/hyperframes") return /^skills\/[^/]+\/SKILL\.md$/.test(row.path) || /^registry\/examples\/[^/]+\/(?:registry-item\.json|index\.html)$/.test(row.path);
    return /^(?:src\/)?(?:templates|components|blocks|examples|compositions|elements)\/[^/]+(?:\/[^/]+)?$/.test(row.path) ||
      /^remotion\/[^/]+\.(?:tsx?|jsx?)$/i.test(row.path);
  });
  const compact = {...listing, items};
  writeJson(path.join(UPSTREAM, `${key}.json`), compact);
  return compact;
}

async function fetchGithubReadme(repo, branch, {cache, fetchImpl = fetch} = {}) {
  const url = `https://raw.githubusercontent.com/${repo}/${encodeURIComponent(branch || "HEAD")}/README.md`;
  try {
    return await readHttp(url, {cache, key:`github-readme-${slug(repo)}`, fetchImpl, parse:body => [{markdown:body}]});
  } catch {
    return null;
  }
}

async function fetchGithubRepo(repo, {cache, fetchImpl = fetch} = {}) {
  const url = `https://api.github.com/repos/${repo}`;
  return readHttp(url, {cache, key:`github-repo-${slug(repo)}`, fetchImpl, parse:body => {
    const row = JSON.parse(body);
    return [{name:row.full_name, license:row.license?.spdx_id || "UNKNOWN", defaultBranch:row.default_branch, htmlUrl:row.html_url, description:row.description || ""}];
  }});
}

async function fetchHyperframesExampleMetadata(row, {cache, fetchImpl = fetch} = {}) {
  const url = `https://raw.githubusercontent.com/heygen-com/hyperframes/main/registry/examples/${row.name}/registry-item.json`;
  const metadata = await readHttp(url, {cache, key:`hyperframes-example-${slug(row.name)}`, fetchImpl, parse:body => [JSON.parse(body)]});
  return {...row, ...(metadata.items[0] || {}), name:row.name, type:"example", title:metadata.items[0]?.title || row.title || row.name,
    description:metadata.items[0]?.description || row.description || "", tags:metadata.items[0]?.tags || row.tags || [],
    license:metadata.items[0]?.license || "Apache-2.0", url:`https://hyperframes.app/examples/${row.name}`, sourceUrl:metadata.sourceUrl,
    metadataFetchedAt:metadata.fetchedAt};
}

async function fetchSkillBodies(tree, {cache, fetchImpl = fetch} = {}) {
  const files = tree.items.filter(row => /^skills\/[^/]+\/SKILL\.md$/.test(row.path));
  const skills = [];
  for (const file of files) {
    const url = `https://raw.githubusercontent.com/heygen-com/hyperframes/main/${file.path}`;
    const result = await readHttp(url, {cache, key:`skill-${slug(file.path)}`, fetchImpl, parse:body => [{markdown:body}]});
    const markdown = result.items[0]?.markdown || "";
    const name = markdown.match(/^name:\s*["']?([^\r\n"']+)/mi)?.[1]?.trim() || file.path.split("/")[1];
    const description = skillDescription(markdown);
    skills.push({name, title:name.replace(/-/g, " "), description, url, path:file.path, markdown, license:"Apache-2.0", sourceFetchedAt:result.fetchedAt});
  }
  return skills;
}

function collectMediaCapabilities(skill) {
  if (!skill || !/media-use/.test(skill.name)) return [];
  const capabilityTerms = [
    ["music", ["music", "soundtrack", "score"]], ["sfx", ["sound effect", "sfx"]],
    ["images", ["image", "photo", "still"]], ["icons", ["icon"]], ["logos", ["logo"]],
    ["voiceover", ["voiceover", "voice over", "tts"]], ["avatar", ["avatar", "presenter"]],
    ["generated-video", ["generated video", "video generation", "video model"]], ["transcript", ["transcript", "transcription", "caption"]],
    ["cutout", ["cutout", "remove background", "matting"]], ["color-grade", ["grade", "color"]],
    ["look", ["look", "style", "styl"]],
  ];
  const body = skill.markdown.toLowerCase();
  return capabilityTerms.filter(([, terms]) => terms.some(term => body.includes(term))).map(([tag]) => ({id:`media-use-${tag}`, title:`Media use: ${tag.replace(/-/g, " ")}`, description:`Media-use skill capability: ${tag.replace(/-/g, " ")}.`, tags:[tag], url:skill.url, license:"Apache-2.0", sourceFetchedAt:skill.sourceFetchedAt}));
}

function parseCliFeatures(help, docs) {
  const records = [];
  let section = "CLI";
  for (const line of String(help).split(/\r?\n/)) {
    const header = line.match(/^([A-Za-z &]+):\s*$/);
    if (header) { section = header[1].trim(); continue; }
    const command = line.match(/^\s{2}([a-z][a-z0-9-]+)\s{2,}(.+)$/i);
    if (!command || ["Usage", "Examples"].includes(command[1])) continue;
    records.push({id:`cli-${command[1]}`, title:`${command[1]} — ${command[2].trim()}`, command:command[1], section, description:command[2].trim(), tags:[`cli-${slug(section)}`]});
  }
  const docText = typeof docs === "string" ? docs : String(docs?.text || "");
  const docCommands = new Set([
    ...[...docText.matchAll(/^###\s+`?([a-z][a-z0-9-]+)`?/gim)].map(match => match[1]),
    ...(Array.isArray(docs?.headings) ? docs.headings : []).map(value => String(value).trim().match(/^([a-z][a-z0-9-]+)$/i)?.[1]?.toLowerCase()).filter(Boolean),
  ]);
  for (const command of docCommands) {
    if (!records.some(row => row.command === command)) records.push({id:`cli-${command}`, title:`${command} (documented CLI feature)`, command, section:"Documented features", description:`Feature documented by the live HyperFrames CLI reference: ${command}.`, tags:["cli-feature"]});
  }
  return records;
}

function parseRegistryManifest(body, fallbackRows = []) {
  const parsed = JSON.parse(body);
  const raw = Array.isArray(parsed) ? parsed : parsed.items || parsed.registryItems || parsed.blocks && Object.values(parsed.blocks).flat() || [];
  if (!Array.isArray(raw)) throw new Error("hyperframes-registry-manifest-unrecognized");
  const fallback = new Map(fallbackRows.map(row => [row.name, row]));
  return raw.map(entry => {
    const name = entry.name || entry.id;
    const prior = fallback.get(name) || {};
    const type = String(entry.type || prior.type || "component").replace(/^hyperframes:/, "").toLowerCase();
    return {...prior, ...entry, name, type, title:entry.title || prior.title || name,
      description:entry.description || prior.description || "", tags:entry.tags || prior.tags || [],
      url:type === "example" ? `https://hyperframes.app/examples/${name}` : `https://hyperframes.app/catalog/${type === "block" ? "blocks" : "components"}/${name}`};
  });
}

function assertLiveSourceCoverage({registry, cliFeatures, skills, mediaCapabilities, resourceSections, resourceRecords, elements, packages, remotionSkills}) {
  const registryTypes = new Set(registry.map(row => row.type));
  if (!registry.length || !["block", "component", "example"].every(type => registryTypes.has(type))) throw new Error("ecosystem-source-hyperframes-registry-incomplete");
  if (cliFeatures.length < 10) throw new Error("ecosystem-source-hyperframes-cli-incomplete");
  if (!skills.some(row => row.name === "media-use") || !mediaCapabilities.length) throw new Error("ecosystem-source-hyperframes-media-skills-incomplete");
  const sections = new Set(resourceSections.map(row => row.title.toLowerCase().replace(/[^a-z]+/g, "").replace(/​/g, "")));
  for (const expected of ["templates", "integrations", "effects", "animationhelpers", "fullprojects", "examples", "components"]) {
    if (![...sections].some(section => section.includes(expected))) throw new Error(`ecosystem-source-remotion-resource-section-missing: ${expected}`);
  }
  if (elements.length < 30) throw new Error(`ecosystem-source-remotion-elements-incomplete: ${elements.length}`);
  if (packages.length < 40) throw new Error(`ecosystem-source-remotion-api-packages-incomplete: ${packages.length}`);
  if (remotionSkills.length < 10) throw new Error(`ecosystem-source-remotion-skills-incomplete: ${remotionSkills.length}`);
  if (resourceRecords.length < 50) throw new Error(`ecosystem-source-remotion-resources-incomplete: ${resourceRecords.length}`);
  for (const [pattern, minimum] of [[/rendercomp/i, 50], [/swiftclip/i, 30], [/cliphou\.se/i, 50], [/remocn/i, 30], [/remotionui/i, 10], [/snapcn/i, 10], [/remotion.?bits/i, 3]]) {
    const library = resourceRecords.find(row => pattern.test(row.title));
    if (library && (library.children || []).length < minimum) throw new Error(`ecosystem-source-remotion-library-incomplete: ${library.title} (${(library.children || []).length}/${minimum})`);
  }
}

async function npmLicense(packageName, {cache, fetchImpl = fetch} = {}) {
  const encoded = packageName.replace("/", "%2f");
  const url = `https://registry.npmjs.org/${encoded}/latest`;
  try {
    const listing = await readHttp(url, {cache, key:`npm-${slug(packageName)}`, fetchImpl, parse:body => {
      const row = JSON.parse(body);
      return [{name:packageName, version:row.version, license:typeof row.license === "string" ? row.license : row.license?.type || "UNKNOWN", description:row.description || ""}];
    }});
    return {...(listing.items[0] || {name:packageName, license:"UNKNOWN"}), metadataUrl:listing.sourceUrl, metadataFetchedAt:listing.fetchedAt};
  } catch (error) {
    return {name:packageName, license:"UNKNOWN", licenseEvidence:`NPM package metadata unavailable: ${String(error.message).slice(0, 160)}`};
  }
}

async function fetchLibraryChildren(item, {cache, fetchImpl = fetch, upstreamRoot = UPSTREAM} = {}) {
  const title = String(item.title || "");
  const explicitLicense = String(item.sourceText || "").match(/\b(MIT-0|MIT|Apache-2\.0|MPL-2\.0|GPL-[0-9.]+|CC-BY(?:-SA)?-[0-9.]+|proprietary|commercial)\b/i)?.[1];
  if (!item.license && explicitLicense) item.license = explicitLicense;
  const repo = githubRepo(item.url);
  if (repo) {
    const treeKey = `github-tree-v2-${slug(repo)}`;
    const repoKey = `github-repo-${slug(repo)}`;
    const [tree, metadata] = await Promise.all([
      readWithCachedFallback(() => fetchGithubTree(repo, {cache, fetchImpl}), upstreamRoot, treeKey),
      readWithCachedFallback(() => fetchGithubRepo(repo, {cache, fetchImpl}), upstreamRoot, repoKey),
    ]);
    if (tree.refreshWarning || metadata.refreshWarning) item.sourceRefreshWarning = tree.refreshWarning || metadata.refreshWarning;
    const branch = metadata.items[0]?.defaultBranch || "HEAD";
    const readme = await fetchGithubReadme(repo, branch, {cache, fetchImpl});
    const license = metadata.items[0]?.license || "UNKNOWN";
    item.license = license;
    item.repository = `https://github.com/${repo}`;
    item.repositoryTreeFetchedAt = tree.fetchedAt;
    item.readmeFetchedAt = readme?.fetchedAt || null;
    const paths = tree.items.filter(row => row.type === "tree" || row.type === "blob").map(row => row.path);
    const listed = markdownLibraryItems(readme?.items?.[0]?.markdown || "");
    let repositoryChildren;
    if (listed.length) {
      repositoryChildren = listed.map(child => {
        const commandId = markdownCells(child.rowText).at(-1)?.match(/render\s+--\s+([a-z0-9]+(?:-[a-z0-9]+)*)/i)?.[1];
        const childSlug = slug(commandId || child.title);
        const path = paths.find(value => value === `src/components/${childSlug}` || value === `src/components/${childSlug}/index.tsx`) ||
          paths.find(value => value.toLowerCase().endsWith(`/${childSlug}.tsx`));
        const url = path ? `https://github.com/${repo}/tree/${encodeURIComponent(branch)}/${path}` : `https://github.com/${repo}`;
        return {...child, path:path || null, url, repository:`https://github.com/${repo}`, license, sourceFetchedAt:readme.fetchedAt};
      });
    } else {
      const itemPaths = paths.filter(value => /^(?:src\/)?(?:templates|components|blocks|examples|compositions|elements)\/[^/]+$/.test(value));
      repositoryChildren = itemPaths.map(value => ({name:value.split("/").at(-1), title:value.split("/").at(-1), path:value, url:`https://github.com/${repo}/tree/${encodeURIComponent(branch)}/${value}`, repository:`https://github.com/${repo}`, license, sourceFetchedAt:tree.fetchedAt}));
    }
    const siteUrl = linkedLibrarySite(item);
    if (siteUrl) {
      const site = await readHttp(siteUrl, {cache, key:`library-site-${slug(title)}`, fetchImpl, parse:body => libraryPageItems(body, siteUrl, title, license)});
      const siteChildren = site.items.map(child => ({...child, parentTitle:title, sourceFetchedAt:site.fetchedAt}));
      item.libraryWebsiteUrl = siteUrl;
      item.libraryWebsiteFetchedAt = site.fetchedAt;
      item.children = siteChildren.length >= 10 ? siteChildren : [...repositoryChildren, ...siteChildren];
    } else {
      item.children = repositoryChildren;
    }
    return item;
  }

  const isCollection = /(cliphou\.se|remocn|remotion.?bits|remotionui|snapcn)/i.test(item.url || "") || /(cliphou\.se|remocn|remotion.?bits|remotionui|snapcn)/i.test(title);
  if (!isCollection) return item;

  const pageUrl = item.url;
  const listing = await readHttp(pageUrl, {cache, key:`library-${slug(title)}`, fetchImpl, parse:body => {
    const links = anchors(body, pageUrl);
    const libraryRepo = links.map(link => githubRepo(link.url)).find(Boolean);
    if (libraryRepo) item.libraryRepository = `https://github.com/${libraryRepo}`;
    return libraryPageItems(body, pageUrl, title, item.license || "UNKNOWN");
  }});
  if (item.libraryRepository && !item.license) {
    const repoName = githubRepo(item.libraryRepository);
    const metadata = await readWithCachedFallback(() => fetchGithubRepo(repoName, {cache, fetchImpl}), upstreamRoot, `github-repo-${slug(repoName)}`);
    item.license = metadata.items[0]?.license || "UNKNOWN";
    if (metadata.refreshWarning) item.sourceRefreshWarning = metadata.refreshWarning;
  }
  if (!item.license) item.license = "UNKNOWN";
  const children = listing.items;
  if (children.length) item.children = children.map(child => ({...child, license:item.license, sourceFetchedAt:listing.fetchedAt, parentTitle:title}));
  item.libraryListingFetchedAt = listing.fetchedAt;
  item.libraryListingUrl = pageUrl;
  return item;
}

export function capabilityTagsFor(value) {
  const text = String(value || "").toLowerCase();
  const patterns = [
    ["map-flyover", /map|globe|geograph|route|cesium|mapbox|maplibre/], ["3d-model", /3d|three|model|gltf|glb|r3f|spline/],
    ["chart", /chart|data|graph|statistic|bar race|d3/], ["transition", /transition|wipe|cut|reveal|morph/],
    ["caption", /caption|subtitle|transcript|lower third/], ["grade", /grade|color|colour|lut|look/], ["cutout", /cutout|matting|background removal|greenscreen/],
    ["tts", /text.to.speech|voiceover|voice over|tts|speech/], ["audio-viz", /audio|music|waveform|spectrum|oscilloscope|audiogram/],
    ["text-animation", /text|type|typograph|kinetic/], ["image-motion", /image|photo|still|parallax|camera|zoom|pan/],
    ["overlay", /overlay|lower.third|annotation|callout|pointer|marker/], ["effects", /effect|noise|glitch|blur|grain|shader|distort/],
    ["audio", /audio|music|sound|sfx/], ["rendering", /render|renderer|encoding|ffmpeg/], ["transcription", /whisper|transcrib|caption/],
    ["authoring", /author|studio|component|player|editor|template|composition/], ["media-processing", /media|video|image|gif|matting|codec/],
  ];
  return [...new Set(patterns.filter(([, pattern]) => pattern.test(text)).map(([tag]) => tag))];
}

export async function fetchEcosystemSources({root = ROOT, now = new Date(), fetchImpl = fetch} = {}) {
  const inventoryRoot = path.join(root, "plan/orders/W757/inventory");
  const upstreamRoot = path.join(inventoryRoot, "upstream");
  fs.mkdirSync(upstreamRoot, {recursive:true});
  const cachePath = path.join(inventoryRoot, "http-cache.json");
  const cache = fs.existsSync(cachePath) ? readJson(cachePath) : {};
  const ghHeaders = githubHeaders(root);

  const cliFile = path.join(root, "node_modules/hyperframes/bin/hyperframes.mjs");
  const cliPackage = path.join(root, "node_modules/hyperframes/package.json");
  if (!fs.existsSync(cliFile) || !fs.existsSync(cliPackage)) throw new Error("ecosystem-source-hyperframes-pinned-cli-missing");
  const cliVersion = readJson(cliPackage).version;
  const helpPath = path.join(upstreamRoot, "hyperframes-cli-help.json");
  const pinnedPath = path.join(upstreamRoot, "hyperframes-pinned-catalog.json");
  let cliHelp = fs.existsSync(helpPath) ? readJson(helpPath) : null;
  let pinnedCatalog = fs.existsSync(pinnedPath) ? readJson(pinnedPath) : null;
  if (!cliHelp || !pinnedCatalog || cliHelp.pinnedVersion !== cliVersion || pinnedCatalog.pinnedVersion !== cliVersion) {
    const helpRun = spawnSync(process.execPath, [cliFile, "--help"], {cwd:root, encoding:"utf8", timeout:30000, windowsHide:true});
    const catalogRun = spawnSync(process.execPath, [cliFile, "catalog", "--json"], {cwd:root, encoding:"utf8", timeout:180000, maxBuffer:32 * 1024 * 1024, windowsHide:true});
    if (helpRun.status !== 0 || catalogRun.status !== 0) {
      const detail = catalogRun.error?.message || catalogRun.stderr || `status=${catalogRun.status} signal=${catalogRun.signal || "none"} bytes=${catalogRun.stdout?.length || 0}`;
      throw new Error(`ecosystem-source-hyperframes-cli-failed: ${String(detail).slice(0, 500)}`);
    }
    const pinnedItems = JSON.parse(catalogRun.stdout);
    if (!Array.isArray(pinnedItems) || !pinnedItems.length) throw new Error("ecosystem-source-hyperframes-cli-catalog-empty");
    cliHelp = {sourceUrl:"node_modules/hyperframes/bin/hyperframes.mjs --help", fetchedAt:now.toISOString(), pinnedVersion:cliVersion, contentSha256:sha256(helpRun.stdout), text:helpRun.stdout};
    pinnedCatalog = {sourceUrl:"node_modules/hyperframes/bin/hyperframes.mjs catalog --json", fetchedAt:now.toISOString(), pinnedVersion:cliVersion, contentSha256:sha256(catalogRun.stdout), items:pinnedItems};
    writeJson(helpPath, cliHelp);
    writeJson(pinnedPath, pinnedCatalog);
  }
  const pinnedItems = pinnedCatalog.items;
  if (!Array.isArray(pinnedItems) || !pinnedItems.length) throw new Error("ecosystem-source-hyperframes-cli-catalog-empty");

  const registry = await readHttp("https://raw.githubusercontent.com/heygen-com/hyperframes/main/registry/registry.json", {cache, key:"hyperframes-registry", fetchImpl, parse:body => parseRegistryManifest(body, pinnedItems)});
  registry.items = await Promise.all(registry.items.map(async row => {
    const item = row.type === "example" ? await fetchHyperframesExampleMetadata(row, {cache, fetchImpl}) : {...row, license:row.license || "Apache-2.0"};
    return {...item, sourceFetchedAt:registry.fetchedAt};
  }));
  const cliDocs = await readHttp("https://hyperframes.app/docs/5-packages/cli", {cache, key:"hyperframes-cli-docs-v3", fetchImpl, parse:body => [{
    text:clean(body), headings:[...body.matchAll(/<h[2-4]\b[^>]*id=["']([^"']+)["'][^>]*>([\s\S]*?)<\/h[2-4]>/gi)].map(match => clean(match[2]) || match[1]),
    packageLinks:anchors(body, "https://hyperframes.app/docs/5-packages/cli").filter(row => /^https:\/\/hyperframes\.app\/docs\/5-packages\/(?:producer|engine|studio|core)\/?$/i.test(row.url)),
  }]});
  const hyperframesRepoKey = `github-repo-${slug("heygen-com/hyperframes")}`;
  const hyperframesRepo = await readWithCachedFallback(() => fetchGithubRepo("heygen-com/hyperframes", {cache, fetchImpl}), upstreamRoot, hyperframesRepoKey);
  const hyperframesLicense = hyperframesRepo.items[0]?.license || "UNKNOWN";
  const hyperframesDocPages = [
    {name:"hyperframes", title:"hyperframes CLI package", url:cliDocs.sourceUrl, description:cliDocs.items[0]?.text?.slice(0, 500) || "HyperFrames command-line package documentation.", license:hyperframesLicense, sourceFetchedAt:cliDocs.fetchedAt},
    ...[...new Map((cliDocs.items[0]?.packageLinks || []).map(row => [row.url, row])).values()].map(row => ({
      name:`@hyperframes/${new URL(row.url).pathname.split("/").at(-1)}`,
      title:`@hyperframes/${new URL(row.url).pathname.split("/").at(-1)}`,
      url:row.url, license:hyperframesLicense,
    })),
  ];
  await Promise.all(hyperframesDocPages.slice(1).map(async row => {
    const page = await readHttp(row.url, {cache, key:`hyperframes-package-${slug(row.name)}`, fetchImpl, parse:body => [{text:clean(body).slice(0, 5000)}]});
    row.description = page.items[0]?.text?.slice(0, 500) || `HyperFrames ${row.name} package documentation.`;
    row.sourceFetchedAt = page.fetchedAt;
  }));
  if (hyperframesDocPages.length < 5) throw new Error(`ecosystem-source-hyperframes-doc-packages-incomplete: ${hyperframesDocPages.length}`);
  writeJson(path.join(upstreamRoot, "hyperframes-doc-packages.json"), {sourceUrl:cliDocs.sourceUrl, fetchedAt:cliDocs.fetchedAt, items:hyperframesDocPages});
  const skillTree = await readWithCachedFallback(() => fetchGithubTree("heygen-com/hyperframes", {cache, fetchImpl}), upstreamRoot, `github-tree-v2-${slug("heygen-com/hyperframes")}`);
  const skills = (await fetchSkillBodies(skillTree, {cache, fetchImpl})).map(row => ({...row, license:hyperframesLicense}));
  const media = skills.find(row => row.name === "media-use");
  const hyperframes = skills.filter(row => ["hyperframes", "hyperframes-cli", "hyperframes-registry", "media-use", "figma", "slideshow", "remotion-to-hyperframes", "hyperframes-keyframes"].includes(row.name));
  const mediaCapabilities = collectMediaCapabilities(media);
  const skillListing = {sourceUrl:"https://github.com/heygen-com/hyperframes/tree/main/skills", fetchedAt:now.toISOString(), items:hyperframes.map(({markdown, ...row}) => row), mediaCapabilities:mediaCapabilities.map(row => ({...row, license:"Apache-2.0"}))};
  writeJson(path.join(upstreamRoot, "hyperframes-skills.json"), skillListing);

  const resourcesUrl = "https://www.remotion.dev/docs/resources";
  const elementsUrl = "https://www.remotion.dev/elements";
  const apiUrl = "https://www.remotion.dev/docs/api";
  const skillsUrl = "https://www.remotion.dev/docs/ai/skills";
  const [resources, elements, api, remotionSkills] = await Promise.all([
    readHttp(resourcesUrl, {cache, key:"remotion-resources-v4", fetchImpl, parse:body => htmlSections(body, resourcesUrl)}),
    readHttp(elementsUrl, {cache, key:"remotion-elements-v4", fetchImpl, parse:body => {
      const headings = [...body.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi)];
      const rows = [];
      for (let index = 0; index < headings.length; index++) {
        const category = clean(headings[index][1]);
        const start = headings[index].index + headings[index][0].length;
        const end = headings[index + 1]?.index ?? body.length;
        const seen = new Set();
        for (const link of anchors(body.slice(start, end), elementsUrl)) {
          if (!/^https:\/\/www\.remotion\.dev\/elements\/(?:[^/?#]+\/)?[^/?#]+\/?$/.test(link.url) || /^use$/i.test(link.title) || seen.has(link.url)) continue;
          seen.add(link.url);
          rows.push({...link, category, tags:capabilityTagsFor(`${category} ${link.title}`)});
        }
      }
      return rows;
    }}),
    readHttp(apiUrl, {cache, key:"remotion-api", fetchImpl, parse:body => {
      const records = anchors(body, apiUrl).filter(row => /^@remotion\//.test(row.title));
      return [...new Map(records.map(row => [row.title, row])).values()];
    }}),
    readHttp(skillsUrl, {cache, key:"remotion-skills", fetchImpl, parse:body => {
      const records = anchors(body, skillsUrl).filter(row => /^\/remotion-[a-z0-9-]+$/.test(row.title));
      return [...new Map(records.map(row => [row.title.slice(1), {...row, description:"Remotion-published agent skill."}])).values()];
    }}),
  ]);

  const resourceRecords = resources.items.flatMap(section => section.records.map(row => ({...row, section:section.title, sourceFetchedAt:resources.fetchedAt})));
  const explicitThirdParty = /(rendercomp|swiftclip|cliphou|remotion bits|remocn|onda|remotionui|snapcn)/i;
  for (const item of resourceRecords) {
    if (!explicitThirdParty.test(item.title)) continue;
    try {
      await fetchLibraryChildren(item, {cache, fetchImpl, upstreamRoot});
    } catch (error) {
      item.license = "UNKNOWN";
      item.licenseEvidence = `Library license/item listing could not be read: ${String(error.message).slice(0, 160)}`;
    }
  }
  const repoNames = new Set();
  const repositoryRows = [];
  for (const parent of resourceRecords) {
    const parentRepo = githubRepo(parent.repository || parent.libraryRepository || parent.url);
    for (const row of [parent, ...(parent.children || [])]) {
      if (row !== parent && !row.repository && !githubRepo(row.url) && parentRepo) row.repository = `https://github.com/${parentRepo}`;
      repositoryRows.push(row);
      const evidenceRow = {...row, ecosystem:"remotion", kind:resourceKind(row.section)};
      if (nonInstallableReason(evidenceRow)) continue;
      const repo = githubRepo(row.repository || row.libraryRepository || row.url) || parentRepo;
      if (repo) repoNames.add(repo);
    }
  }
  const repositoryLicences = new Map();
  for (const repo of [...repoNames].sort()) {
    try {
      repositoryLicences.set(repo, await resolveGithubRepositoryLicense(repo, {cache, fetchImpl, headers:ghHeaders, upstreamRoot}));
    } catch (error) {
      repositoryLicences.set(repo, {license:"UNKNOWN", licenseEvidence:`https://github.com/${repo} (licence lookup unavailable: ${String(error.message).slice(0, 120)})`, licenseFetchedAt:new Date().toISOString()});
    }
  }
  for (const row of repositoryRows) {
    const repo = githubRepo(row.repository || row.libraryRepository || row.url);
    const licence = repo ? repositoryLicences.get(repo) : null;
    if (!licence) continue;
    row.license = licence.license;
    row.licenseEvidence = licence.licenseEvidence;
    row.repositoryCommit = licence.commitSha || null;
    if (licence.license === "NONE" || licence.license === "UNLICENSED") row.licenseBasis = "NO-LICENCE (user risk accepted 2026-10-25)";
    else delete row.licenseBasis;
  }
  for (const item of resourceRecords) {
    if (!item.license) {
      const explicit = item.sourceText.match(/\b(MIT-0|MIT|Apache-2\.0|MPL-2\.0|GPL-[0-9.]+|CC-BY(?:-SA)?-[0-9.]+|proprietary|commercial)\b/i)?.[1];
      item.license = explicit || (item.url.includes("remotion.dev") ? "Remotion license (terms apply)" : "UNKNOWN");
    }
    item.tags = capabilityTagsFor(`${item.section} ${item.title} ${item.description}`);
    item.collection = /elements/i.test(item.section) ? "Remotion Elements" : item.title;
  }

  const elementsRecords = elements.items.map(row => ({...row, collection:"Remotion Elements", parentTitle:"Remotion Elements", license:"Remotion license (terms apply)", tags:capabilityTagsFor(`${row.category} ${row.title}`), sourceFetchedAt:elements.fetchedAt}));
  const apiPackages = [];
  for (const row of api.items) {
    const packageName = row.title.replace(/\s+\(deprecated\)$/i, "");
    const metadata = await npmLicense(packageName, {cache, fetchImpl});
    apiPackages.push({...row, ...metadata, name:packageName, title:packageName, deprecated:/\(deprecated\)$/i.test(row.title), url:`https://www.remotion.dev/docs/api#${slug(packageName)}`, tags:capabilityTagsFor(`${packageName} ${metadata.description}`), sourceFetchedAt:api.fetchedAt});
  }
  let remotionSkillLicense = "UNKNOWN";
  try {
    const skillRepo = await readWithCachedFallback(() => fetchGithubRepo("remotion-dev/skills", {cache, fetchImpl}), upstreamRoot, `github-repo-${slug("remotion-dev/skills")}`);
    remotionSkillLicense = skillRepo.items[0]?.license || "UNKNOWN";
  } catch {}
  const remotionSkillItems = remotionSkills.items.map(row => ({...row, license:remotionSkillLicense, url:`https://www.remotion.dev/docs/ai/skills`, tags:capabilityTagsFor(row.title), sourceFetchedAt:remotionSkills.fetchedAt}));
  const cliFeatures = parseCliFeatures(cliHelp.text, cliDocs.items[0] || {}).map(row => ({...row, url:"https://hyperframes.app/docs/5-packages/cli", license:"Apache-2.0", sourceFetchedAt:cliDocs.fetchedAt}));
  assertLiveSourceCoverage({registry:registry.items, cliFeatures, skills:skillListing.items, mediaCapabilities, resourceSections:resources.items, resourceRecords, elements:elementsRecords, packages:apiPackages, remotionSkills:remotionSkillItems});
  const supplementalSources = [
    ...hyperframesDocPages.map(row => ({name:`HyperFrames package page ${row.name}`, url:row.url, fetchedAt:row.sourceFetchedAt, itemCount:1})),
    ...apiPackages.filter(row => row.metadataUrl).map(row => ({name:`NPM metadata ${row.name}`, url:row.metadataUrl, fetchedAt:row.metadataFetchedAt, itemCount:1})),
    ...resourceRecords.flatMap(row => [
      row.repository ? {name:`GitHub repository ${row.title}`, url:row.repository, fetchedAt:row.repositoryTreeFetchedAt || row.readmeFetchedAt, itemCount:row.children?.length || 0} : null,
      row.libraryRepository ? {name:`GitHub repository ${row.title}`, url:row.libraryRepository, fetchedAt:row.libraryListingFetchedAt, itemCount:row.children?.length || 0} : null,
      row.libraryWebsiteUrl ? {name:`Library website ${row.title}`, url:row.libraryWebsiteUrl, fetchedAt:row.libraryWebsiteFetchedAt, itemCount:row.children?.length || 0} : null,
      row.libraryListingUrl ? {name:`Library listing ${row.title}`, url:row.libraryListingUrl, fetchedAt:row.libraryListingFetchedAt, itemCount:row.children?.length || 0} : null,
    ].filter(Boolean)),
    ...[...repositoryLicences].map(([repo, row]) => ({name:`GitHub repository licence ${repo}`, url:row.licenseEvidence || `https://github.com/${repo}`, fetchedAt:row.licenseFetchedAt || now.toISOString(), commit:row.commitSha || null, itemCount:1})),
  ];
  const upstream = {
    generatedAt:now.toISOString(),
    sources:[
      {name:"HyperFrames registry", url:registry.sourceUrl, fetchedAt:registry.fetchedAt, cacheHit:registry.cacheHit === true, itemCount:registry.items.length},
      {name:"HyperFrames pinned CLI help", url:cliHelp.sourceUrl, fetchedAt:cliHelp.fetchedAt, version:cliVersion},
      {name:"HyperFrames CLI docs", url:cliDocs.sourceUrl, fetchedAt:cliDocs.fetchedAt, cacheHit:cliDocs.cacheHit === true},
      {name:"HyperFrames package docs", url:cliDocs.sourceUrl, fetchedAt:cliDocs.fetchedAt, itemCount:hyperframesDocPages.length},
      {name:"HyperFrames repository licence", url:hyperframesRepo.sourceUrl, fetchedAt:hyperframesRepo.fetchedAt, itemCount:1},
      {name:"HyperFrames skills", url:skillListing.sourceUrl, fetchedAt:skillListing.fetchedAt, itemCount:skillListing.items.length},
      {name:"Remotion resources", url:resources.sourceUrl, fetchedAt:resources.fetchedAt, cacheHit:resources.cacheHit === true},
      {name:"Remotion Elements", url:elements.sourceUrl, fetchedAt:elements.fetchedAt, cacheHit:elements.cacheHit === true},
      {name:"Remotion API reference", url:api.sourceUrl, fetchedAt:api.fetchedAt, cacheHit:api.cacheHit === true, itemCount:apiPackages.length},
      {name:"Remotion skills", url:remotionSkills.sourceUrl, fetchedAt:remotionSkills.fetchedAt, cacheHit:remotionSkills.cacheHit === true, itemCount:remotionSkillItems.length},
      ...supplementalSources,
    ],
    hyperframesRegistry:registry.items,
    hyperframesPinnedCatalog:pinnedItems,
    hyperframesCli:cliFeatures,
    hyperframesPackages:hyperframesDocPages,
    hyperframesSkills:skillListing.items,
    hyperframesMediaTools:mediaCapabilities,
    remotionResources:resourceRecords,
    remotionElements:elementsRecords,
    remotionPackages:apiPackages,
    remotionSkills:remotionSkillItems,
  };

  writeJson(path.join(upstreamRoot, "ecosystem_sources.json"), upstream);
  cache.updatedAt = now.toISOString();
  writeJson(cachePath, cache);
  return upstream;
}

export function loadFixtureSources(file) {
  const sourcePath = path.resolve(file);
  return readJson(sourcePath);
}

export function sourceRecords(sources) {
  if (!sources || typeof sources !== "object") throw new Error("ecosystem-sources-invalid");
  const records = [];
  const add = (ecosystem, kind, rows, map = row => row) => {
    if (!Array.isArray(rows)) return;
    for (const row of rows) records.push(map(row, ecosystem, kind));
  };
  add("hyperframes", "block", sources.hyperframesRegistry, row => ({...row, kind:row.type === "component" ? "component" : row.type === "example" ? "example" : "block", ecosystem:"hyperframes"}));
  add("hyperframes", "cli-feature", sources.hyperframesCli, row => ({...row, ecosystem:"hyperframes", kind:"cli-feature"}));
  add("hyperframes", "skill", sources.hyperframesSkills, row => ({...row, ecosystem:"hyperframes", kind:"skill"}));
  add("hyperframes", "media-tool", sources.hyperframesMediaTools, row => ({...row, ecosystem:"hyperframes", kind:"media-tool"}));
  add("hyperframes", "package", sources.hyperframesPackages, row => ({...row, ecosystem:"hyperframes", kind:"package"}));
  add("remotion", "template", sources.remotionResources, row => ({...row, ecosystem:"remotion", kind:resourceKind(row.section)}));
  add("remotion", "template", (sources.remotionResources || []).flatMap(parent => (parent.children || []).map(child => ({
    ...child, url:child.url || child.repository, title:child.title || child.name, parentTitle:parent.title, collection:parent.title, section:parent.section,
    description:child.description || `Individual entry published by the ${parent.title} resource listing.`, tags:child.tags || parent.tags || [],
  }))), row => ({...row, ecosystem:"remotion", kind:resourceKind(row.section)}));
  add("remotion", "template", sources.remotionElements, row => ({...row, ecosystem:"remotion", kind:"template", section:`Elements: ${row.category}`}));
  add("remotion", "package", sources.remotionPackages, row => ({...row, ecosystem:"remotion", kind:"package"}));
  add("remotion", "skill", sources.remotionSkills, row => ({...row, ecosystem:"remotion", kind:"skill"}));
  return records;
}

function resourceKind(section) {
  const value = String(section || "").toLowerCase();
  if (/integration|player/.test(value)) return "integration";
  if (/effect/.test(value)) return "effect";
  if (/helper/.test(value)) return "helper";
  if (/component|library/.test(value)) return "component";
  if (/example|tutorial|video/.test(value)) return "example";
  if (/project/.test(value)) return "template";
  if (/tooling/.test(value)) return "skill";
  if (/blog|hack|human|product|see also/.test(value)) return "integration";
  return "template";
}
