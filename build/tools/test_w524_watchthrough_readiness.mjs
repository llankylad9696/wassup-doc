import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {inspectPFinalWatchthroughCapability,createPFinalWatchthroughReviewTransport} from './lib/p_actual_media_review.mjs';
import {makeTestTempDir,removeTempDirSafe} from './lib/test_temp.mjs';

const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
test('current bounded Luna policy reports the unqualified watch-through modalities', () => {
  const capability=inspectPFinalWatchthroughCapability({policy:{productionLunaTransport:{group:{outputAdmissionClass:'bounded-response-v1'}}}});
  assert.equal(capability.status,'FAIL');
  assert.equal(capability.code,'WATCHTHROUGH_MEDIA_ADMISSION_UNQUALIFIED');
  assert.deepEqual(capability.modalities,[]);
});
test('bound observer validates exact sample bytes and defers without fabricated media evidence', async () => {
  const root=makeTestTempDir('w524-watchthrough-');
  try {
    const dir=path.join(root,'samples');fs.mkdirSync(dir);
    const frames=[1,2].map(n=>{const bytes=Buffer.from(`jpeg-${n}`),relative=`samples/${n}.jpg`;fs.writeFileSync(path.join(root,relative),bytes);return {path:relative,sha256:hash(bytes),mediaType:'image/jpeg'};});
    const audioBytes=Buffer.from('wave'),audio={path:'samples/a.wav',sha256:hash(audioBytes),mediaType:'audio/wav'};fs.writeFileSync(path.join(root,audio.path),audioBytes);
    const context={root,stageId:'P12',episode:'EP901',runId:'run',policy:{productionLunaTransport:{group:{outputAdmissionClass:'bounded-response-v1'}}}};
    const observe=createPFinalWatchthroughReviewTransport({context});
    const request={scope:'P12_FINAL_WATCHTHROUGH',episodeId:'EP901',runId:'run',packets:[{sampleId:'beat',frames,audio}]};
    await assert.rejects(observe(request),error=>error.code==='AUTH_UNAVAILABLE'&&error.capabilityCode==='WATCHTHROUGH_MEDIA_ADMISSION_UNQUALIFIED');
    fs.writeFileSync(path.join(root,audio.path),'changed');
    await assert.rejects(observe(request),error=>error.code==='STALE_CHECKPOINT');
  } finally {removeTempDirSafe(root);}
});
