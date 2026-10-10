import assert from "node:assert/strict";
import path from "node:path";
import {test} from "node:test";
import {recordAdoptionReplayReuse} from "./lib/provider_qualification_release.mjs";
import {readReuseLedger} from "./lib/reuse_ledger.mjs";
import {makeTestTempDir,removeTempDirSafe} from "./lib/test_temp.mjs";
import {assertFixtureEpisode,FIXTURE_RANGE_LABEL} from "./lib/fixture_episode.mjs";

test("adoption replay hits only after complete current evidence was validated",()=>{
  const root=makeTestTempDir("adopt-replay-reuse-");
  try {
    const series=FIXTURE_RANGE_LABEL.match(/^EP(\d)/)?.[1];
    const targetEpisode=assertFixtureEpisode(`EP${series}00`,"test adoption replay identity");
    const nextEpisode=assertFixtureEpisode(`EP${series}01`,"test changed adoption replay identity");
    const input={root,releaseTag:"engine-release-fixture",engineTreeHash:"a".repeat(64),qualificationProjectionDigest:"b".repeat(64),targetChannel:"fixture-channel",targetEpisode,adoptionManifest:{schemaVersion:2,releaseIdentityHash:"c".repeat(64)},command:["node","production_mode.mjs","--adopt-release","--episode",targetEpisode]};
    assert.equal(recordAdoptionReplayReuse({...input,validatedEvidence:true}).outcome,"ran");
    assert.equal(recordAdoptionReplayReuse({...input,validatedEvidence:true}).outcome,"hit");
    const rows=readReuseLedger({ledgerPath:path.join(root,"build/runtime/reuse_ledger.jsonl")});
    assert.deepEqual(rows.map(row=>row.outcome),["ran","hit"]);
    assert.equal(recordAdoptionReplayReuse({...input,targetEpisode:nextEpisode,validatedEvidence:false}).missReason,"no-record");
  } finally {removeTempDirSafe(root);}
});

test("uncached adoption replay of the critical suite has room for the release-train test",async()=>{
  const {ADOPTION_REPLAY_TIMEOUT_MS}=await import("./lib/../protected_validation_evidence.mjs");
  const {testTimeoutMs}=await import("./lib/test_timeouts.mjs");
  assert(ADOPTION_REPLAY_TIMEOUT_MS>=2*testTimeoutMs("test_engine_release_train.mjs"),"ship 40 adoption timed out: the whole-suite bound must exceed the release-train test's own bound with headroom");
});
