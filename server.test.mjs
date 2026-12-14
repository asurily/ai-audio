import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { happywanImageSelection } from './studio-shared.js';
import { createAppServer, createMemoryTaskStore, signedInFetch as fetch } from './test-support/signed-in.mjs';

function createTestApp(options) {
  return createAppServer({ ...options, taskStore: createMemoryTaskStore() });
}

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

async function close(server) {
  await new Promise((resolve) => server.close(resolve));
}

test('创建任务、查询状态并代理下载视频', async () => {
  const calls = [];
  const upstream = createServer(async (req, res) => {
    assert.equal(req.headers.authorization, 'Bearer test-key');
    calls.push(`${req.method} ${req.url}`);
    if (req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      assert.deepEqual(JSON.parse(body), {
        model: 'Doubao-Seedance-2.5',
        content: [{ type: 'text', text: '日出时的海面\n\n字幕要求：在画面下方生成清晰、易读的中文字幕，准确显示以下文字，不要改写：你好，世界' }],
        ratio: '16:9', duration: 30, generate_audio: false, watermark: false,
      });
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ id: 'task_123', status: 'queued' }));
    } else if (req.url.endsWith('/content')) {
      res.setHeader('Content-Type', 'video/mp4');
      if (req.headers.range) {
        assert.equal(req.headers.range, 'bytes=0-3');
        res.writeHead(206, { 'Content-Range': 'bytes 0-3/10', 'Accept-Ranges': 'bytes' });
        res.end(Buffer.from('mock'));
      } else {
        res.end(Buffer.from('mock-video'));
      }
    } else {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ id: 'task_123', status: 'succeeded' }));
    }
  });
  const upstreamUrl = await listen(upstream);
  const app = createTestApp({ apiKey: 'test-key', baseUrl: upstreamUrl });
  const appUrl = await listen(app);
  try {
    const page = await fetch(`${appUrl}/`);
    assert.match(await page.text(), /id="videoCost"/);
    const pricing = await fetch(`${appUrl}/video-pricing.js`);
    assert.equal(pricing.status, 200);
    assert.match(pricing.headers.get('content-type'), /^text\/javascript/);
    const created = await fetch(`${appUrl}/api/videos`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: '  日出时的海面  ', model: 'Doubao-Seedance-2.5', ratio: '16:9', duration: 30, generateAudio: false, subtitleEnabled: true, subtitleText: '你好，世界' }),
    });
    assert.equal(created.status, 200);
    assert.equal((await created.json()).id, 'task_123');
    const status = await fetch(`${appUrl}/api/videos/task_123`);
    assert.equal((await status.json()).status, 'succeeded');
    const admin = await fetch(`${appUrl}/api/admin/videos`);
    const adminData = await admin.json();
    assert.equal(adminData.total, 1);
    assert.equal(adminData.items[0].id, 'task_123');
    assert.equal(adminData.items[0].model, 'Doubao-Seedance-2.5');
    assert.equal(adminData.items[0].duration, 30);
    assert.equal(adminData.items[0].status, 'succeeded');
    assert.equal(typeof adminData.items[0].elapsedMs, 'number');
    assert.equal(adminData.items[0].downloadUrl, '/api/videos/task_123/content?download=1');
    const video = await fetch(`${appUrl}/api/videos/task_123/content?download=1`);
    assert.equal(video.headers.get('content-type'), 'video/mp4');
    assert.match(video.headers.get('content-disposition'), /attachment/);
    assert.equal(await video.text(), 'mock-video');
    const range = await fetch(`${appUrl}/api/videos/task_123/content`, { headers: { Range: 'bytes=0-3' } });
    assert.equal(range.status, 206);
    assert.equal(range.headers.get('content-range'), 'bytes 0-3/10');
    assert.equal(await range.text(), 'mock');
    assert.deepEqual(calls, ['POST /v1/videos', 'GET /v1/videos/task_123', 'GET /v1/videos/task_123/content', 'GET /v1/videos/task_123/content']);
  } finally {
    await close(app);
    await close(upstream);
  }
});

