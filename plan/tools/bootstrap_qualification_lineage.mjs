import fs from "node:fs";
import path from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";
import {execFileSync} from "node:child_process";
import crypto from "node:crypto";
import {readRegistry, channelBySlug} from "../../build/tools/lib/channel_projects.mjs";
import {currentProviderCredentialFingerprints, exactDigest, readQualificationLineage, receiptReuseWindow, resolveQualificationLineageLocation, resolveQualificationTarget, VALIDATE_ONCE_CEILING_MS} from "../../build/tools/lib/provider_qualification_release.mjs";
import {planQualificationMigrationRoot, commitQualificationMigrationRoot, verifyQualificationMigrationRoot, validateMigrationRootAuthorization} from "../../build/tools/lib/provider_qualification_migration_root.mjs";
import {validateGenesisProjection} from "../../build/tools/export_provider_qualification.mjs";
import {recordMigrationRootAuthorization} from "./record_qualification_migration_authorization.mjs";
import {providerPreflightReuseIdentity,recordProviderReuse} from "../../build/tools/lib/provider_preflight_scope.mjs";

export const PROJECTION_RELATIVE = "build/audit/provider_qualification_release.json";
export const DUAL_TAG = /^engine-release-([0-9a-f]{64})-([0-9a-f]{64})$/;
export const FRESH_RECEIPT_MAX_AGE_MS = 10800000;
export const FRESH_RECEIPT_IDENTITY_MAX_AGE_MS = VALIDATE_ONCE_CEILING_MS - 3600000;
export const EXIT = Object.freeze({refused: 3, awaitingApproval: 10, staleReceipts: 11});
const refuse = (code, message) => Object.assign(new Error(message), {code});
const git = (root, args, {buffer = false} = {}) => {
  const result = execFileSync("git", args, {cwd: root, encoding: buffer ? null : "utf8", shell: false, windowsHide: true, maxBuffer: 64 * 1024 * 1024});
  return buffer ? Buffer.from(result) : result.trim();
};

export function resolveChannel({engineRoot, slug, episode}) {
  const resolvedEngineRoot = path.resolve(engineRoot), row = channelBySlug(readRegistry(resolvedEngineRoot), slug);
  const resolved = resolveQualificationTarget({engineRoot: resolvedEngineRoot, targetRoot: row.root, targetSlug: slug, targetEpisode: episode});
  return {engineRoot: resolvedEngineRoot, channelRoot: resolved.root, target: resolved.target};
}

export function authorizationPath(channelRoot, episode) {
  return path.join(channelRoot, "build", "runtime", "authorizations", `qualification-migration-root-${episode}.json`);
}

export function lineageState({root, target, readLineage = readQualificationLineage} = {}) {
  let lineage;
  try { lineage = readLineage({root, target}); }
  catch (error) { if (error?.code === "QUALIFICATION_LINEAGE_MIGRATION_REQUIRED") return {state: "absent"}; throw error; }
  const tail = lineage.tail, rootKind = lineage.rows[0].kind === "MigrationRootV1" ? "migration-root" : "accepted-genesis";
  if (tail.kind === "MigrationRootV1") return {state: "migration-root", manifestDigest: tail.manifestDigest, releaseTag: tail.manifest.releaseTag};
  let qualified = null;
  try {
    const file = path.join(root, PROJECTION_RELATIVE), snapshot = JSON.parse(fs.readFileSync(file, "utf8"));
    if (exactDigest(fs.readFileSync(file)) === tail.acceptedIdentity.projectionDigest) qualified = snapshot.rows.filter(row => row.status === "qualified").length;
  } catch {}
  return {state: "accepted", generation: tail.generation, root: rootKind, qualified};
}

export function formatState(state) {
  if (state.state === "absent") return "STATE absent";
  if (state.state === "migration-root") return `STATE migration-root manifestDigest=${state.manifestDigest} releaseTag=${state.releaseTag}`;
  return `STATE generation=${state.generation} root=${state.root} qualified=${state.qualified ?? "unknown"}`;
}

