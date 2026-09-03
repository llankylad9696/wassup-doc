import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import zlib from "node:zlib";
import {requireActiveBuildDelegation, validateDelegatedValidationEvidence} from "./build_delegation.mjs";
import {hashGateFiles} from "./gate_integrity.mjs";

export const HOSTED_EXACT_HEAD_KIND = "hosted-exact-head-full-five";
export const HOSTED_PHASE1_ARTIFACT_KIND = "build1-hosted-phase1-artifact-v1";
export const HOSTED_GATE_BUNDLE_KIND = "build1-hosted-gate-bundle-v1";
export const HOSTED_WORKFLOW_PATH = ".github/workflows/full-project-hardening.yml";
export const HOSTED_ACCEPTANCE_RELATIVE = "build/runtime/acceptance/build1-goal/hosted-exact-head.json";
export const HOSTED_ARCHIVE_ROOT_RELATIVE = "build/runtime/acceptance/build1-goal/hosted-exact-head-source";
// GitHub documents a 65,535-character total workflow_dispatch input payload limit. Keep margin for
// transport/other inputs and fail locally before anyone serializes an approval bundle that GitHub
// cannot accept atomically.
export const HOSTED_GATE_BUNDLE_MAX_CHARS = 60_000;
const SHA256_RE = /^[a-f0-9]{64}$/i;
const RUN_ID_RE = /^[1-9][0-9]*$/;

const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const norm = value => String(value || "").replaceAll("\\", "/");
const readJsonBytes = bytes => JSON.parse(Buffer.from(bytes).toString("utf8").replace(/^\uFEFF/, ""));
const exactSha = value => /^[a-f0-9]{40}$/i.test(String(value || ""));

function sameProtectedFiles(expected, live) {
  if (!expected || typeof expected !== "object" || Array.isArray(expected)) return false;
  const keys = [...new Set([...Object.keys(expected), ...Object.keys(live || {})])];
  return keys.length > 0 && keys.every(file => expected[file] === live?.[file]);
}

function gitCommitIsAncestor(root, ancestor, descendant) {
  const worktree=path.resolve(root);
  const result=spawnSync("git",["-c",`safe.directory=${worktree}`,"merge-base","--is-ancestor",String(ancestor||""),String(descendant||"")],{cwd:worktree,encoding:"utf8",windowsHide:true,shell:false});
  if(result.status===0) return true;
  if(result.status===1) return false;
  const detail=[result.error?.message,result.stderr,result.stdout].filter(Boolean).join("\n").trim();
  throw new Error(`hosted gate approval cannot verify commit ancestry: ${detail}`);
}

function validateHostedGateApproval({manifest, head, episode, liveFiles, isAncestor}) {
  const expectedHead = String(head || "").toLowerCase(), expectedEpisode = String(episode || "").toUpperCase();
  if (!exactSha(expectedHead)) throw new Error("hosted gate approval requires an exact checked-out HEAD");
  if (!/^EP\d{3}$/.test(expectedEpisode)) throw new Error("hosted gate approval requires --episode EPxxx");
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) throw new Error("hosted gate bundle has no approved gate manifest");
  if (String(manifest.commit || "").toLowerCase() !== expectedHead) throw new Error("hosted gate manifest is not pinned to the exact checked-out HEAD");
  if (manifest.authority !== "delegated-by-user" || manifest.pinnedBy !== "agent" || manifest.reapproval !== true || !manifest.delegationId)
    throw new Error("hosted gate manifest lacks delegated protected-validation authority");
  if (!sameProtectedFiles(manifest.files, liveFiles)) throw new Error("hosted gate manifest protected hashes do not match the exact checked-out HEAD");
  const approvals = Array.isArray(manifest.delegatedApprovals) ? manifest.delegatedApprovals.filter(row =>
    String(row?.commit || "").toLowerCase() === expectedHead && row?.delegationId === manifest.delegationId) : [];
  if (approvals.length !== 1) throw new Error("hosted gate manifest must carry exactly one exact-HEAD delegated approval");
  const approval = approvals[0], capabilities = new Set((approval.grantedCapabilities || []).map(value => String(value).toLowerCase()));
  if (approval.actor !== "agent" || approval.authority !== "delegated-by-user" || String(approval.episode || "").toUpperCase() !== expectedEpisode)
    throw new Error("hosted gate delegated approval provenance/scope is invalid");
  if (!capabilities.has("protected-validation") || !capabilities.has("protected-gate-repin"))
    throw new Error("hosted gate delegated approval lacks protected validation/re-pin capabilities");
  const approvalKind=String(approval.approvalKind||"protected-drift-repin").toLowerCase();
  if (!Array.isArray(approval.affectedProtectedState)) throw new Error("hosted gate delegated approval has malformed affected protected state");
  if (approvalKind === "protected-drift-repin") {
    if (approval.affectedProtectedState.length < 1) throw new Error("hosted gate delegated approval does not record protected baseline drift");
  } else if (approvalKind === "exact-head-rebind") {
    const reboundFrom=String(approval.reboundFromCommit||"").toLowerCase();
    if (approval.affectedProtectedState.length !== 0) throw new Error("hosted exact-head rebind cannot claim protected baseline drift");
    if (!exactSha(reboundFrom) || reboundFrom === expectedHead || typeof isAncestor !== "function" || isAncestor(reboundFrom,expectedHead)!==true)
      throw new Error("hosted exact-head rebind is not bound to a prior ancestor protected baseline");
  } else {
    throw new Error("hosted gate delegated approval has an unsupported approval kind");
  }
  validateDelegatedValidationEvidence(approval.validationEvidence, expectedHead, {protectedFiles:liveFiles, runtimeEnv:{}});
  return approval;
}