test('未配置密钥时返回清晰提示', async t => {
  const { mkdtemp, rm, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'unconfigured-video-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const providerFile = join(dir, 'providers.json');
  await writeFile(providerFile, JSON.stringify({ qianwen: { apiKey: '' }, aliyun: { apiKey: '' }, deepseek: { apiKey: 'script-only' } }));
  const app = createTestApp({ apiKey: '', providerFile });
  const url = await listen(app);
  try {
    const config = await fetch(`${url}/api/config`);
    assert.deepEqual(await config.json(), { configured: false });
    const response = await fetch(`${url}/api/videos`, { method: 'POST' });
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /VIDEO_API_KEY/);
  } finally {
    await close(app);
  }
});

test('拒绝超过 30 秒的视频', async () => {
  let called = false;
  const app = createTestApp({ apiKey: 'test-key', fetchImpl: async () => { called = true; } });
  const url = await listen(app);
  try {
    const response = await fetch(`${url}/api/videos`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: '测试', model: 'Doubao-Seedance-2.5', ratio: '16:9', duration: 31 }),
    });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /4–30/);
    assert.equal(called, false);
  } finally {
    await close(app);
  }
});

test('Seedance 2.5 接受 20 秒并保留上游失败原因', async () => {
  let submitted;
  const upstream = createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      submitted = JSON.parse(body);
      return res.end(JSON.stringify({ id: 'task_20s', status: 'queued' }));
    }
    res.end(JSON.stringify({ id: 'task_20s', status: 'failed', error: { code: 'UPSTREAM_FAILED', message: '生成服务处理失败' } }));
  });
  const upstreamUrl = await listen(upstream);
  const app = createTestApp({ apiKey: 'test-key', baseUrl: upstreamUrl });
  const url = await listen(app);
  try {
    const response = await fetch(`${url}/api/videos`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: '测试 20 秒视频', model: 'Doubao-Seedance-2.5', ratio: '16:9', duration: 20 }),
    });
    assert.equal(response.status, 200);
    assert.equal(submitted.duration, 20);
    assert.equal(submitted.model, 'Doubao-Seedance-2.5');
    assert.equal(submitted.ratio, '16:9');
    assert.equal(submitted.generate_audio, true);
    assert.equal(submitted.watermark, false);
    const status = await fetch(`${url}/api/videos/task_20s`);
    assert.equal((await status.json()).status, 'failed');
    const admin = await fetch(`${url}/api/admin/videos`);
    assert.equal((await admin.json()).items[0].error, '生成服务处理失败');
  } finally {
    await close(app);
    await close(upstream);
  }
});

test('Seedance 2.5 拒绝不足 4 秒的请求', async () => {
  let called = false;
  const app = createTestApp({ apiKey: 'test-key', fetchImpl: async () => { called = true; } });
  const url = await listen(app);
  try {
    const response = await fetch(`${url}/api/videos`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: '测试', model: 'Doubao-Seedance-2.5', ratio: '16:9', duration: 3 }),
    });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /4–30/);
    assert.equal(called, false);
  } finally {
    await close(app);
  }
});

test('Seedance 2.5 支持三档分辨率并拒绝其他档位', async () => {
  const submitted = [];
  const app = createTestApp({
    apiKey: 'test-key',
    fetchImpl: async (_url, options) => {
      submitted.push(JSON.parse(options.body));
      return new Response(JSON.stringify({ id: `task_resolution_${submitted.length}`, status: 'queued' }), {
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });
  const url = await listen(app);
  try {
    for (const resolution of ['480p', '720p', '1080p']) {
      const response = await fetch(`${url}/api/videos`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: '测试', model: 'Doubao-Seedance-2.5', ratio: '16:9', duration: 5, resolution }),
      });
      assert.equal(response.status, 200);
      assert.equal(submitted.at(-1).resolution, resolution);
    }
    const invalid = await fetch(`${url}/api/videos`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: '测试', model: 'Doubao-Seedance-2.5', ratio: '16:9', duration: 5, resolution: '2K' }),
    });
    assert.equal(invalid.status, 400);
    assert.match((await invalid.json()).error, /480p、720p、1080p/);
    assert.equal(submitted.length, 3);
  } finally {
    await close(app);
  }
});

test('非 2.5 模型拒绝超过 15 秒的视频', async () => {
  let called = false;
  const app = createTestApp({ apiKey: 'test-key', fetchImpl: async () => { called = true; } });
  const url = await listen(app);
  try {
    const response = await fetch(`${url}/api/videos`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: '测试', model: 'Doubao-Seedance-2.0-fast', ratio: '16:9', duration: 20 }),
    });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /4–15/);
    assert.equal(called, false);
  } finally {
    await close(app);
  }
});

