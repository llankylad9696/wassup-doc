#!/usr/bin/env node
// Rebind an APPROVED channel profile to the current treatment-qualification snapshot WITHOUT changing its approved
// content (rules, limits, audio policy). Used when only treatment qualifications changed (e.g. video qualified
// 2026-10-11): regenerating via `channel_profile.mjs propose` rebuilds rules from the builder and drops later-attached
// fields. Requires a verbatim user statement (the standing grant is allowed) and refuses if any rule treatment is unqualified.
// Usage: node plan/tools/refresh_profile_binding.mjs --profile <id> --statement "<verbatim>" [--write]
// After --write: re-pin profileHash in build/tools/test_audio_source_classes.mjs in the same commit (ship 59 failed on it).
import fs from "node:fs"; import path from "node:path"; import crypto from "node:crypto"; import {execFileSync} from "node:child_process";
import {loadTreatmentRegistry} from "../../build/tools/lib/treatment_registry.mjs";
import {loadTreatmentQualifications, qualificationInputsHash} from "../../build/tools/lib/qualification_identity.mjs";
import {buildCapabilitySnapshot} from "../../build/tools/lib/capability_registry.mjs";
import {hashTreatmentRegistrySnapshot} from "../../build/tools/lib/channel_profile_builder.mjs";
import {approvalContentHash, profileHash} from "../../build/tools/lib/channel_profile_validator.mjs";
const root = process.cwd(), args = process.argv.slice(2), value = flag => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; };
const profileId = value("--profile"), statement = value("--statement");
if (!profileId || !statement) throw new Error("usage: --profile <id> --statement <verbatim user statement> [--write]");
const file = path.join(root, "build/config/channel_profiles.json"), config = JSON.parse(fs.readFileSync(file, "utf8")), profile = config.profiles?.[profileId];
if (!profile || profile.status !== "APPROVED") throw new Error(`approved profile ${profileId} not found`);
const registry = loadTreatmentRegistry(root), qualifications = loadTreatmentQualifications({root, registry});
const engineCommit = execFileSync("git", ["rev-parse", "HEAD"], {cwd: root, encoding: "utf8"}).trim();
const snapshot = buildCapabilitySnapshot({registry, qualifications, engineCommit, profileId, qualificationInputsHash: qualificationInputsHash(root)});
const rows = new Map(snapshot.treatments.map(row => [row.id, row]));
const rules = [...(profile.essentialRules || []), ...(profile.optionalRules || [])], ids = rules.flatMap(rule => rule.preferredTreatmentIds || []);
// Same pending rule as channel_profile_validator: an unqualified treatment is allowed when the rule requires
// qualification and the approved proposal recorded it as CAPABILITY_UNAVAILABLE for the rule's own evidence.
const proposal = JSON.parse(fs.readFileSync(path.join(root, "plan/channel_profiles", `${profileId}.proposal.json`), "utf8"));
if (proposal.proposalId !== profile.proposalId) throw new Error("the committed proposal is not the one this profile was approved from");
const pending = (rule, id) => rule.qualificationRequired === true && (proposal.blockedSignals || []).some(block =>
  block.reason === "CAPABILITY_UNAVAILABLE" && block.treatmentIds.includes(id) && block.evidenceRefs.some(ref => (rule.evidenceRefs || []).includes(ref)));
const unqualified = [...new Set(rules.flatMap(rule => (rule.preferredTreatmentIds || []).filter(id => rows.get(id)?.status !== "qualified" && !pending(rule, id))))];
const refs = [...new Set(ids.flatMap(id => rows.get(id)?.qualificationRefs || []))].sort();
const approvedAt = new Date().toISOString().slice(0, 10);
const next = {...profile, registrySnapshotHash: hashTreatmentRegistrySnapshot(snapshot), qualificationRefs: refs,
  userApproval: {statement, approvedAt, contentHash: approvalContentHash(statement, approvedAt)}, profileHash: ""};
next.profileHash = profileHash(next);
const changed = Object.keys(next).filter(key => JSON.stringify(next[key]) !== JSON.stringify(profile[key]));
console.log(JSON.stringify({profileId, unqualifiedRuleTreatments: unqualified, changedFields: changed, registrySnapshotHash: next.registrySnapshotHash, refs: refs.length}));
if (unqualified.length) { console.error("refused: approved rules reference unqualified treatments; the profile content itself must be re-approved"); process.exit(2); }
if (args.includes("--write")) { config.profiles[profileId] = next; fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`); console.log("written"); }