function compactHostedGateManifest(manifest, approval) {
  return {
    pinnedAt:manifest.pinnedAt,
    pinnedBy:manifest.pinnedBy,
    authority:manifest.authority,
    delegationId:manifest.delegationId,
    reapproval:true,
    reason:manifest.reason || null,
    commit:String(manifest.commit).toLowerCase(),
    files:{...manifest.files},
    autoApprovals:[],
    delegatedApprovals:[approval],
    grantedCapabilities:[...(manifest.grantedCapabilities || approval.grantedCapabilities || [])],
    recoveryCapabilities:[...(manifest.recoveryCapabilities || approval.recoveryCapabilities || [])],
  };
}

export function createHostedGateBundle({
  root = process.cwd(), episode, actor = process.env.PRODUCTION_AGENT || "", head = null,
  manifest = null, hashFiles = hashGateFiles, requireDelegation = requireActiveBuildDelegation,
  isAncestor = (ancestor,descendant) => gitCommitIsAncestor(root,ancestor,descendant),
} = {}) {
  const currentHead = String(head || currentGitHead(root)).toLowerCase(), scopedEpisode = String(episode || "").toUpperCase();
  const delegation = requireDelegation(root, actor, {capability:"protected-gate-repin", episode:scopedEpisode});
  requireDelegation(root, actor, {capability:"protected-validation", episode:scopedEpisode});
  const source = manifest || readJsonBytes(fs.readFileSync(path.join(root, "build", "gate_manifest.json")));
  const liveFiles = hashFiles(root), approval = validateHostedGateApproval({manifest:source, head:currentHead, episode:scopedEpisode, liveFiles, isAncestor});
  if (delegation.delegationId !== source.delegationId || delegation.delegationId !== approval.delegationId)
    throw new Error("active build delegation does not own the exact-HEAD gate approval");
  const compact = compactHostedGateManifest(source, approval);
  const payload = {schemaVersion:1, kind:HOSTED_GATE_BUNDLE_KIND, episode:scopedEpisode, gitHead:currentHead, manifest:compact};
  const bundle = zlib.gzipSync(Buffer.from(JSON.stringify(payload)), {level:9}).toString("base64");
  if (bundle.length > HOSTED_GATE_BUNDLE_MAX_CHARS) throw new Error(`hosted gate bundle is too large for workflow_dispatch (${bundle.length} chars)`);
  return {bundle, bundleSha256:sha256(Buffer.from(bundle,"utf8")), payload, manifest:compact, manifestSha256:sha256(Buffer.from(JSON.stringify(compact)))};
}