test('上传首帧时组装多模态 content 并要求 adaptive 比例', async () => {
  let upstreamBody;
  const upstream = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    upstreamBody = JSON.parse(body);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ id: 'task_i2v', status: 'queued' }));
  });
  const upstreamUrl = await listen(upstream);
  const app = createTestApp({ apiKey: 'test-key', baseUrl: upstreamUrl });
  const appUrl = await listen(app);
  try {
    const ok = await fetch(`${appUrl}/api/videos`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: '让画面动起来', model: 'MiniMax-H3', ratio: 'adaptive', duration: 5, resolution: '2K',
        assets: [{ role: 'first_frame', url: 'data:image/png;base64,aGVsbG8=' }],
      }),
    });
    assert.equal(ok.status, 200);
    assert.deepEqual(upstreamBody.content, [
      { type: 'text', text: '让画面动起来' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,aGVsbG8=' }, role: 'first_frame' },
    ]);
    assert.equal(upstreamBody.ratio, 'adaptive');
    assert.equal(upstreamBody.resolution, '2K');
    assert.equal(upstreamBody.aigc_watermark, false);
    const noAdaptive = await fetch(`${appUrl}/api/videos`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: '测试', model: 'Doubao-Seedance-2.0', ratio: 'adaptive', duration: 5 }),
    });
    assert.equal(noAdaptive.status, 400);
    assert.match((await noAdaptive.json()).error, /画面比例/);
  } finally {
    await close(app);
    await close(upstream);
  }
});

test('Doubao-Seedance-2.5 参考素材：组装 content、显式比例、数量上限', async () => {
  let upstreamBody;
  const upstream = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    upstreamBody = JSON.parse(body);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ id: 'task_sd25', status: 'queued' }));
  });
  const upstreamUrl = await listen(upstream);
  const app = createTestApp({ apiKey: 'test-key', baseUrl: upstreamUrl });
  const appUrl = await listen(app);
  const png = 'data:image/png;base64,aGVsbG8=';
  try {
    const ok = await fetch(`${appUrl}/api/videos`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: '参考图片生成品牌短片', model: 'Doubao-Seedance-2.5', ratio: '16:9', duration: 15,
        assets: [{ role: 'reference_image', url: png }, { role: 'reference_audio', url: 'data:audio/mpeg;base64,aGVsbG8=' }],
      }),
    });
    assert.equal(ok.status, 200);
    assert.equal(upstreamBody.content.length, 3);
    assert.deepEqual(upstreamBody.content[1], { type: 'image_url', image_url: { url: png }, role: 'reference_image' });
    assert.equal(upstreamBody.ratio, '16:9');
    assert.equal(upstreamBody.watermark, false);
    assert.equal(upstreamBody.aigc_watermark, undefined);
    const tooMany = await fetch(`${appUrl}/api/videos`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: '测试', model: 'Doubao-Seedance-2.5', ratio: '16:9', duration: 5,
        assets: Array.from({ length: 31 }, () => ({ role: 'reference_image', url: png })),
      }),
    });
    assert.equal(tooMany.status, 400);
    assert.match((await tooMany.json()).error, /最多上传 30 张/);
    const frames = await fetch(`${appUrl}/api/videos`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: '测试', model: 'Doubao-Seedance-2.5', ratio: '16:9', duration: 5,
        assets: [{ role: 'first_frame', url: png }],
      }),
    });
    assert.equal(frames.status, 200);
    assert.equal(upstreamBody.content[1].role, 'first_frame');
    assert.equal(upstreamBody.ratio, '16:9');
  } finally {
    await close(app);
    await close(upstream);
  }
});

