#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {buildChannelStandards, applyStandardsUpdate, competitorSnapshotLearningProposal, validateChannelStandards, verifyLearningProposalEvidence} from "./lib/channel_standards.mjs";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {requireStageContext} from "./lib/stage_context.mjs";

verifyGateIntegrity("channel_standards.mjs");
requireStageContext("channel_standards.mjs");

const root=process.cwd(),args=process.argv.slice(2);
const value=name=>{const at=args.indexOf(name);return at<0?"":String(args[at+1]||"");};
const channel=value("--channel");
if(!channel)throw new Error("usage: npm run channel:standards -- --channel <channel-slug> [--check | --proposal path.json]");
const output=path.resolve(root,"research","channels",channel,"channel_standards.json");
if(!output.startsWith(path.resolve(root)+path.sep))throw new Error("channel output path escapes project root");
let doc;
const verifySourceEvidence=standard=>{
  for(const row of standard.sourceEvidence||[]){
    if(path.isAbsolute(row.path)||row.path.split(/[\\/]/).includes(".."))throw new Error("channel source evidence path is unsafe: "+row.path);
    const file=path.resolve(root,row.path);
    if(!file.startsWith(path.resolve(root)+path.sep)||!fs.existsSync(file))throw new Error("channel source evidence is missing: "+row.path);
    if(crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex")!==row.sha256)throw new Error("channel research changed since standards version "+standard.version+": "+row.path);
  }
};
if(value("--competitor-snapshot")){
  if(!fs.existsSync(output))throw new Error("channel standards must exist before creating a competitor learning proposal");
  const current=JSON.parse(fs.readFileSync(output,"utf8"));validateChannelStandards(current);verifySourceEvidence(current);
  const snapshotFile=path.resolve(root,value("--competitor-snapshot"));
  if(!snapshotFile.startsWith(path.resolve(root)+path.sep)||!fs.existsSync(snapshotFile))throw new Error("competitor snapshot path must resolve to a file inside the project");
  const snapshotRelative=path.relative(root,snapshotFile).replaceAll("\\","/");
  const proposal=competitorSnapshotLearningProposal({root,channel,snapshotPath:snapshotRelative,standards:current});
  verifyLearningProposalEvidence(root,proposal);
  const proposalBytes=JSON.stringify(proposal,null,2)+"\n";
  const proposalHash=crypto.createHash("sha256").update(proposalBytes).digest("hex");
  const proposalPath=path.resolve(root,"research","channels",channel,"standards_proposals",`competitor-${proposal.generatedAt.slice(0,10)}-${proposalHash.slice(0,12)}.json`);
  if(!proposalPath.startsWith(path.resolve(root)+path.sep))throw new Error("competitor proposal path escapes project root");
  fs.mkdirSync(path.dirname(proposalPath),{recursive:true});fs.writeFileSync(proposalPath,proposalBytes,{flag:"wx"});
  console.log("COMPETITOR SNAPSHOT PROPOSAL WRITTEN "+path.relative(root,proposalPath).replaceAll("\\","/")+"; standards unchanged");
  process.exit(0);
}
if(value("--proposal")){
  if(!fs.existsSync(output))throw new Error("channel standards must be generated before applying evidence updates");
  const current=JSON.parse(fs.readFileSync(output,"utf8"));
  validateChannelStandards(current);verifySourceEvidence(current);
  const proposalFile=path.resolve(root,value("--proposal"));
  if(!proposalFile.startsWith(path.resolve(root)+path.sep))throw new Error("proposal path escapes project root");
  const proposalBytes=fs.readFileSync(proposalFile),proposal=JSON.parse(proposalBytes.toString("utf8"));
  verifyLearningProposalEvidence(root,proposal);
  const approvalPath=value("--director-approval")?path.resolve(root,value("--director-approval")):null;
  if(approvalPath&&!approvalPath.startsWith(path.resolve(root)+path.sep))throw new Error("director approval path escapes project root");
  const directorApproval=approvalPath?JSON.parse(fs.readFileSync(approvalPath,"utf8")):null;
  const result=applyStandardsUpdate(current,proposal,{directorApproval,proposalSha256:crypto.createHash("sha256").update(proposalBytes).digest("hex")});
  const history=path.resolve(root,"research","channels",channel,"standards_history","v"+current.version+".json");
  if(!history.startsWith(path.resolve(root)+path.sep))throw new Error("standards history path escapes project root");
  fs.mkdirSync(path.dirname(history),{recursive:true});
  if(fs.existsSync(history))throw new Error("standards history already contains version "+current.version);
  fs.writeFileSync(history,JSON.stringify({...current,status:"superseded"},null,2)+"\n",{flag:"wx"});
  doc=result.after;
  console.log("Applied evidence-based standards update v"+result.before.version+" -> v"+doc.version+"; "+result.changes.length+" metric(s).");
}else if(args.includes("--check")){
  if(!fs.existsSync(output))throw new Error("channel standards missing; generate version 1 before checking");
  doc=JSON.parse(fs.readFileSync(output,"utf8"));
  validateChannelStandards(doc);verifySourceEvidence(doc);
  console.log("CHANNEL STANDARDS CHECK PASS "+channel+" v"+doc.version);
  process.exit(0);
}else{
  if(fs.existsSync(output))throw new Error("channel standards already exist; use --check or an evidence-backed --proposal update");
  doc=buildChannelStandards({root,channel});
  console.log("Derived "+Object.keys(doc.metrics).length+" metrics from "+doc.sampleCounts.winningTranscripts+" winning transcripts and "+doc.sampleCounts.visualVideos+" visual samples.");
}
validateChannelStandards(doc);
fs.mkdirSync(path.dirname(output),{recursive:true});
const temp=output+"."+process.pid+"."+crypto.randomBytes(5).toString("hex")+".tmp";
fs.writeFileSync(temp,JSON.stringify(doc,null,2)+"\n",{flag:"wx"});
fs.renameSync(temp,output);
console.log("CHANNEL STANDARDS WRITTEN "+path.relative(root,output).replaceAll("\\","/"));