export function provisionHostedGateBaseline({
  root = process.cwd(), bundle = process.env.BUILD1_HOSTED_GATE_BUNDLE || "", episode,
  env = process.env, head = null, hashFiles = hashGateFiles,
  isAncestor = (ancestor,descendant) => gitCommitIsAncestor(root,ancestor,descendant),
} = {}) {
  if (String(env.GITHUB_ACTIONS || "").toLowerCase() !== "true" || env.GITHUB_EVENT_NAME !== "workflow_dispatch" || env.GITHUB_REF_NAME !== "Build-1")
    throw new Error("hosted gate provisioning is allowed only for a Build-1 workflow_dispatch run");
  const currentHead = String(head || currentGitHead(root)).toLowerCase(), declaredHead = String(env.EXPECTED_QUALIFICATION_HEAD || env.GITHUB_SHA || "").toLowerCase();
  if (!exactSha(currentHead) || declaredHead !== currentHead || String(env.GITHUB_SHA || "").toLowerCase() !== currentHead)
    throw new Error("hosted gate provisioning HEAD differs from the exact checked-out workflow commit");
  if (!bundle || bundle.length > HOSTED_GATE_BUNDLE_MAX_CHARS) throw new Error("hosted gate provisioning requires one bounded approved gate bundle");
  const expectedBundleSha = String(env.BUILD1_HOSTED_GATE_BUNDLE_SHA256 || "").trim().toLowerCase();
  if (!SHA256_RE.test(expectedBundleSha)) throw new Error("hosted gate provisioning requires the server-side approved bundle SHA-256 seal");
  const actualBundleSha = sha256(Buffer.from(bundle,"utf8"));
  if (!crypto.timingSafeEqual(Buffer.from(actualBundleSha,"hex"),Buffer.from(expectedBundleSha,"hex")))
    throw new Error("hosted gate bundle does not match the server-side approved SHA-256 seal");
  let payload;
  try { payload = readJsonBytes(zlib.gunzipSync(Buffer.from(bundle, "base64"))); }
  catch (error) { throw new Error(`hosted gate bundle is unreadable: ${error.message}`); }
  const scopedEpisode = String(episode || "").toUpperCase();
  if (payload?.schemaVersion !== 1 || payload?.kind !== HOSTED_GATE_BUNDLE_KIND || payload?.episode !== scopedEpisode || String(payload?.gitHead || "").toLowerCase() !== currentHead)
    throw new Error("hosted gate bundle contract/scope does not match the exact workflow run");
  const liveFiles = hashFiles(root);
  validateHostedGateApproval({manifest:payload.manifest, head:currentHead, episode:scopedEpisode, liveFiles, isAncestor});
  const target = path.join(root, "build", "gate_manifest.json");
  fs.mkdirSync(path.dirname(target), {recursive:true});
  const bytes = Buffer.from(`${JSON.stringify(payload.manifest, null, 2)}\n`);
  try { fs.writeFileSync(target, bytes, {flag:"wx"}); }
  catch (error) {
    if (error?.code === "EEXIST") throw new Error("hosted gate provisioning refuses to overwrite an existing gate manifest");
    throw error;
  }
  return {status:"PASS", gitHead:currentHead, episode:scopedEpisode, authority:payload.manifest.authority, delegationId:payload.manifest.delegationId, bundleSha256:actualBundleSha, manifestSha256:sha256(bytes), protectedFiles:Object.keys(liveFiles).length};
}

function safeInside(root, relative) {
  const declared = norm(relative);
  if (!declared || path.isAbsolute(declared) || declared.split("/").includes("..")) throw new Error(`hosted acceptance path is unsafe: ${declared || "<empty>"}`);
  const base = path.resolve(root), target = path.resolve(base, ...declared.split("/"));
  const rel = path.relative(base, target);
  if (!rel || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) throw new Error(`hosted acceptance path escapes repository: ${declared}`);
  return target;
}

function git(root, args) {
  const result = spawnSync("git", ["-c", `safe.directory=${path.resolve(root)}`, "-C", root, ...args], {encoding:"utf8", windowsHide:true, shell:false});
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${String(result.stderr || result.stdout || result.error?.message || result.status).trim()}`);
  return String(result.stdout || "").trim();
}

export function currentGitHead(root = process.cwd()) {
  const head = git(root, ["rev-parse", "HEAD"]).toLowerCase();
  if (!/^[a-f0-9]{40}$/.test(head)) throw new Error("current Git HEAD is not a full commit SHA");
  return head;
}

export function currentGithubRepository(root = process.cwd()) {
  const remote = git(root, ["remote", "get-url", "origin"]);
  const patterns = [
    /^https:\/\/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?$/i,
    /^git@github\.com:([^/]+)\/([^/]+?)(?:\.git)?$/i,
    /^ssh:\/\/git@github\.com\/([^/]+)\/([^/]+?)(?:\.git)?$/i,
  ];
  for (const pattern of patterns) {
    const match = remote.match(pattern);
    if (match) return `${match[1]}/${match[2]}`;
  }
  throw new Error("origin is not a canonical github.com owner/repository remote");
}

function assertRepository(value) {
  const repository = String(value || "");
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) throw new Error("GitHub repository must be owner/name");
  return repository;
}

function githubHeaders(env = process.env) {
  const headers = {Accept:"application/vnd.github+json", "X-GitHub-Api-Version":"2026-03-10", "User-Agent":"wassup-doc-hosted-acceptance"};
  const token = String(env.GH_TOKEN || env.GITHUB_TOKEN || "").trim();
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

function apiUrl(repository, suffix) {
  const repo = assertRepository(repository);
  const tail = String(suffix || "");
  if (!tail.startsWith("/actions/")) throw new Error("hosted acceptance GitHub API path is outside Actions");
  return `https://api.github.com/repos/${repo}${tail}`;
}