test('素材规则校验：混用、仅音频、H3-Max 参考均拒绝', async () => {
  const app = createTestApp({ apiKey: 'test-key', fetchImpl: async () => { throw new Error('不应调用上游'); } });
  const url = await listen(app);
  const post = (payload) => fetch(`${url}/api/videos`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
  const png = 'data:image/png;base64,aGVsbG8=';
  const mp3 = 'data:audio/mpeg;base64,aGVsbG8=';
  try {
    const mixed = await post({ prompt: 't', model: 'MiniMax-H3', ratio: '16:9', duration: 5, assets: [{ role: 'first_frame', url: png }, { role: 'reference_image', url: png }] });
    assert.equal(mixed.status, 400);
    assert.match((await mixed.json()).error, /混用/);
    const audioOnly = await post({ prompt: 't', model: 'MiniMax-H3', ratio: '16:9', duration: 5, assets: [{ role: 'reference_audio', url: mp3 }] });
    assert.equal(audioOnly.status, 400);
    assert.match((await audioOnly.json()).error, /音频/);
    const maxRef = await post({ prompt: 't', model: 'MiniMax-H3-Max', ratio: '16:9', duration: 5, assets: [{ role: 'reference_image', url: png }] });
    assert.equal(maxRef.status, 400);
    assert.match((await maxRef.json()).error, /多模态参考/);
    const badRole = await post({ prompt: 't', model: 'MiniMax-H3', ratio: '16:9', duration: 5, assets: [{ role: 'middle_frame', url: png }] });
    assert.equal(badRole.status, 400);
    assert.match((await badRole.json()).error, /middle_frame/);
  } finally {
    await close(app);
  }
});

test('AIT 配置的 HappyWan 使用嵌套请求体提交文生视频和参考素材任务', async t => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'ait-happywan-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const calls = [];
  const app = createTestApp({
    apiKey: 'ait-test', baseUrl: 'https://ait.example', providerFile: join(dir, 'providers.json'),
    fetchImpl: async (url, { method = 'GET', headers, body }) => {
      calls.push({ url, method, headers, body: body && JSON.parse(body) });
      if (method === 'POST') return Response.json({ id: `ait_task_${calls.length}`, status: 'queued' });
      if (url.endsWith('/content')) return new Response('video', { headers: { 'Content-Type': 'video/mp4' } });
      return Response.json({ id: 'ait_task_2', status: 'succeeded' });
    },
  });
  const url = await listen(app);
  t.after(() => close(app));
  const modelResponse = await fetch(url + '/api/providers/ait/models', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'video', model: 'happywan' }),
  });
  assert.equal(modelResponse.status, 201);
  const { id: model } = await modelResponse.json();
  const submit = request => fetch(url + '/api/videos', {
    method: 'POST', body: JSON.stringify({ model, ratio: 'adaptive', duration: 5, generateAudio: true, ...request }),
  });
  const textTask = await submit({ prompt: '月光下的小猫', taskType: 'auto', resolution: '1080P' });
  assert.equal(textTask.status, 200);
  assert.deepEqual(await textTask.json(), { id: 'ait_task_1', status: 'queued' });
  const assets = [
    { role: 'reference_image', url: 'https://example.org/character.jpg' },
    { role: 'reference_video', url: 'https://example.org/motion.mp4' },
    { role: 'reference_image', url: 'https://example.org/prop.png' },
  ];
  const refTask = await submit({ prompt: '视频1抱着图2，图1经过', taskType: 'reference', resolution: '720P', assets });
  assert.equal(refTask.status, 200);
  assert.deepEqual(await refTask.json(), { id: 'ait_task_2', status: 'queued' });
  assert.deepEqual(calls.map(call => call.body), [
    {
      model: 'happywan', input: { prompt: '月光下的小猫' },
      parameters: { reference_task_type: 'auto', ratio: 'adaptive', resolution: '1080P', duration: 5, audio: true },
    },
    {
      model: 'happywan', input: { prompt: '视频1抱着图2，图1经过', media: assets.map(({ role, url }) => ({ type: role, url })) },
      parameters: { reference_task_type: 'reference', ratio: 'adaptive', resolution: '720P', duration: 5, audio: true },
    },
  ]);
  for (const call of calls) assert.deepEqual(call.headers, { Authorization: 'Bearer ait-test', 'Content-Type': 'application/json' });
  const status = await fetch(url + '/api/videos/ait_task_2');
  assert.equal((await status.json()).status, 'succeeded');
  const download = await fetch(url + '/api/videos/ait_task_2/content?download=1');
  assert.equal(await download.text(), 'video');
  assert.deepEqual(calls.map(call => `${call.method} ${call.url}`), [
    'POST https://ait.example/v1/videos', 'POST https://ait.example/v1/videos',
    'GET https://ait.example/v1/videos/ait_task_2', 'GET https://ait.example/v1/videos/ait_task_2/content',
  ]);
});

