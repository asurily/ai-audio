import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { once } from 'node:events';
import { createAppServer, createMemoryTaskStore } from './test-support/signed-in.mjs';

test('CLI 使用独立会话完成脚本、复核、图生视频、等待和下载', async t => {
  const home = await mkdtemp(join(tmpdir(), 'yingke-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const script = { title: '日出', reply: '已生成', style: '写实', shots: [
    { scene: '海边', duration: 5, camera: '推近', audio: '海浪', speech: [], transition: '淡出' },
  ] };
  let video, polls = 0, calls = 0;
  const server = createAppServer({
    apiKey: 'mock-key', taskStore: createMemoryTaskStore(),
    fetchImpl: async (url, options) => {
      calls++;
      if (url.endsWith('/chat/completions')) {
        const result = options.body.includes('质检员') ? { summary: '通过', issues: [] } : script;
        return Response.json({ choices: [{ message: { content: JSON.stringify(result) } }] });
      }
      if (url.endsWith('/videos')) {
        video = JSON.parse(options.body);
        return Response.json({ data: { task_id: 'test-id', status: 'QUEUED' } });
      }
      if (url.endsWith('/content')) return new Response('movie', { headers: { 'Content-Type': 'video/mp4' } });
      if (url.endsWith('/bad')) return Response.json({ status: 'failed', error: { message: '失败' } });
      if (url.endsWith('/slow')) return Response.json({ status: 'running' });
      return Response.json({ data: { status: ++polls > 2 ? 'completed' : 'running' } });
    },
  });
  server.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  function cli(args, code = 0, stdin = '') {
    return new Promise((accept, reject) => {
      const proc = execFile(process.execPath, [resolve('cli/index.mjs'), ...args, '--json'],
        { cwd: home, env: { ...process.env, HOME: home, YINGKE_URL: origin }, timeout: 10000 },
        (error, stdout, stderr) => {
          try {
            assert.equal(error?.code ?? 0, code, stdout + stderr);
            assert.equal(code === 1 ? stdout : stderr, '');
            accept(JSON.parse(code === 1 ? stderr : stdout));
          } catch (e) { reject(e); }
        });
      proc.stdin.end(stdin);
    });
  }
  assert.match((await cli(['models'], 1)).error, /login/);
  const login = ['login', '--username', 'admin', '--password-stdin'];
  assert.equal((await cli(login, 0, 'test-password\n')).username, 'admin');
  const dir = join(home, '.yingke');
  const cookie = join(dir, (await readdir(dir))[0]);
  assert.equal((await stat(cookie)).mode & 0o777, 0o600);
  assert.doesNotMatch(await readFile(cookie, 'utf8'), /test-password/);
  assert.match((await cli(['models', '--url', 'http://localhost:1234'], 1)).error, /login/);
  const catalog = await cli(['models']);
  assert.ok(catalog.items[0].configured);
  assert.doesNotMatch(JSON.stringify(catalog), /mock-key|baseUrl/);
  await cli(['video', 'create', '--model', 'typo', '--prompt', 'test'], 1);
  await cli(['video', 'create', '--prompt', 'test', '--timeout', '5'], 1);
  assert.equal(calls, 0);
  const draft = await cli(['script', 'create', '--prompt', '海边日出', '--duration', '5']);
  await writeFile(join(home, 'draft.json'), JSON.stringify(draft));
  assert.equal((await cli(['script', 'review', 'draft.json'])).summary, '通过');
  await writeFile(join(home, 'frame.jpg'), 'frame');
  const result = await cli(['video', 'create', '--script', 'draft.json', '--image', 'frame.jpg', '--no-audio']);
  assert.equal(result.id, 'test-id');
  assert.equal(result.status, 'queued');
  assert.equal(video.content[0].text, draft.prompt);
  assert.equal(video.content[1].image_url.url, 'data:image/jpeg;base64,ZnJhbWU=');
  assert.equal(video.generate_audio, false);
  assert.equal((await cli(['video', 'status', result.id])).status, 'running');
  assert.equal((await cli(['video', 'wait', result.id, '--interval', '1'])).status, 'completed');
  assert.equal((await cli(['video', 'list'])).items[0].id, result.id);
  assert.equal((await cli(['video', 'wait', 'bad'], 2)).error, '失败');
  assert.match((await cli(['video', 'wait', 'slow', '--timeout', '1'], 1)).error, /超时/);
  const download = ['video', 'download', result.id, '-o', 'out.mp4'];
  const { file } = await cli(download);
  assert.equal(await readFile(file, 'utf8'), 'movie');
  await writeFile(file, 'keep');
  await cli(download, 1);
  assert.equal(await readFile(file, 'utf8'), 'keep');
  assert.ok(!(await readdir(home)).some(name => name.endsWith('.part')));
  await cli(['logout']);
  assert.deepEqual(await readdir(dir), []);
  await cli(['models'], 1);
});
