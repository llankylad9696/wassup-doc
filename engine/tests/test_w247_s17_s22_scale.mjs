import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runGeneratedResiduals } from '../stages/S17/generated-residuals/generated_residuals_stage.mjs';
import { runMediaCensus } from '../stages/S18/media-census/media_census_stage.mjs';

import { runMusic } from '../stages/S19/music/music_stage.mjs';
import { runSfx } from '../stages/S20/sfx/sfx_stage.mjs';
import { runStoryboard } from '../stages/S21/storyboard-cycles/storyboard_stage.mjs';
import { runBridge } from '../stages/S22/storyboard-lock-compile-render-input-bridge/bridge_stage.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const fixtureHead = '8ce25f57e2e5a639272667be7a39d80f1651b054';
const base = { expectedHead: fixtureHead, actualHead: fixtureHead, runIdentity: 'W247-scale-fixture', projectIdentity: 'synthetic-video1', episodeIdentity: 'EP900' };
const sha = (char) => char.repeat(64);
const jsonBytes = (value) => Buffer.byteLength(JSON.stringify(value));
const jsonSha = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function fixture(slotCount) {
  const durationMs = 720_000 * slotCount / 369;
  const items = Array.from({ length: slotCount }, (_, index) => {
    const startMs = Math.round(index * durationMs / slotCount);
    const endMs = Math.round((index + 1) * durationMs / slotCount);
    return {
      name: `slot-${index}`, allocationId: `allocation-${index}`, beatId: `beat-${index}`, scriptBeatId: `beat-${index}`,
      startMs, endMs, timelineStartSec: startMs / 1000, timelineEndSec: endMs / 1000,
      mediaType: 'image', tier: 'historical-api', lane: 'visual-primary', sourceMixClass: 'archivalActualSubjectAndEra',
      visualIntent: `Review verified archival material for beat ${index}`, mustShow: ['the documented subject'], mustAvoid: ['unsupported reconstruction'], outcome: 'selected',
    };
  });
  const entityCount = Math.round(95 * slotCount / 369);
  const coverageEntities = Array.from({ length: entityCount }, (_, index) => {
    const from = Math.floor(index * slotCount / entityCount);
    const to = Math.floor((index + 1) * slotCount / entityCount);
    const linked = items.slice(from, to);
    return {
      entityId: `entity-${index}`, type: 'place', normalizedLabel: `Video 1 synthetic entity ${index}`,
      allocationIds: linked.map((item) => item.allocationId), beatIds: linked.map((item) => item.beatId),
    };
  });
  const plan = { stageId: 'S09', status: 'succeeded', plan: { durationMs, channelId: 'fixture-scale-channel', formatId: 'documentary', items, coverageEntities }, outputHash: sha('a') };
  const manifest = {
    stageId: 'S16', status: 'succeeded', manifestHash: sha('b'), outputHash: sha('c'),
    manifest: { selections: items.map((item) => ({ allocationId: item.allocationId, mediaType: 'image', tier: 'historical-api', sourceProvider: 'nara', sourceMixClass: 'archivalActualSubjectAndEra', outcome: 'selected' })) },
  };
  const chapterCount = Math.round(12 * slotCount / 369);
  const scenes = Array.from({ length: chapterCount }, (_, index) => {
    const from = Math.floor(index * slotCount / chapterCount);
    const to = Math.floor((index + 1) * slotCount / chapterCount);
    return {
      sceneId: `chapter-${index}`, startMs: Math.round(index * durationMs / chapterCount), endMs: Math.round((index + 1) * durationMs / chapterCount),
      allocationIds: items.slice(from, to).map((item) => item.allocationId), treatments: [],
    };
  });
  return { durationMs, plan, manifest, scenes };
}

function timed(metrics, id, fn) {
  const start = performance.now();
  const value = fn();
  metrics[id] = { wallMs: Number((performance.now() - start).toFixed(3)), outputJsonBytes: jsonBytes(value), rssAfterBytes: process.memoryUsage().rss };
  return value;
}

function runScale(slotCount) {
  const input = fixture(slotCount);
  const metrics = {};
  const generated = timed(metrics, 'S17', () => runGeneratedResiduals({ ...base, manifest: input.manifest, residuals: [] }));
  assert.equal(generated.status, 'succeeded');
  const census = timed(metrics, 'S18', () => runMediaCensus({
    ...base, plan: input.plan, manifest: input.manifest, generated, transcriptDurationMs: input.durationMs, projectRoot: root,
  }));
  assert.equal(census.status, 'succeeded');
  const music = timed(metrics, 'S19', () => runMusic({
    ...base, census, durationMs: input.durationMs, producerId: 'music-author', reviewerId: 'music-reviewer',
    cues: [{ cueId: 'music-bed', startMs: 0, endMs: input.durationMs, source: 'owned', mediaSha256: sha('e'), rights: { basis: 'owned' }, provenance: { source: 'owned-library' }, volumeDb: -18 }],
    reviews: [{ cueId: 'music-bed', decision: 'final' }],
  }));
  const sfxCues = Array.from({ length: 12 }, (_, index) => ({
    cueId: `sfx-${index}`, kind: 'transition', startMs: Math.round(index * input.durationMs / 12),
    endMs: Math.round((index + 1) * input.durationMs / 12), source: 'owned', mediaSha256: sha('f'),
    rights: { basis: 'owned' }, provenance: { source: 'owned-library' }, volumeDb: -24,
  }));
  const sfx = timed(metrics, 'S20', () => runSfx({
    ...base, census, music, durationMs: input.durationMs, producerId: 'sfx-author', reviewerId: 'sfx-reviewer',
    cues: sfxCues, reviews: sfxCues.map(({ cueId }) => ({ cueId, decision: 'final' })),
  }));
  const storyboard = timed(metrics, 'S21', () => runStoryboard({
    ...base, census, music, sfx, durationMs: input.durationMs, producerId: 'storyboard-author',
    revisions: [{ revisionId: 'revision-1', scenes: input.scenes, review: { reviewerId: 'independent-reviewer', clean: true, findings: [] } }],
  }));
  const bridge = timed(metrics, 'S22', () => runBridge({
    ...base, storyboard, census, music, sfx, transcript: { stageId: 'S05', status: 'succeeded', outputHash: sha('d') }, fps: 30,
  }));
  for (const [stage, result] of Object.entries({ S17: generated, S18: census, S19: music, S20: sfx, S21: storyboard, S22: bridge })) {
    assert.equal(result.status, 'succeeded', `${stage} should accept the synthetic scale fixture`);
  }
  metrics.S22.dataModuleBytes = Buffer.byteLength(bridge.dataModule);
  metrics.S22.renderInputJsonBytes = jsonBytes(bridge.renderInput);
  return { slotCount, entityCount: input.plan.plan.coverageEntities.length, chapterCount: input.scenes.length, metrics, censusJsonSha256: jsonSha(census), censusOutputHash: census.outputHash };
}

const oneX = runScale(369);

const twoX = runScale(738);
console.log(JSON.stringify({ status: 'passed', fixture: 'synthetic S16 selections; one reviewed music bed, twelve reviewed SFX cues, provider/model/render results pre-stubbed', oneX, twoX, processMaxRssBytes: process.resourceUsage().maxRSS * 1024 }));