test('千问配置持久化后可用旧模型 ID 生成、查询并下载 HappyWan 视频', async (t) => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'happywan-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const endpoint = 'https://maas.qianwenaiapi.com';
  const videoUrl = 'https://cdn.example/video.mp4';
  const options = {
    providerFile: join(dir, 'providers.json'), apiKey: '', taskStore: createMemoryTaskStore(),
    async fetchImpl(url, init) {
      if (url === videoUrl) {
        assert.deepEqual(init.headers, { Range: 'bytes=0-1' });
        return new Response('ok', { status: 206, headers: { 'Content-Range': 'bytes 0-1/2' } });
      }
      assert.equal(init.headers.Authorization, 'Bearer mock-key');
      if (init.method === 'POST') {
        assert.equal(url, endpoint + '/api/v1/services/aigc/video-generation/video-synthesis');
        assert.equal(init.headers['X-DashScope-Async'], 'enable');
        assert.deepEqual(JSON.parse(init.body), {
          model: 'happywan', input: { prompt: '测试', media: [{ type: 'first_frame', url: 'https://example.org/start.jpg' }] },
          parameters: { reference_task_type: 'auto', resolution: '1080P', duration: 45, ratio: 'adaptive', audio: false },
        });
        return Response.json({ output: { task_id: 'abc', task_status: 'PENDING' } });
      }
      assert.equal(url, endpoint + '/api/v1/tasks/abc');
      return Response.json({ output: { task_id: 'abc', task_status: 'SUCCEEDED', video_url: videoUrl } });
    },
  };
  const setup = createAppServer(options);
  const base = await listen(setup);
  try {
    for (const apiKey of ['mock-key', '']) {
      const saved = await fetch(base + '/api/providers/qianwen', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ baseUrl: endpoint, apiKey }),
      });
      assert.deepEqual(await saved.json(), { configured: true });
    }
  } finally { await close(setup); }
  const app = createAppServer(options);
  t.after(() => close(app));
  const url = await listen(app);
  const providers = await (await fetch(url + '/api/providers')).json();
  assert.ok(!providers.items.some(item => item.id === 'aliyun'));
  assert.deepEqual(providers.items.find(item => item.id === 'qianwen'), { id: 'qianwen', configured: true, baseUrl: endpoint });
  const created = await fetch(url + '/api/videos', {
    method: 'POST', body: JSON.stringify({ model: 'happywan', prompt: '测试', duration: 45, ratio: 'adaptive',
      resolution: '1080P', generateAudio: false, assets: [{ role: 'first_frame', url: 'https://example.org/start.jpg' }] }),
  });
  assert.deepEqual(await created.json(), { id: 'qianwen_YWJj', status: 'pending', error: '' });
  const admin = await (await fetch(url + '/api/admin/videos?refresh=1')).json();
  assert.equal(admin.items[0].status, 'succeeded');
  const download = await fetch(url + admin.items[0].downloadUrl, { headers: { Range: 'bytes=0-1' } });
  assert.equal(download.status, 206);
  assert.equal(await download.text(), 'ok');
});