export function genesisTagInfo({engineRoot, tag, target}) {
  const match = DUAL_TAG.exec(tag || "");
  if (!match) return {tag, valid: false, reason: "tag name is not a dual-digest release"};
  let type;
  try { type = git(engineRoot, ["cat-file", "-t", `refs/tags/${tag}`]); } catch { type = null; }
  if (type !== "tag") return {tag, valid: false, reason: "tag is not annotated"};
  let commit, bytes;
  try {
    commit = git(engineRoot, ["rev-parse", "--verify", `${tag}^{commit}`]);
    bytes = git(engineRoot, ["show", `${commit}:${PROJECTION_RELATIVE}`], {buffer: true});
  } catch { return {tag, valid: false, reason: "tagged commit has no qualification projection"}; }
  if (exactDigest(bytes) !== match[2]) return {tag, valid: false, reason: "tagged projection digest differs from the tag"};
  let snapshot;
  try { snapshot = JSON.parse(bytes.toString("utf8")); } catch { return {tag, valid: false, reason: "tagged projection is not JSON"}; }
  const check = validateGenesisProjection(snapshot, {target});
  return check.ok ? {tag, valid: true, reason: null} : {tag, valid: false, reason: check.errors.join("; ")};
}

export function listGenesisTags({engineRoot, target}) {
  const output = git(engineRoot, ["for-each-ref", "--format=%(refname:short)|%(creatordate:unix)", "refs/tags/engine-release-*"]);
  if (!output) return [];
  return output.split(/\r?\n/).flatMap(line => {
    const [tag, unix] = line.split("|");
    if (!DUAL_TAG.test(tag || "")) return [];
    return [{tag, createdAt: Number(unix) || 0, ...genesisTagInfo({engineRoot, tag, target})}];
  });
}

export function selectGenesisTag({tags, authorizationTag = null} = {}) {
  if (authorizationTag !== null) {
    if (!tags.some(row => row.tag === authorizationTag && row.valid)) throw refuse("BOOTSTRAP_REFUSED", "authorized release tag is not a valid genesis release for this target");
    return authorizationTag;
  }
  return [...tags].filter(row => row.valid).sort((a, b) => b.createdAt - a.createdAt || a.tag.localeCompare(b.tag))[0]?.tag ?? null;
}

export function approvalStatement(manifest) {
  return `I approve qualification migration root ${manifest.manifestDigest} for ${manifest.target.slug} ${manifest.target.episodeId} with projection ${manifest.projectionDigest}, engine ${manifest.engineTreeHash}, release ${manifest.releaseTag}.`;
}

export function planFor({engineRoot, channelRoot, target, releaseTag}) {
  const match = DUAL_TAG.exec(releaseTag || "");
  if (!match) throw refuse("BOOTSTRAP_REFUSED", "release tag is not a dual-digest release");
  return planQualificationMigrationRoot({engineRoot, targetRoot: channelRoot, targetSlug: target.slug, targetEpisode: target.episodeId, releaseTag, engineTreeHash: match[1], projectionDigest: match[2]});
}

export function authorizationStatus({plan, recordPath}) {
  if (!fs.existsSync(recordPath)) return {status: "absent"};
  let parsed, bytes;
  try { bytes = fs.readFileSync(recordPath); parsed = JSON.parse(bytes.toString("utf8")); }
  catch { throw refuse("MIGRATION_AUTHORIZATION_INVALID", "migration authorization record is unreadable"); }
  if (!bytes.equals(Buffer.from(`${JSON.stringify(parsed, null, 2)}\n`))) throw refuse("MIGRATION_AUTHORIZATION_INVALID", "migration authorization record is not canonical writer output");
  validateMigrationRootAuthorization({record: parsed, manifestDigest: plan.manifest.manifestDigest, target: plan.manifest.target});
  if (parsed.projectionDigest !== plan.manifest.projectionDigest || parsed.engineTreeHash !== plan.manifest.engineTreeHash || parsed.releaseTag !== plan.manifest.releaseTag) throw refuse("MIGRATION_AUTHORIZATION_INVALID", "migration authorization does not bind the complete manifest identity");
  return {status: "valid", releaseTag: parsed.releaseTag};
}

