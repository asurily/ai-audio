import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { reviewScript } from './script-review.js';
import { parseReviewResponse, buildReviewMessages } from './script-service.mjs';
import { createAppServer, createMemoryTaskStore, signedInFetch as fetch } from './test-support/signed-in.mjs';
const shot = (texts = [], extras = {}) => ({ duration: 5, scene: '雨中街道', camera: '缓推', audio: '雨声持续', transition: '切镜', speech: texts.map((text) => ({ speaker: '旁白', text })), ...extras });
const review = (...shots) => reviewScript({ style: '电影感', shots }).issues;
test('跨镜头和同镜头重复台词都能识别，忽略标点与大小写', () => {
  assert.ok(review(shot(['你好，世界。']), shot(['你好世界！'])).some((i) => i.code === 'duplicate_speech' && i.shots.join() === '1,2'));
  assert.ok(review(shot(['你好，世界。你好，世界。'])).some((i) => i.code === 'duplicate_speech' && i.shots.join() === '1'));
  assert.ok(review(shot(['Hello world!', 'HELLO WORLD.'])).some((i) => i.code === 'duplicate_speech'));
});
test('检查长台词中的重复句子，不把自身长句和子句重复计算', () => {
  assert.ok(review(shot(['故事从这里开始。欢迎你回家。']), shot(['欢迎你回家。'])).some((i) => i.code === 'duplicate_speech'));
  assert.equal(review(shot(['这是一段很长但是没有重复的说明文字。好。'], { duration: 15 })).length, 0);
});
test('近似重复、台词多处出现和超时给出可定位建议', () => {
  assert.ok(review(shot(['今天我们一起去看海边的日出']), shot(['今天我们一起去看海边的日出吧'])).some((i) => i.code === 'similar_speech'));
  assert.ok(review(shot(['欢迎来到这座城市'], { scene: '人物说：欢迎来到这座城市' })).some((i) => i.code === 'speech_in_description'));
  assert.ok(review(shot(['很长的台词'.repeat(12)])).some((i) => i.code === 'speech_too_long'));
});
test('连续雨声音乐、猫叫和无旁白不作为重复朗读', () => {
  assert.equal(review(shot([], { audio: '雨声、音乐持续，猫叫“喵”' }), shot([], { audio: '延续雨声、音乐，猫叫“喵”' })).length, 0);
  const old = shot([], { audio: '无旁白；无对白，只有雨声' }); delete old.speech;
  assert.deepEqual(review(old, old).map((i) => i.code), ['legacy_audio', 'legacy_audio']);
});
test('旧版脚本有明确标注的台词也能检查，但不会宣称完整通过', () => {
  const old = shot([], { audio: '雨声；旁白：“欢迎来到这座城市”' }); delete old.speech;
  const issues = review(old, old);
  assert.ok(issues.some((i) => i.code === 'duplicate_speech'));
  assert.ok(issues.some((i) => i.code === 'legacy_audio'));
});
test('AI 复核校验镜头范围、结构和证据', () => {
  const result = { summary: '发现重复', issues: [{ severity: 'warning', shots: [1, 2], message: '语义重复', evidence: '同一内容反复描述', suggestion: '合并表述' }] };
  assert.equal(parseReviewResponse(JSON.stringify(result), 2).issues[0].code, 'ai_review');
  assert.throws(() => parseReviewResponse(JSON.stringify(result), 1), /镜头编号/);
  assert.throws(() => parseReviewResponse('null', 2), /结果/);
  assert.match(buildReviewMessages({ title: 'test', style: 'test', shots: [shot()] })[0].content, /不能当作重复台词/);
});
test('AI 复核接口验证输入并返回检查结果，不改写原稿', async (t) => {
  let calls = 0;
  const server = createAppServer({ apiKey: 'test-key', taskStore: createMemoryTaskStore(), fetchImpl: async (url, options) => {
    calls++;
    assert.ok(url.endsWith('/v1/chat/completions'));
    const body = JSON.parse(options.body);
    assert.equal(body.model, 'qwen3.8-flash');
    assert.equal(JSON.parse(body.messages[1].content).shots[0].speech[0].text, '欢迎回来');
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ summary: '没有发现明显问题', issues: [] }) } }] }));
  } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const body = { model: 'qwen3.8-flash', duration: 5, script: { title: '回家', style: '电影', shots: [shot(['欢迎回来'])] } };
  const post = (data) => fetch(`http://127.0.0.1:${server.address().port}/api/scripts/review`, { method: 'POST', body: JSON.stringify(data) });
  const response = await post(body); assert.equal(response.status, 200); assert.deepEqual((await response.json()).issues, []);
  assert.equal((await post({ ...body, duration: 30 })).status, 400);
  assert.equal((await post({ ...body, model: 'bad' })).status, 400);
  assert.equal(calls, 1);
});