test('新增并编辑服务商和模型，使用登记的地址、密钥和模型处理任务', async (t) => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'model-catalog-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const calls = [];
  const app = createAppServer({ apiKey: '', taskStore: createMemoryTaskStore(), providerFile: join(dir, 'registry.json'),
    async fetchImpl(url, init) {
      calls.push({ url, token: init.headers.Authorization, model: init.body && JSON.parse(init.body).model });
      if (url.endsWith('/chat/completions')) return Response.json({ choices: [{ message: { content: '{}' } }] });
      if (url.endsWith('/content')) return new Response('video');
      return Response.json({ id: 'task1', status: init.method === 'POST' ? 'queued' : 'succeeded' });
    },
  });
  const url = await listen(app);
  t.after(() => close(app));
  const send = async (path, method, body, status) => {
    const response = await fetch(url + path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal(response.status, status);
    return response.json();
  };
  const service = await send('/api/providers', 'POST', { name: '新服务', protocol: 'ait', baseUrl: 'https://mock.example', apiKey: 'new-key' }, 201);
  const path = '/api/providers/' + service.id;
  await send(path, 'PUT', { name: '制作团队', baseUrl: 'https://mock.example/studio' }, 200);
  await send(path, 'PUT', { baseUrl: 'https://elsewhere.example' }, 400);
  const model = await send(path + '/models', 'POST', { model: 'MiniMax-H3', type: 'video' }, 201);
  await send(path + '/models', 'POST', { model: 'MiniMax-H3', type: 'video' }, 409);
  await send(path + '/models/' + model.id, 'PUT', { model: 'video-v2', name: '制作视频', type: 'video' }, 200);
  const chat = await send(path + '/models', 'POST', { model: 'chat-v2', type: 'script' }, 201);
  const catalog = (await (await fetch(url + '/api/catalog')).json()).items;
  const saved = catalog.find(item => item.id === service.id);
  assert.equal(saved.name, '制作团队');
  assert.equal(saved.models.find(item => item.id === model.id).name, '制作视频');
  assert.equal(saved.apiKey, undefined);
  const task = await send('/api/videos', 'POST', { model: model.id, prompt: '画面', duration: 8, ratio: '16:9' }, 200);
  const poll = await fetch(url + '/api/videos/' + task.id);
  assert.equal((await poll.json()).status, 'succeeded');
  const video = await fetch(url + '/api/videos/' + task.id + '/content');
  assert.equal(await video.text(), 'video');
  await send('/api/scripts', 'POST', { model: chat.id, videoModel: model.id, duration: 8, messages: [{ role: 'user', content: '场景' }] }, 502);
  assert.deepEqual(calls.map(call => call.url), ['/v1/videos', '/v1/videos/task1', '/v1/videos/task1/content', '/v1/chat/completions'].map(path => 'https://mock.example/studio' + path));
  assert.equal(calls[0].model, 'video-v2');
  assert.equal(calls[3].model, 'chat-v2');
  assert.ok(calls.every(call => call.token === 'Bearer new-key'));
  await send(path, 'DELETE', undefined, 200);
  await send(path, 'DELETE', undefined, 404);
  assert.equal((await fetch(url + '/api/videos/' + task.id + '/content')).status, 410);
  await send('/api/providers/qianwen', 'DELETE', undefined, 200);
  const restarted = createAppServer({ providerFile: join(dir, 'registry.json'), apiKey: 'test-key',
    fetchImpl: () => assert.fail('已删除模型不能转发给其他服务商') });
  const next = await listen(restarted);
  t.after(() => close(restarted));
  const remaining = (await (await fetch(next + '/api/catalog')).json()).items;
  assert.ok(remaining.some(item => item.id === 'ait'));
  assert.ok(!remaining.some(item => [service.id, 'qianwen'].includes(item.id)));
  for (const id of [model.id, 'happywan', 'qianwen-happywan-prime']) {
    const response = await fetch(next + '/api/videos', { method: 'POST', body: JSON.stringify({ model: id, prompt: '测试', duration: 8, ratio: '16:9' }) });
    assert.equal(response.status, 400);
  }
});

test('HappyWan 自动模式按参考图选择任务，文件和地址共享 50 张额度', () => {
  const urls = ['https://example.org/input.jpg', 'oss://dashscope-instant/ref.png'];
  assert.equal(happywanImageSelection('auto', 0, []).taskType, 'auto');
  assert.equal(happywanImageSelection('auto', 50, []).taskType, 'reference');
  assert.equal(happywanImageSelection('auto', 0, urls).taskType, 'reference');
  const mixed = happywanImageSelection('auto', 48, urls);
  assert.equal(mixed.count, 50);
  assert.equal(mixed.error, '');
  assert.match(happywanImageSelection('reference', 49, urls).error, /最多 50 张/);
  assert.match(happywanImageSelection('auto', 0, ['file:///ref.png']).error, /地址无效/);
  assert.equal(happywanImageSelection('edit', 48, urls).taskType, 'edit');
});