export async function githubApiJson(repository, suffix, {env = process.env, fetchImpl = globalThis.fetch} = {}) {
  if (typeof fetchImpl !== "function") throw new Error("global fetch is unavailable for GitHub Actions verification");
  const response = await fetchImpl(apiUrl(repository, suffix), {headers:githubHeaders(env), redirect:"follow"});
  const text = await response.text();
  if (!response.ok) throw new Error(`GitHub API ${response.status} for ${suffix}: ${text.slice(0, 500)}`);
  try { return JSON.parse(text); }
  catch { throw new Error(`GitHub API returned malformed JSON for ${suffix}`); }
}

// The whole-goal gate is intentionally synchronous. Re-query GitHub in a short-lived Node child
// so a locally written PASS file can never become authority merely by matching a cached JSON shape.
// Tokens remain in the inherited environment and are never placed in argv or persisted to disk.
export function githubApiJsonSync(repository, suffix, {env = process.env, spawn = spawnSync} = {}) {
  const url = apiUrl(repository, suffix);
  const source = `
const url=process.argv[1];
const headers={Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2026-03-10","User-Agent":"wassup-doc-hosted-acceptance"};
const token=String(process.env.GH_TOKEN||process.env.GITHUB_TOKEN||"").trim();
if(token)headers.Authorization="Bearer "+token;
try{
  const response=await fetch(url,{headers,redirect:"follow"});
  const text=await response.text();
  if(!response.ok){console.error("GitHub API "+response.status+": "+text.slice(0,500));process.exitCode=74;}
  else { JSON.parse(text);process.stdout.write(text); }
}catch(error){console.error(error?.message||String(error));process.exit(75);}`;
  const result = spawn(process.execPath, ["--input-type=module", "--eval", source, url], {encoding:"utf8", windowsHide:true, shell:false, env:{...env}, maxBuffer:4 * 1024 * 1024});
  if (result.status !== 0) throw new Error(`GitHub Actions verification unavailable: ${String(result.stderr || result.stdout || result.error?.message || result.status).trim().slice(0, 1000)}`);
  try { return JSON.parse(String(result.stdout || "")); }
  catch { throw new Error("GitHub Actions verification returned malformed JSON"); }
}

