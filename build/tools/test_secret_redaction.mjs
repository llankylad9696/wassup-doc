#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {logInvocation} from "./lib/invocation_log.mjs";
import {beginStage} from "./lib/stage_journal.mjs";
import {redactSecrets,redactSecretText} from "./lib/secret_redaction.mjs";

const bearer="SUPERSECRETBEARERTOKEN123456";
const clientId="SUPERSECRETCLIENTIDTOKEN123456",tokenScheme="SUPERSECRETTOKENSCHEME123456",basic="SUPERSECRETBASIC123456",cookieOne="SUPERSECRETCOOKIEONE123456",cookieTwo="SUPERSECRETCOOKIETWO123456",jsonAuth="SUPERSECRETJSONAUTH123456";
for(const [value,secret] of [
  `Authorization: Bearer ${bearer}`,
  `Proxy-Authorization: Bearer ${bearer}`,
  `Bearer ${bearer}`,
  [`Authorization: Client-ID ${clientId}`,clientId],
  [`Authorization: Token ${tokenScheme}`,tokenScheme],
  [`Authorization: Basic ${basic}`,basic],
  [`Cookie: session=${cookieOne}; csrf=${cookieTwo}`,cookieOne],
  [`Cookie: session=${cookieOne}; csrf=${cookieTwo}`,cookieTwo],
  [`{"authorization":"Bearer ${jsonAuth}"}`,jsonAuth],
  ["api_key=sk-supersecret1234567890","sk-supersecret1234567890"],
  ["access_token=secret-access-token-123456","secret-access-token-123456"],
  ["token=secret-value-123456","secret-value-123456"],
  ["password: dont-persist-this-password","dont-persist-this-password"],
].map(item=>Array.isArray(item)?item:[item,item.split(/[:= ]+/).at(-1)])) assert.equal(String(redactSecretText(value)).includes(secret),false,`secret text must be redacted: ${value.split(/[:= ]+/)[0]}`);
const safeIdentifier=["EP","002"].join("");
const structured=redactSecrets({authorization:`Bearer ${bearer}`,nested:{apiKey:"sk-secretabcdef123456",refreshToken:"refresh-secret-123456",sessionToken:"session-secret-123456",secretRecoveryToken:"secret-recovery-123456",recoveryToken:"s15-recovery-generation-token-v2",parentRecoveryToken:"s15-parent-recovery-generation-token-v2"},safe:safeIdentifier});
assert.equal(structured.authorization,"[REDACTED]");
assert.equal(structured.nested.apiKey,"[REDACTED]");
assert.equal(structured.nested.refreshToken,"[REDACTED]");
assert.equal(structured.nested.sessionToken,"[REDACTED]");
assert.equal(structured.nested.secretRecoveryToken,"[REDACTED]","a stronger secret marker must win over the recovery-token identity exemption");
assert.equal(structured.nested.recoveryToken,"s15-recovery-generation-token-v2","recovery generation identity must not be mistaken for a bearer credential");
assert.equal(structured.nested.parentRecoveryToken,"s15-parent-recovery-generation-token-v2","qualified recovery identity fields remain visible for restart binding");
assert.equal(structured.safe,safeIdentifier,"ordinary non-secret identifiers must remain intact");
assert.equal(redactSecretText("recoveryToken=s15-recovery-generation-token-v2"),"recoveryToken=s15-recovery-generation-token-v2","free-text recovery identity labels remain visible for exact restart diagnostics");
assert.equal(redactSecretText("parentRecoveryToken=s15-parent-recovery-generation-token-v2"),"parentRecoveryToken=s15-parent-recovery-generation-token-v2","qualified free-text recovery identity labels are not mistaken for bare token credentials");
assert.equal(redactSecretText("secretRecoveryToken=must-not-persist"),"secretRecoveryToken=[REDACTED]","strong secret key markers still redact free-text recovery-token-shaped values");

const fixtureEpisode=["EP","777"].join("");
const journalRoot=fs.mkdtempSync(path.join(os.tmpdir(),"secret-redaction-journal-"));
try{
  fs.mkdirSync(path.join(journalRoot,"build"),{recursive:true});
  fs.writeFileSync(path.join(journalRoot,"build","production_mode.json"),JSON.stringify({episode:fixtureEpisode}));
  const tracker=beginStage("secret-redaction",{root:journalRoot,episode:fixtureEpisode,next:`retry Authorization: Bearer ${bearer}`,command:["probe","--header",`Authorization: Bearer ${bearer}`],details:{authorization:`Bearer ${bearer}`,recoveryToken:"s15-recovery-visible-identity"}});
  tracker.heartbeat(`still failing Authorization: Client-ID ${clientId}`);
  tracker.fail(new Error(`request failed Authorization: Bearer ${bearer}`),{next:`inspect token=${tokenScheme}`,details:{sessionToken:tokenScheme}});
  const completed=beginStage("secret-redaction-complete",{root:journalRoot,episode:fixtureEpisode,details:{cookie:`session=${cookieOne}; csrf=${cookieTwo}`}});
  completed.complete({summary:`finished Authorization: Basic ${basic}`,next:`next Authorization: Token ${tokenScheme}`,details:{apiKey:"sk-journal-secret1234567890"}});
  const raw=fs.readFileSync(path.join(journalRoot,"build","stage_journal.json"),"utf8");
  for(const secret of [bearer,clientId,tokenScheme,basic,cookieOne,cookieTwo,"sk-journal-secret1234567890"]) assert.equal(raw.includes(secret),false,"stage journal must never persist credentials from command/error/metadata text");
  assert.equal(raw.includes("s15-recovery-visible-identity"),true,"stage journal retains non-secret recovery identity needed for exact replay binding");
} finally { fs.rmSync(journalRoot,{recursive:true,force:true}); }

const invocationRoot=fs.mkdtempSync(path.join(os.tmpdir(),"secret-redaction-invocation-")),priorCwd=process.cwd();
try{
  process.chdir(invocationRoot);
  logInvocation({tool:"secret-redaction-probe",args:["--header",`Authorization: Bearer ${bearer}`],exitCode:1,outputSummary:`request failed Authorization: Bearer ${bearer}`,metadata:{authorization:`Client-ID ${clientId}`,nested:{apiKey:"sk-ledger-secret1234567890",recoveryToken:"s15-ledger-visible-identity"}}});
  const raw=fs.readFileSync(path.join(invocationRoot,"build","tool_invocation_log.json"),"utf8");
  for(const secret of [bearer,clientId,"sk-ledger-secret1234567890"]) assert.equal(raw.includes(secret),false,"invocation ledger must never persist credentials from args/output/metadata");
  assert.equal(raw.includes("s15-ledger-visible-identity"),true,"invocation metadata retains non-secret recovery identity");
} finally { process.chdir(priorCwd); fs.rmSync(invocationRoot,{recursive:true,force:true}); }

console.log("test_secret_redaction: PASS (shared structured/text scrubbing, stage journal, invocation ledger)");