test('千问 HappyWan 标准版和 Prime 按顺序转发 50 张参考图，拒绝第 51 张', async t => {
  const { mkdtemp, rm, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'happywan-images-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const providerFile = join(dir, 'providers.json');
  await writeFile(providerFile, JSON.stringify({ qianwen: { apiKey: 'qianwen-test' } }));
  const calls = [];
  const app = createTestApp({ providerFile, async fetchImpl(url, init) {
    calls.push(JSON.parse(init.body));
    assert.equal(init.headers['X-DashScope-OssResourceResolve'], 'enable');
    return Response.json({ output: { task_id: String(calls.length), task_status: 'PENDING' } });
  } });
  const url = await listen(app);
  t.after(() => close(app));
  const images = Array.from({ length: 50 }, (_, i) => ({ role: 'reference_image', url: `https://example.org/${i}.jpg` }));
  images[0].url = 'data:image/png;base64,aGVsbG8=';
  images[1].url = 'oss://dashscope-instant/input.png';
  const assets = [...images, { role: 'reference_video', url: 'https://example.org/input.mp4' },
    { role: 'reference_audio', url: 'data:audio/mpeg;base64,YQ==' }];
  for (const model of ['happywan', 'happywan-prime']) {
    const submit = assets => fetch(url + '/api/videos', { method: 'POST',
      body: JSON.stringify({ model: 'qianwen-' + model, taskType: 'reference', assets, duration: 5, ratio: '16:9' }) });
    assert.equal((await submit(assets)).status, 200);
    const payload = calls.at(-1);
    assert.equal(payload.model, model);
    assert.equal(payload.parameters.reference_task_type, 'reference');
    assert.deepEqual(payload.input.media, assets.map(({ role, url }) => ({ type: role, url })));
    const tooMany = await submit([...images, { role: 'reference_image', url: 'https://example.org/extra.jpg' }]);
    assert.equal(tooMany.status, 400);
    assert.match((await tooMany.json()).error, /参考图片最多上传 50 张/);
  }
  assert.equal(calls.length, 2);
});

test('千问 HappyWan Prime 按任务模式提交，按上游 ID 查询并读取输出时长', async t => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'qianwen-video-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const calls = [];
  let status = 'RUNNING';
  const app = createAppServer({ providerFile: join(dir, 'providers.json'), taskStore: createMemoryTaskStore(),
    async fetchImpl(url, init) {
      assert.equal(init.headers.Authorization, 'Bearer qianwen-test');
      if (init.method === 'POST') {
        assert.equal(url, 'https://maas.qianwenaiapi.com/api/v1/services/aigc/video-generation/video-synthesis');
        assert.equal(init.headers['X-DashScope-Async'], 'enable');
        calls.push(JSON.parse(init.body));
        return Response.json({ output: { task_id: 'remote-1', task_status: 'PENDING' } });
      }
      assert.equal(url, 'https://maas.qianwenaiapi.com/api/v1/tasks/remote-1');
      return Response.json({ request_id: 'req-7', output: { task_id: 'remote-1', task_status: status,
        ...(status === 'FAILED' ? { code: 'InvalidParameter', message: '素材不匹配' } : {}) },
        ...(status === 'SUCCEEDED' ? { usage: { duration: 14, output_video_duration: 7.2 } } : {}) });
    },
  });
  const url = await listen(app);
  t.after(() => close(app));
  const saved = await fetch(url + '/api/providers/qianwen', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ apiKey: 'qianwen-test' }) });
  assert.equal(saved.status, 200);
  const asset = { role: 'reference_video', url: 'https://example.org/input.mp4' };
  async function submit(taskType, assets, duration, ratio) {
    return fetch(url + '/api/videos', { method: 'POST', body: JSON.stringify({ model: 'qianwen-happywan-prime', taskType, assets, duration, ratio }) });
  }
  for (const mode of ['reference', 'edit', 'extend']) {
    const response = await submit(mode, [asset], mode === 'edit' ? -1 : 2, mode === 'reference' ? '21:9' : 'adaptive');
    assert.equal(response.status, 200);
    const payload = calls.at(-1);
    assert.equal(payload.parameters.reference_task_type, mode);
    assert.equal(payload.model, 'happywan-prime');
    assert.deepEqual(payload.input, { media: [{ type: 'reference_video', url: asset.url }] });
  }
  assert.equal((await submit('edit', [asset], 5, 'adaptive')).status, 400);
  assert.equal((await submit('extend', [asset, { role: 'reference_image', url: 'https://x.org/a.png' }], 5, 'adaptive')).status, 400);
  assert.equal((await submit('reference', [{ ...asset, url: 'data:video/mp4;base64,YQ==' }], 5, '16:9')).status, 400);
  const admin = await (await fetch(url + '/api/admin/videos')).json();
  const poll = async () => (await fetch(url + '/api/videos/' + admin.items[0].id)).json();
  assert.equal((await poll()).status, 'running');
  status = 'SUCCEEDED';
  assert.equal((await poll()).duration, 7.2);
  status = 'FAILED';
  assert.match((await poll()).error, /InvalidParameter.*素材不匹配/);
  status = 'CANCELED';
  assert.equal((await poll()).status, 'canceled');
  status = 'UNKNOWN';
  assert.match((await poll()).error, /24 小时/);
});