export function readAuthorizationTag(recordPath) {
  try { const record = JSON.parse(fs.readFileSync(recordPath, "utf8")); return typeof record.releaseTag === "string" ? record.releaseTag : null; } catch { return null; }
}

export function freshReceipts({receiptsDir, now = Date.now(), currentFingerprints = null} = {}) {
  let files = [];
  try { files = fs.readdirSync(receiptsDir).filter(file => file.endsWith(".live.receipt.json")); } catch { return []; }
  return files.flatMap(file => {
    try {
      const receiptBytes = fs.readFileSync(path.join(receiptsDir, file)), row = JSON.parse(receiptBytes.toString("utf8")), age = now - Date.parse(row.recordedAt);
      if (typeof row.providerId === "string" && row.providerId && row.providerId !== "fixture-local" && row.probeType === "live" && row.verdict === "PASS") {
        const window = receiptReuseWindow({receiptsDir, providerId: row.providerId, receiptBytes, receipt: row, currentCredentialFingerprint: currentFingerprints?.get(row.providerId) ?? null});
        const limit = window.reason === "identity-current" ? FRESH_RECEIPT_IDENTITY_MAX_AGE_MS : window.reason === "credential-changed" ? 0 : FRESH_RECEIPT_MAX_AGE_MS;
        if (Number.isFinite(age) && age >= 0 && age < limit) return [row.providerId];
      }
    } catch {}
    return [];
  }).sort();
}

const commandFlags = {
  status: ["--engine-root", "--channel", "--episode"],
  "genesis-tag": ["--engine-root", "--channel", "--episode"],
  "approval-request": ["--engine-root", "--channel", "--episode", "--release-tag"],
  "authorization-status": ["--engine-root", "--channel", "--episode", "--release-tag"],
  "commit-root": ["--engine-root", "--channel", "--episode", "--release-tag"],
  "record-approval": ["--engine-root", "--channel", "--episode", "--release-tag", "--statement-file", "--source-message-id", "--approved-at"],
  receipts: ["--engine-root"],
};
const usage = "usage: bootstrap_qualification_lineage <status|genesis-tag|approval-request|authorization-status|record-approval|commit-root|receipts> --engine-root <dir> [--channel <slug> --episode <EP>] [--release-tag <tag>]";

export function parseArgs(argv) {
  const [command, ...rest] = argv, flags = commandFlags[command];
  if (!flags) throw refuse("BOOTSTRAP_USAGE", usage);
  const options = {};
  for (let i = 0; i < rest.length; i += 2) {
    const key = rest[i], value = rest[i + 1];
    if (!flags.includes(key) || Object.hasOwn(options, key) || typeof value !== "string" || value.startsWith("--")) throw refuse("BOOTSTRAP_USAGE", usage);
    options[key] = value;
  }
  if (Object.keys(options).length !== flags.length || flags.some(flag => !Object.hasOwn(options, flag))) throw refuse("BOOTSTRAP_USAGE", usage);
  return {command, options};
}