export async function downloadGithubArtifact(repository, artifactId, {env = process.env, fetchImpl = globalThis.fetch} = {}) {
  const id = String(artifactId || "");
  if (!RUN_ID_RE.test(id)) throw new Error("GitHub artifact id is malformed");
  if (typeof fetchImpl !== "function") throw new Error("global fetch is unavailable for GitHub artifact download");
  const response = await fetchImpl(apiUrl(repository, `/actions/artifacts/${id}/zip`), {headers:githubHeaders(env), redirect:"follow"});
  if (!response.ok) {
    const text = await response.text();
    const auth = (env.GH_TOKEN || env.GITHUB_TOKEN) ? "" : " Set GH_TOKEN or GITHUB_TOKEN with Actions:read if the artifact endpoint requires authentication.";
    throw new Error(`GitHub artifact download ${response.status}: ${text.slice(0, 500)}${auth}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

function zipDirectory(bytes) {
  const buffer = Buffer.from(bytes);
  const minimum = 22, lower = Math.max(0, buffer.length - minimum - 0xffff);
  let eocd = -1;
  for (let at = buffer.length - minimum; at >= lower; at -= 1) {
    if (buffer.readUInt32LE(at) === 0x06054b50) { eocd = at; break; }
  }
  if (eocd < 0) throw new Error("hosted artifact is not a valid ZIP archive");
  const entries = buffer.readUInt16LE(eocd + 10), centralOffset = buffer.readUInt32LE(eocd + 16);
  const rows = [];
  let cursor = centralOffset;
  for (let index = 0; index < entries; index += 1) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== 0x02014b50) throw new Error("hosted artifact ZIP central directory is malformed");
    const flags = buffer.readUInt16LE(cursor + 8), method = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20), uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28), extraLength = buffer.readUInt16LE(cursor + 30), commentLength = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const end = cursor + 46 + nameLength + extraLength + commentLength;
    if (end > buffer.length) throw new Error("hosted artifact ZIP entry metadata is truncated");
    const name = norm(buffer.subarray(cursor + 46, cursor + 46 + nameLength).toString("utf8"));
    rows.push({name, flags, method, compressedSize, uncompressedSize, localOffset});
    cursor = end;
  }
  return {buffer, rows};
}

export function hostedArtifactEntry(bytes, basename) {
  const {buffer, rows} = zipDirectory(bytes);
  const wanted = String(basename || "");
  const matches = rows.filter(row => !row.name.endsWith("/") && row.name.split("/").at(-1) === wanted);
  if (matches.length !== 1) throw new Error(`hosted artifact must contain exactly one ${wanted}; found ${matches.length}`);
  const row = matches[0];
  if ((row.flags & 0x1) !== 0) throw new Error(`hosted artifact entry ${wanted} is encrypted`);
  const at = row.localOffset;
  if (at + 30 > buffer.length || buffer.readUInt32LE(at) !== 0x04034b50) throw new Error(`hosted artifact local ZIP header is malformed for ${wanted}`);
  const nameLength = buffer.readUInt16LE(at + 26), extraLength = buffer.readUInt16LE(at + 28);
  const dataStart = at + 30 + nameLength + extraLength, dataEnd = dataStart + row.compressedSize;
  if (dataEnd > buffer.length) throw new Error(`hosted artifact entry ${wanted} is truncated`);
  const compressed = buffer.subarray(dataStart, dataEnd);
  const output = row.method === 0 ? Buffer.from(compressed) : row.method === 8 ? zlib.inflateRawSync(compressed) : null;
  if (!output) throw new Error(`hosted artifact entry ${wanted} uses unsupported ZIP method ${row.method}`);
  if (output.length !== row.uncompressedSize) throw new Error(`hosted artifact entry ${wanted} size does not match its central directory`);
  return output;
}

function workflowPath(value) {
  const text = norm(value);
  const marker = ".github/workflows/";
  const index = text.indexOf(marker);
  return index < 0 ? text.split("@")[0] : text.slice(index).split("@")[0];
}

export function validateHostedGithubMetadata({run, artifact, head, repository, runId} = {}) {
  const failures = [];
  const expectedHead = String(head || "").toLowerCase(), repo = String(repository || "");
  const expectedRun = String(runId || "");
  if (!RUN_ID_RE.test(expectedRun)) failures.push("hosted acceptance run id is malformed");
  if (String(run?.id || "") !== expectedRun) failures.push("GitHub Actions run id does not match acceptance request");
  if (run?.status !== "completed" || run?.conclusion !== "success") failures.push("GitHub Actions workflow run is not completed successfully");
  if (String(run?.head_sha || "").toLowerCase() !== expectedHead) failures.push("GitHub Actions workflow run is not bound to current exact HEAD");
  if (String(run?.repository?.full_name || "").toLowerCase() !== repo.toLowerCase()) failures.push("GitHub Actions workflow run belongs to a different repository");
  if (workflowPath(run?.path) !== HOSTED_WORKFLOW_PATH) failures.push("GitHub Actions run did not execute the canonical full-project-hardening workflow");
  if (!["pull_request", "workflow_dispatch"].includes(String(run?.event || ""))) failures.push("GitHub Actions run event is not an approved hosted qualification trigger");
  const runAttempt = Number(run?.run_attempt);
  if (!Number.isInteger(runAttempt) || runAttempt < 1) failures.push("GitHub Actions workflow run attempt is missing or invalid");
  const expectedName = `build1-phase1-${expectedHead}-attempt-${runAttempt}`;
  if (String(artifact?.name || "") !== expectedName) failures.push("GitHub Actions artifact name is not exact-HEAD bound");
  if (artifact?.expired === true) failures.push("GitHub Actions qualification artifact has expired");
  if (String(artifact?.workflow_run?.id || "") !== expectedRun) failures.push("GitHub Actions artifact is not attached to the accepted workflow run");
  if (String(artifact?.workflow_run?.head_sha || "").toLowerCase() !== expectedHead) failures.push("GitHub Actions artifact is not bound to current exact HEAD");
  if (run?.repository?.id != null && artifact?.workflow_run?.repository_id != null && String(artifact.workflow_run.repository_id) !== String(run.repository.id)) failures.push("GitHub Actions artifact repository identity differs from the workflow run");
  if (!/^sha256:[a-f0-9]{64}$/i.test(String(artifact?.digest || ""))) failures.push("GitHub Actions artifact lacks an authoritative SHA-256 digest");
  return {ok:failures.length === 0, failures, artifactName:expectedName};
}

export function validateHostedArtifactArchive(bytes, {head, repository, run, artifact, phase1Validator} = {}) {
  const failures = [];
  const archiveSha256 = sha256(bytes), apiDigest = String(artifact?.digest || "").toLowerCase();
  if (apiDigest !== `sha256:${archiveSha256}`) failures.push("downloaded hosted artifact digest does not match GitHub's immutable artifact digest");
  let manifest = null, phase1 = null, manifestBytes = null, phase1Bytes = null;
  try { manifestBytes = hostedArtifactEntry(bytes, "hosted-run-manifest.json"); manifest = readJsonBytes(manifestBytes); }
  catch (error) { failures.push(error.message); }
  try { phase1Bytes = hostedArtifactEntry(bytes, "phase1-orchestration-receipt.json"); phase1 = readJsonBytes(phase1Bytes); }
  catch (error) { failures.push(error.message); }
  if (manifest) {
    if (manifest.schemaVersion !== 1 || manifest.kind !== HOSTED_PHASE1_ARTIFACT_KIND) failures.push("hosted artifact manifest has the wrong contract");
    if (String(manifest.repository || "").toLowerCase() !== String(repository || "").toLowerCase()) failures.push("hosted artifact manifest repository mismatch");
    if (manifest.workflowPath !== HOSTED_WORKFLOW_PATH) failures.push("hosted artifact manifest workflow mismatch");
    if (String(manifest.runId || "") !== String(run?.id || "")) failures.push("hosted artifact manifest run id mismatch");
    if (Number(manifest.runAttempt) !== Number(run?.run_attempt)) failures.push("hosted artifact manifest run attempt mismatch");
    if (manifest.event !== run?.event) failures.push("hosted artifact manifest event mismatch");
    if (String(manifest.gitHead || "").toLowerCase() !== String(head || "").toLowerCase()) failures.push("hosted artifact manifest is not bound to current exact HEAD");
    if (manifest.artifactName !== artifact?.name) failures.push("hosted artifact manifest name mismatch");
    if (phase1Bytes && String(manifest.phase1ReceiptSha256 || "").toLowerCase() !== sha256(phase1Bytes)) failures.push("hosted artifact manifest does not bind the Phase1 receipt bytes");
  }
  if (phase1) {
    if (typeof phase1Validator !== "function") failures.push("hosted acceptance has no Phase1 semantic validator");
    else {
      const checked = phase1Validator(phase1);
      if (!checked?.ok) failures.push(...(checked?.failures || ["hosted Phase1 orchestration receipt failed semantic validation"]));
    }
  }
  return {ok:failures.length === 0, failures, archiveSha256, manifest, phase1, manifestSha256:manifestBytes?sha256(manifestBytes):null, phase1Sha256:phase1Bytes?sha256(phase1Bytes):null};
}

export function verifyHostedExactHeadAcceptanceReceipt(root, {doc, head, phase1Validator, apiJsonSync = githubApiJsonSync, repository = null} = {}) {
  const failures = [];
  let repo = repository;
  try { repo = repo || currentGithubRepository(root); }
  catch (error) { failures.push(error.message); }
  if (!doc || doc.schemaVersion !== 1 || doc.kind !== HOSTED_EXACT_HEAD_KIND || doc.status !== "PASS") failures.push("hosted exact-HEAD acceptance receipt has the wrong contract");
  const currentHead = String(head || "").toLowerCase();
  if (!/^[a-f0-9]{40}$/.test(currentHead) || String(doc?.gitHead || "").toLowerCase() !== currentHead) failures.push("hosted exact-HEAD acceptance receipt is not bound to current HEAD");
  if (String(doc?.repository || "").toLowerCase() !== String(repo || "").toLowerCase()) failures.push("hosted exact-HEAD acceptance repository mismatch");
  const runId = String(doc?.runId || ""), artifactId = String(doc?.artifactId || "");
  if (!RUN_ID_RE.test(runId) || !RUN_ID_RE.test(artifactId)) failures.push("hosted exact-HEAD acceptance run/artifact id is malformed");
  let run = null, artifact = null;
  if (!failures.length) {
    try {
      run = apiJsonSync(repo, `/actions/runs/${runId}`);
      artifact = apiJsonSync(repo, `/actions/artifacts/${artifactId}`);
      const metadata = validateHostedGithubMetadata({run, artifact, head:currentHead, repository:repo, runId});
      failures.push(...metadata.failures);
    } catch (error) { failures.push(error.message); }
  }
  let archive = null, archiveFile = null;
  try {
    archiveFile = safeInside(root, doc?.hostedArtifact?.path);
    if (!fs.existsSync(archiveFile) || !fs.statSync(archiveFile).isFile()) throw new Error("hosted GitHub artifact archive is missing");
    archive = fs.readFileSync(archiveFile);
    const declared = String(doc?.hostedArtifact?.sha256 || "").toLowerCase();
    if (!SHA256_RE.test(declared) || sha256(archive) !== declared) failures.push("hosted GitHub artifact archive hash does not match the acceptance receipt");
  } catch (error) { failures.push(error.message); }
  let archiveCheck = null;
  if (archive && run && artifact) {
    archiveCheck = validateHostedArtifactArchive(archive, {head:currentHead, repository:repo, run, artifact, phase1Validator});
    failures.push(...archiveCheck.failures);
    if (String(doc?.artifactDigest || "").toLowerCase() !== String(artifact.digest || "").toLowerCase()) failures.push("hosted acceptance cached artifact digest differs from live GitHub metadata");
  }
  return {ok:failures.length === 0, failures, run, artifact, archive:archiveCheck, archiveFile:archiveFile?norm(path.relative(root,archiveFile)):null};
}

function atomicWrite(file, bytes) {
  fs.mkdirSync(path.dirname(file), {recursive:true});
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, bytes);
  fs.renameSync(temp, file);
}

export function stageHostedQualificationArtifact({root = process.cwd(), phase1File, outputDir, env = process.env, phase1Validator, head = null, repository = null} = {}) {
  if (String(env.GITHUB_ACTIONS || "").toLowerCase() !== "true") throw new Error("hosted Phase1 artifact staging is allowed only inside GitHub Actions");
  const currentHead = String(head || currentGitHead(root)).toLowerCase(), repo = repository || currentGithubRepository(root);
  const declaredHead = String(env.QUALIFICATION_HEAD || env.GITHUB_SHA || "").toLowerCase();
  if (declaredHead !== currentHead) throw new Error("hosted Phase1 artifact staging HEAD differs from the checked-out exact commit");
  if (String(env.GITHUB_REPOSITORY || "").toLowerCase() !== repo.toLowerCase()) throw new Error("hosted Phase1 artifact staging repository differs from origin");
  if (workflowPath(env.GITHUB_WORKFLOW_REF) !== HOSTED_WORKFLOW_PATH) throw new Error("hosted Phase1 artifact staging did not run from the canonical workflow");
  const runId = String(env.GITHUB_RUN_ID || ""), runAttempt = Number(env.GITHUB_RUN_ATTEMPT), event = String(env.GITHUB_EVENT_NAME || "");
  if (!RUN_ID_RE.test(runId) || !Number.isInteger(runAttempt) || runAttempt < 1 || !["pull_request","workflow_dispatch"].includes(event)) throw new Error("hosted Phase1 artifact staging lacks a valid GitHub run identity");
  const phaseFile = path.resolve(String(phase1File || "")), out = path.resolve(String(outputDir || ""));
  const base = path.resolve(root), relOut = path.relative(base, out);
  if (!phaseFile || !fs.existsSync(phaseFile) || !fs.statSync(phaseFile).isFile()) throw new Error("hosted Phase1 orchestration receipt is missing");
  if (!relOut.startsWith(`..${path.sep}`) && !path.isAbsolute(relOut)) throw new Error("hosted artifact staging directory must be outside repository source");
  const phaseBytes = fs.readFileSync(phaseFile), phase1 = readJsonBytes(phaseBytes);
  const checked = typeof phase1Validator === "function" ? phase1Validator(phase1) : {ok:false,failures:["no Phase1 semantic validator"]};
  if (!checked.ok) throw new Error(`hosted Phase1 artifact staging refused: ${(checked.failures || []).join("; ")}`);
  const artifactName = `build1-phase1-${currentHead}-attempt-${runAttempt}`;
  const manifest = {
    schemaVersion:1,
    kind:HOSTED_PHASE1_ARTIFACT_KIND,
    repository:repo,
    workflowPath:HOSTED_WORKFLOW_PATH,
    runId,
    runAttempt,
    event,
    gitHead:currentHead,
    artifactName,
    phase1ReceiptSha256:sha256(phaseBytes),
  };
  fs.mkdirSync(out, {recursive:true});
  atomicWrite(path.join(out, "phase1-orchestration-receipt.json"), phaseBytes);
  atomicWrite(path.join(out, "hosted-run-manifest.json"), Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`));
  return {artifactName, outputDir:out, manifest};
}

