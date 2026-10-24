import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {spawnSync} from "node:child_process";
import {cacheKey, readVerifiedCache, sourceDigest, verifiedCacheDirectory, writeVerifiedCache} from "./lib/verified_release_cache.mjs";

test("only intact exact-key success entries are reusable", () => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"w520-cache-"));
  try {
    assert.equal(spawnSync("git",["init","-q"],{cwd:root,windowsHide:true,shell:false}).status,0);
    const key=cacheKey(["verifier-v1",{tag:"a",evidence:{identity:"b"}}]);
    const value={head:"a".repeat(40),verified:{hash:"b".repeat(64)}};
    assert.equal(readVerifiedCache(root,"lineage-release",key),null);
    writeVerifiedCache(root,"lineage-release",key,value);
    assert.deepEqual(readVerifiedCache(root,"lineage-release",key),value);
    assert.equal(readVerifiedCache(root,"lineage-release",cacheKey(["changed evidence"])),null);
    const file=path.join(verifiedCacheDirectory(root),`lineage-release-${key}.json`);
    assert.equal(fs.existsSync(path.join(root,"build")),false,"the cache never writes into the working tree");
    assert.equal(spawnSync("git",["status","--porcelain"],{cwd:root,encoding:"utf8",windowsHide:true,shell:false}).stdout,"","the cache leaves the checkout clean");
    const entry=JSON.parse(fs.readFileSync(file,"utf8"));
    entry.value.verified.hash="c".repeat(64);
    fs.writeFileSync(file,JSON.stringify(entry));
    assert.equal(readVerifiedCache(root,"lineage-release",key),null,"a modified result must trigger verification");
    fs.writeFileSync(file,"{garbled");
    assert.equal(readVerifiedCache(root,"lineage-release",key),null,"malformed cache bytes must trigger verification");
  } finally {fs.rmSync(root,{recursive:true,force:true});}
});

test("source and identity changes select another cache key", () => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"w520-source-"));
  try {
    const source=path.join(root,"verifier.mjs");fs.writeFileSync(source,"export const version = 1;");
    const first=sourceDigest([source]),one=cacheKey([first,"root","tag-oid","commit-oid",{evidence:"A"}]);
    fs.writeFileSync(source,"export const version = 2;");
    const second=sourceDigest([source]);
    assert.notEqual(first,second);
    assert.notEqual(one,cacheKey([second,"root","tag-oid","commit-oid",{evidence:"A"}]));
    for (const changed of [[first,"other-root","tag-oid","commit-oid",{evidence:"A"}],[first,"root","other-tag","commit-oid",{evidence:"A"}],[first,"root","tag-oid","other-commit",{evidence:"A"}],[first,"root","tag-oid","commit-oid",{evidence:"B"}]])assert.notEqual(one,cacheKey(changed));
  } finally {fs.rmSync(root,{recursive:true,force:true});}
});

test("lineage cache entries hold only object ids, never the multi-MB release record (director, 2026-10-12)", () => {
  // The full record (up to ~7 MB) exceeded the 2 MB entry cap, so every persistent lookup missed and the 46-77 s verification re-ran per process.
  const source = fs.readFileSync(new URL("./lib/provider_qualification_release.mjs", import.meta.url), "utf8");
  assert.match(source, /writeVerifiedCache\(root,"lineage-release",key,\{head,projectionOid:verified\.projectionOid,evidenceOid:verified\.evidenceOid\}\)/);
  assert.match(source, /readGitObjects\(root,\[stored\.evidenceOid\]\)/, "a hit re-reads the release blob by its content-addressed id");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "verified-cache-cap-"));
  try {
    const key = cacheKey(["cap"]);
    writeVerifiedCache(root, "lineage-release", key, {blob: "x".repeat(2_100_000)});
    assert.equal(readVerifiedCache(root, "lineage-release", key), null, "oversized entries are rejected, so callers must keep entries small");
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
});

test("verifier source digest ignores CRLF vs LF checkouts (W721)", () => {
  // The engine checkout is LF and channel checkouts are CRLF; ship tooling (engine code) and channel processes must agree, or
  // each invalidates the other's lineage prefix and per-release entries (EP001 P00 re-verified 45 releases, 442 s, 2026-10-24).
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"w721-digest-"));
  try {
    const lf=path.join(dir,"lf.mjs"), crlf=path.join(dir,"crlf.mjs"), other=path.join(dir,"other.mjs");
    fs.writeFileSync(lf,"export const a = 1;\nexport const b = 2;\n"); fs.writeFileSync(crlf,"export const a = 1;\r\nexport const b = 2;\r\n");
    fs.writeFileSync(other,"export const a = 1;\nexport const b = 3;\n");
    assert.equal(sourceDigest([lf]), sourceDigest([crlf]), "line endings do not change the verifier identity");
    assert.notEqual(sourceDigest([lf]), sourceDigest([other]), "a content change still changes it");
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});