export function main(argv = process.argv.slice(2), {stdout = process.stdout} = {}) {
  const {command, options} = parseArgs(argv), engineRoot = path.resolve(options["--engine-root"]);
  if (command === "receipts") {
    const fingerprints=currentProviderCredentialFingerprints({root:engineRoot});
    const receiptsDir=path.join(engineRoot,"plan/orders/W287/receipts");
    const ids = freshReceipts({receiptsDir, currentFingerprints:fingerprints});
    const reuse=providerPreflightReuseIdentity({root:engineRoot,step:"qualification-receipts",providerId:"all",credentialFingerprint:crypto.createHash("sha256").update(JSON.stringify([...fingerprints].sort())).digest("hex"),route:"bootstrap-qualification-lineage",adapter:"fresh-receipts-v1",validatorFiles:["plan/tools/bootstrap_qualification_lineage.mjs","build/tools/lib/provider_qualification_release.mjs"],inputs:{ids,receiptHashes:ids.map(id=>{const file=path.join(receiptsDir,`${id}.live.receipt.json`);return [id,fs.existsSync(file)?crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"):null];})}});
    recordProviderReuse({root:engineRoot,identity:reuse,outcome:"ran"});
    stdout.write(`FRESH_RECEIPTS ${ids.length} ${ids.join(",") || "-"}\n`); return ids;
  }
  const slug = options["--channel"], episode = options["--episode"], resolved = resolveChannel({engineRoot, slug, episode});
  const {channelRoot, target} = resolved, recordPath = authorizationPath(channelRoot, episode), tag = options["--release-tag"];
  if (command === "status") {
    stdout.write(`CHANNEL_ROOT ${channelRoot}\n${formatState(lineageState({root: channelRoot, target}))}\nLINEAGE_LEDGER ${resolveQualificationLineageLocation({root: channelRoot, target}).ledgerPath || "none"}\n`); return;
  }
  if (command === "genesis-tag") {
    const chosen = selectGenesisTag({tags: listGenesisTags({engineRoot, target}), authorizationTag: readAuthorizationTag(recordPath)});
    stdout.write(`GENESIS_TAG ${chosen || "none"}\n`); return chosen;
  }
  const info = genesisTagInfo({engineRoot, tag, target});
  if (!info.valid) throw refuse("BOOTSTRAP_REFUSED", `release tag is not a valid genesis release for this target: ${info.reason}`);
  const plan = planFor({engineRoot, channelRoot, target, releaseTag: tag});
  if (command === "approval-request") {
    stdout.write(`MANIFEST_DIGEST ${plan.manifest.manifestDigest}\nAPPROVAL_STATEMENT ${approvalStatement(plan.manifest)}\n`); return plan.manifest;
  }
  if (command === "authorization-status") {
    const status = authorizationStatus({plan, recordPath});
    if (status.status === "valid") stdout.write(`AUTHORIZATION valid ${recordPath}\n`);
    else stdout.write(`AUTHORIZATION absent ${recordPath}\nRECORD_WITH node plan/tools/bootstrap_qualification_lineage.mjs record-approval --engine-root "${engineRoot}" --channel ${slug} --episode ${episode} --release-tag ${tag} --statement-file <file holding the user's verbatim message> --source-message-id <captured message id> --approved-at <ISO time of the user's message>\n`);
    return status;
  }
  if (command === "record-approval") {
    if (lineageState({root: channelRoot, target}).state !== "absent") throw refuse("BOOTSTRAP_REFUSED", "qualification lineage already exists; no migration approval is needed");
    const statement = fs.readFileSync(options["--statement-file"], "utf8").replace(/(?:\r\n|\n)$/, "");
    const output = recordMigrationRootAuthorization({verbatimUserStatement: statement, approvedAt: options["--approved-at"], plan, sourceMessageId: options["--source-message-id"], output: recordPath});
    stdout.write(`AUTHORIZATION recorded ${output}\n`); return output;
  }
  if (command === "commit-root") {
    const status = authorizationStatus({plan, recordPath});
    if (status.status !== "valid") throw refuse("BOOTSTRAP_REFUSED", "no recorded user approval for this manifest");
    const result = commitQualificationMigrationRoot({plan, authorization: {recordPath}});
    verifyQualificationMigrationRoot({root: channelRoot, target, manifestDigest: plan.manifest.manifestDigest});
    stdout.write(`MIGRATION_ROOT ${result.replay ? "replayed" : "committed"} manifestDigest=${plan.manifest.manifestDigest} anchorOid=${result.anchorOid}\n`); return result;
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try { main(); }
  catch (error) { console.error(`BOOTSTRAP_REFUSED ${error.code || "ERROR"}: ${error.message}`); process.exitCode = error.code === "BOOTSTRAP_USAGE" ? 2 : EXIT.refused; }
}
