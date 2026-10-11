import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {validate as validateSchema} from "../schema_check.mjs";
import {renderGraphHash} from "../render_graph.mjs";
import {p11ManifestContentHash} from "../p_chapter_audit.mjs";
import {validateChapterManifest} from "../../p11_render_chapters.mjs";
import {canonicalJson} from "../provider_contracts.mjs";
import {schema,digest,digestRaw,contained,readJson,byRole,result,byReceiptPath} from "../p_stage_gate_common.mjs";

export function validateP11({context,outputs=[],phase="post"}={}){
  const errors=[];
  if(phase==="pre"){
    if(!fs.existsSync(path.join(context.paths.receipts,"P10.json")))errors.push("missing prerequisite P10");
    return result(errors);
  }
  for(const [role,name] of [["chapter-audit","PChapterAuditV1"],["chapter-render-manifest","ChapterRenderManifestV1"]]){
    const rows=outputs.filter(row=>row.role===role);
    if(rows.length!==1||!rows[0].payload){errors.push(`P11 output ${name} missing or ambiguous`);continue;}
    const row=rows[0];errors.push(...validateSchema(row.payload,schema(name)));
    try{
      // The supplied writer rows exist before the P11 receipt is published.
      const file=contained(context.root,row.path);
      if(digest(file)!==row.sha256||JSON.stringify(canonicalJson(readJson(file)))!==JSON.stringify(canonicalJson(row.payload)))errors.push(`P11 output bytes changed: ${role}`);
    }catch(error){errors.push(`P11 output ${role} cannot be verified: ${error.message}`);}
  }
  if(errors.length)return result(errors);
  const audit=byRole(outputs,"chapter-audit"),manifest=byRole(outputs,"chapter-render-manifest");
  try{
    const input=readJson(path.join(context.root,byReceiptPath(context,"P10","chapter-input")));
    const expected=input.chapters.map(row=>row.chapterId).sort(),actual=manifest.chapters.map(row=>row.id).sort();
    const audited=audit.chapters.map(row=>row.chapterId).sort();
    const auditHash=crypto.createHash("sha256").update(JSON.stringify(audit)).digest("hex");
    if(audit.episodeId!==context.episode||audit.runId!==context.runId||audit.renderGraphHash!==manifest.renderGraphHash||
        audit.chapterManifestHash!==p11ManifestContentHash(manifest)||manifest.auditHash!==auditHash||
        audit.chapters.some(row=>row.pass!==true||row.checks.length!==6||row.checks.some(check=>check.status!=="PASS")||row.inputHash!==manifest.chapters.find(ch=>ch.id===row.chapterId)?.inputFingerprint)||
        JSON.stringify(expected)!==JSON.stringify(actual)||JSON.stringify(expected)!==JSON.stringify(audited)||
        manifest.episodeId!==context.episode||manifest.runId!==context.runId)errors.push("P11 audit or current render manifest does not cover every locked chapter");
    for(const chapter of manifest.chapters){
      if(digestRaw(contained(context.root,chapter.path))!==chapter.sha256)errors.push(`P11 chapter bytes changed: ${chapter.id}`);
    }
    const legacy={episode:context.episode,chapters:manifest.chapters.map(row=>({id:row.id,dur:input.chapters.find(ch=>ch.chapterId===row.id)?.presentationEndMs/1000-input.chapters.find(ch=>ch.chapterId===row.id)?.presentationStartMs/1000}))};
    const checked=validateChapterManifest({manifest:legacy,root:context.root,episode:context.episode});
    if(!checked.ok)errors.push(...checked.errors);
  }catch(error){errors.push(`P11 manifest/audit binding failed: ${error.message}`);}
  return result(errors);
}