test('MiniMax 官方 V2 按模型提交、校验参数，查询和下载均使用原服务商', async t => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'minimax-v2-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const payloads = [];
  const mediaUrl = 'https://cdn.example/video.mp4';
  let status = 'running';
  const app = createAppServer({
    providerFile: join(dir, 'providers.json'), apiKey: 'ait-test', taskStore: createMemoryTaskStore(),
    async fetchImpl(url, options) {
      if (url === mediaUrl) {
        assert.deepEqual(options.headers, { Range: 'bytes=0-2' });
        return new Response('mp4', { status: 206, headers: { 'content-range': 'bytes 0-2/9' } });
      }
      assert.equal(options.headers.Authorization, 'Bearer official-test');
      if (options.method === 'POST') {
        assert.equal(url, 'https://api.minimax.cn/v2/video_generation');
        payloads.push(JSON.parse(options.body));
        return Response.json({ task_id: String(payloads.length) });
      }
      assert.equal(url, 'https://api.minimax.cn/v2/query/video_generation/4');
      return Response.json({ task: { id: '4', status, duration: 7, content: { url: mediaUrl },
        ...(status === 'failed' ? { error: { message: '素材格式错误' } } : {}) } });
    },
  });
  const url = await listen(app);
  t.after(() => close(app));
  const configured = await fetch(url + '/api/providers/minimax', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ apiKey: 'official-test' }) });
  assert.equal(configured.status, 200);
  const catalog = (await (await fetch(url + '/api/catalog')).json()).items;
  const models = catalog.find(p => p.id === 'minimax').models;
  assert.deepEqual(models.map(m => m.model), ['MiniMax-H3', 'MiniMax-H3-Highspeed', 'MiniMax-H3-Lite', 'MiniMax-H3-Max']);
  const submit = (model, extra) => fetch(url + '/api/videos', { method: 'POST', body: JSON.stringify({ model: model.id, prompt: '测试', duration: 7, ratio: '21:9', generateAudio: false, ...extra }) });
  let id;
  for (const model of models) {
    const isMax = model.model.endsWith('-Max');
    const response = await submit(model, isMax ? { promptExpansionMode: 'quality', assets: [{ role: 'reference_image', url: 'mm_file://42' }] } : {});
    assert.equal(response.status, 200);
    id = (await response.json()).id;
    const payload = payloads.at(-1);
    assert.equal(payload.model, model.model);
    assert.equal(payload.resolution, model.model === 'MiniMax-H3' ? '2K' : '768P');
    assert.equal(payload.generate_audio, false);
    if (isMax) {
      assert.deepEqual(payload.extra, { prompt_expansion_mode: 'quality' });
      assert.deepEqual(payload.content[1], { type: 'image_url', image_url: { url: 'mm_file://42' }, role: 'reference_image' });
    }
  }
  assert.equal((await submit(models[2], { resolution: '2K' })).status, 400);
  assert.equal((await submit(models[3], { duration: 4 })).status, 400);
  assert.equal((await submit(models[0], { ratio: 'adaptive' })).status, 400);
  assert.equal((await submit(models[2], { ratio: 'adaptive', assets: [{ role: 'reference_video', url: mediaUrl }] })).status, 400);
  assert.equal((await submit(models[0], { prompt: '字'.repeat(7001) })).status, 400);
  const poll = async () => (await (await fetch(url + '/api/videos/' + id)).json());
  assert.equal((await poll()).status, 'running');
  status = 'failed';
  assert.equal((await poll()).error, '素材格式错误');
  status = 'cancelled';
  assert.equal((await poll()).status, 'cancelled');
  status = 'succeeded';
  assert.equal((await poll()).duration, 7);
  const video = await fetch(url + '/api/videos/' + id + '/content?download=1', { headers: { Range: 'bytes=0-2' } });
  assert.equal(video.status, 206);
  assert.equal(video.headers.get('content-range'), 'bytes 0-2/9');
  assert.equal(await video.text(), 'mp4');
});