export async function importHostedExactHeadAcceptance({root = process.cwd(), runId, env = process.env, phase1Validator, apiJson = githubApiJson, downloadArtifact = downloadGithubArtifact, head = null, repository = null} = {}) {
  const currentHead = String(head || currentGitHead(root)).toLowerCase(), repo = repository || currentGithubRepository(root), id = String(runId || "");
  if (!RUN_ID_RE.test(id)) throw new Error("--run-id must be a positive GitHub Actions run id");
  const run = await apiJson(repo, `/actions/runs/${id}`, {env});
  const runAttempt = Number(run?.run_attempt);
  if (!Number.isInteger(runAttempt) || runAttempt < 1) throw new Error(`GitHub Actions run ${id} has no valid run_attempt`);
  const expectedName = `build1-phase1-${currentHead}-attempt-${runAttempt}`;
  const list = await apiJson(repo, `/actions/runs/${id}/artifacts?name=${encodeURIComponent(expectedName)}&per_page=100`, {env});
  const artifacts = Array.isArray(list?.artifacts) ? list.artifacts.filter(item => item?.name === expectedName && item?.expired !== true) : [];
  if (artifacts.length !== 1) throw new Error(`GitHub Actions run ${id} must expose exactly one active ${expectedName} artifact; found ${artifacts.length}`);
  const artifact = artifacts[0];
  const metadata = validateHostedGithubMetadata({run, artifact, head:currentHead, repository:repo, runId:id});
  if (!metadata.ok) throw new Error(`hosted GitHub metadata refused: ${metadata.failures.join("; ")}`);
  const archive = await downloadArtifact(repo, artifact.id, {env});
  const archiveCheck = validateHostedArtifactArchive(archive, {head:currentHead, repository:repo, run, artifact, phase1Validator});
  if (!archiveCheck.ok) throw new Error(`hosted Phase1 artifact refused: ${archiveCheck.failures.join("; ")}`);
  const archiveRelative = norm(path.join(HOSTED_ARCHIVE_ROOT_RELATIVE, `run-${id}-artifact-${artifact.id}.zip`));
  const archiveFile = safeInside(root, archiveRelative);
  atomicWrite(archiveFile, archive);
  const receipt = {
    schemaVersion:1,
    kind:HOSTED_EXACT_HEAD_KIND,
    status:"PASS",
    gitHead:currentHead,
    repository:repo,
    workflowPath:HOSTED_WORKFLOW_PATH,
    runId:id,
    runAttempt:Number(run.run_attempt),
    event:run.event,
    artifactId:String(artifact.id),
    artifactName:artifact.name,
    artifactDigest:String(artifact.digest).toLowerCase(),
    hostedArtifact:{path:archiveRelative,sha256:archiveCheck.archiveSha256},
    checks:[
      {id:"github-actions-run-success",status:"PASS"},
      {id:"exact-current-head",status:"PASS"},
      {id:"github-artifact-digest",status:"PASS"},
      {id:"hosted-phase1-orchestration",status:"PASS"},
    ],
    evidence:[{role:"github-actions-artifact-archive",path:archiveRelative,sha256:archiveCheck.archiveSha256}],
    truthBoundary:"Imported from the live GitHub Actions API and immutable artifact archive. Local PASS prose is non-authoritative; the goal verifier re-queries GitHub run/artifact metadata and revalidates the archive digest plus Phase1 semantics.",
  };
  const receiptFile = safeInside(root, HOSTED_ACCEPTANCE_RELATIVE);
  atomicWrite(receiptFile, Buffer.from(`${JSON.stringify(receipt, null, 2)}\n`));
  return {receipt, receiptFile, run:{id:run.id,status:run.status,conclusion:run.conclusion,head_sha:run.head_sha,path:run.path,event:run.event}, artifact:{id:artifact.id,name:artifact.name,digest:artifact.digest}};
}
