import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateVideoCost } from './video-pricing.js';

test('Seedance 按官方规格估算用量，含参考视频时应用最低 token 用量', () => {
  const request = { model: 'Doubao-Seedance-2.5', providerId: 'ait', protocol: 'ait', resolution: '720p', ratio: '16:9', duration: 5 };
  assert.equal(estimateVideoCost(request).min.toFixed(2), '7.56');
  assert.equal(estimateVideoCost({ ...request, hasReferenceVideo: true, referenceVideoSeconds: 2 }).min.toFixed(2), '8.16');
  assert.equal(estimateVideoCost({ ...request, hasReferenceVideo: true, referenceVideoSeconds: 10 }).min.toFixed(2), '13.61');
  assert.equal(estimateVideoCost({ ...request, duration: 30, hasReferenceVideo: true, referenceVideoSeconds: 15 }).min.toFixed(2), '45.36');
  const mini = estimateVideoCost({ ...request, model: 'Doubao-Seedance-2.0-mini', resolution: undefined });
  assert.equal(mini.min.toFixed(2), '2.48');
  assert.equal(mini.resolution, '720P');
  assert.equal(mini.referenceOnly, true);
});

test('HappyWan 按所选分辨率分别计算输入和输出，智能时长给出区间', () => {
  const request = { model: 'happywan', providerId: 'qianwen', protocol: 'dashscope', resolution: '720P', duration: 5 };
  const text = estimateVideoCost(request);
  assert.equal(text.min, 3);
  assert.equal(text.referenceOnly, false);
  assert.equal(estimateVideoCost({ ...request, providerId: 'ait', protocol: 'ait' }).referenceOnly, true);
  assert.equal(estimateVideoCost({ ...request, hasReferenceVideo: true }).needsReferenceDuration, true);
  assert.equal(estimateVideoCost({ ...request, hasReferenceVideo: true, referenceVideoSeconds: 3.5 }).min, 5.1);
  const smart = estimateVideoCost({ ...request, model: 'happywan-prime', duration: -1, hasReferenceVideo: true, referenceVideoSeconds: 5 });
  assert.equal(smart.min, 4.5);
  assert.equal(smart.max, 43.2);
});

test('MiniMax 区分图片免费额度、计费时长和分辨率', () => {
  const request = { providerId: 'minimax', protocol: 'minimax-v2', model: 'MiniMax-H3', resolution: '2K', duration: 5,
    imageCount: 7, hasReferenceVideo: true, referenceVideoSeconds: 4 };
  const flagship = estimateVideoCost(request);
  assert.equal(flagship.billableImages, 2);
  assert.equal(flagship.min.toFixed(2), '7.60');
  const max = estimateVideoCost({ ...request, model: 'MiniMax-H3-Max', resolution: '768P', imageCount: 3 });
  assert.equal(max.billableImages, 1);
  assert.equal(max.min.toFixed(2), '6.88');
  assert.ok(estimateVideoCost({ ...request, model: 'MiniMax-H3-Lite' }).reason);
  assert.equal(estimateVideoCost({ ...request, model: 'private-model' }), null);
});
