import assert from "node:assert/strict";
import {reprojectCandidateRights} from "./lib/candidate_normalizer.mjs";
import {FAIR_USE_RIGHTS_BASIS, SUPPORTED_LICENSES, isSupportedLicense} from "./lib/rights_licenses.mjs";
import fs from "node:fs";

// EP001 P04 (2026-10-14): 3,611 Pexels and 59 Unsplash candidates were normalized as fair-use excerpts because the approved
// stock licences had dropped out of SUPPORTED_LICENSES, and 1,412 Wikimedia/Commons/Smithsonian candidates had KNOWN rights
// but no evidence URL, so P05 refused to transfer any of them.
const registry = JSON.parse(fs.readFileSync(new URL("../config/provider_registry.json", import.meta.url), "utf8"));
const approved = JSON.stringify(registry).match(/"(pexels-license|pixabay-content-license|unsplash-license)"/g).map(value => value.slice(1, -1));
for (const licence of new Set(approved)) assert.ok(SUPPORTED_LICENSES.includes(licence), `registry-approved ${licence} is a supported licence`);

const pexels = {candidateId: "pexels:1", providerId: "pexels", sourceUrl: "https://www.pexels.com/video/dam-1/",
  rights: {status: "KNOWN", license: FAIR_USE_RIGHTS_BASIS, statement: "rights not stated by pexels", evidenceUri: "https://www.pexels.com/video/dam-1/",
    originalRights: {license: "pexels-license", rawRights: "Pexels License", rightsStatus: "review-required"}}};
const fixed = reprojectCandidateRights(pexels);
assert.equal(fixed.rights.license, "pexels-license", "a fallback whose original licence is now supported becomes that licence");
assert.equal(fixed.rights.statement, "Pexels License");
assert.equal(fixed.rights.originalRights, undefined);
assert.ok(isSupportedLicense(fixed.rights.license, {providerId: "pexels"}));

const commons = {candidateId: "wikimedia:2", providerId: "wikimedia", sourceUrl: "https://commons.wikimedia.org/wiki/File:Dam.jpg",
  rights: {status: "KNOWN", license: "cc-by-sa", statement: "CC BY-SA 4.0", evidenceUri: null}};
assert.equal(reprojectCandidateRights(commons).rights.evidenceUri, "https://commons.wikimedia.org/wiki/File:Dam.jpg", "a known licence is evidenced by its record page");

const youtube = {candidateId: "youtube:3", providerId: "youtube", sourceUrl: "https://www.youtube.com/watch?v=x",
  rights: {status: "KNOWN", license: FAIR_USE_RIGHTS_BASIS, statement: "standard YouTube licence", evidenceUri: "https://www.youtube.com/watch?v=x", originalRights: {license: "youtube"}}};
assert.equal(reprojectCandidateRights(youtube), youtube, "an unsupported original licence stays a fair-use fallback");
const unknown = {candidateId: "x:4", providerId: "x", sourceUrl: "https://example.org/a", rights: {status: "UNKNOWN", license: null, statement: null, evidenceUri: null}};
assert.equal(reprojectCandidateRights(unknown), unknown, "unknown rights are never upgraded");
console.log("rights reprojection: ok");
