// One-time refresh of the approved profile's treatment projection after requalification; user approval kept verbatim.
import fs from "node:fs"; import path from "node:path"; import {pathToFileURL} from "node:url";
const root=path.resolve(process.argv[2]); const imp=p=>import(pathToFileURL(path.join(root,p)).href);
const t=await imp("build/tools/lib/treatment_registry.mjs"),q=await imp("build/tools/lib/qualification_identity.mjs"),c=await imp("build/tools/lib/capability_registry.mjs"),b=await imp("build/tools/lib/channel_profile_builder.mjs"),v=await imp("build/tools/lib/channel_profile_validator.mjs");
const f=path.join(root,"build/config/channel_profiles.json"),cfg=JSON.parse(fs.readFileSync(f,"utf8")),id="titanic-works",profile=cfg.profiles[id];
const registry=t.loadTreatmentRegistry(root),qualifications=q.loadTreatmentQualifications({root,registry});
const snap=c.buildCapabilitySnapshot({registry,qualifications,engineCommit:"0".repeat(40),profileId:id,qualificationInputsHash:q.qualificationInputsHash(root)});
const approval=JSON.stringify(profile.userApproval),before=profile.registrySnapshotHash;
profile.registrySnapshotHash=b.hashTreatmentRegistrySnapshot(snap); profile.profileHash=v.profileHash(profile);
if(JSON.stringify(profile.userApproval)!==approval)throw new Error("approval changed");
fs.writeFileSync(f,JSON.stringify(cfg,null,2)+"\n"); console.log(root,"projection",before?.slice(0,12),"->",profile.registrySnapshotHash.slice(0,12));
