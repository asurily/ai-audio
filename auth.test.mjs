import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { scryptSync } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createAppServer, createMemoryTaskStore } from './server.mjs';

test('登录、页面和 API 权限、人员分配与会话撤销', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'studio-auth-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const accountFile = join(directory, 'accounts.json');
  const adminPassword = 'test-admin-password';
  const salt = 'auth-test-salt';
  await writeFile(accountFile, JSON.stringify([{ username: 'admin', role: 'admin', salt,
    hash: scryptSync(adminPassword, salt, 64).toString('hex') }]));
  const app = createAppServer({ accountFile, providerFile: join(directory, 'providers.json'), taskStore: createMemoryTaskStore() });
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(() => new Promise(resolve => app.close(resolve)));
  const base = 'http://127.0.0.1:' + app.address().port;
  const request = (path, cookie, method = 'GET', body) => fetch(base + path, {
    method, redirect: 'manual', headers: { Cookie: cookie || '', 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const login = async (username, password) => {
    const response = await request('/api/login', '', 'POST', { username, password });
    assert.equal(response.status, 200);
    const cookie = response.headers.get('set-cookie');
    assert.match(cookie, /HttpOnly/);
    return cookie.split(';')[0];
  };
  for (const path of ['/', '/admin', '/admin.html', '/scripts', '/people', '/providers']) {
    assert.equal((await request(path)).headers.get('location'), '/login');
  }
  for (const path of ['/api/catalog', '/api/admin/videos', '/api/people', '/api/videos/a/content']) {
    assert.equal((await request(path)).status, 401);
  }
  assert.equal((await request('/api/videos', '', 'POST', {})).status, 401);
  assert.equal((await request('/api/login', '', 'POST', { username: 'admin', password: 'wrong' })).status, 401);
  const admin = await login('admin', adminPassword);
  const member = { username: '编辑一', password: 'user-test-pass', role: 'user' };
  assert.equal((await request('/api/people', admin, 'POST', member)).status, 201);
  assert.equal((await request('/api/people', admin, 'POST', member)).status, 409);
  assert.equal((await request('/api/people/admin', admin, 'PUT', { role: 'user' })).status, 400);
  assert.ok(!(await readFile(accountFile, 'utf8')).includes(member.password));
  assert.match(await (await request('/', admin)).text(), /href="\/people"/);
  const user = await login(member.username, member.password);
  for (const path of ['/', '/scripts', '/admin']) {
    const response = await request(path, user);
    assert.equal(response.status, 200);
    assert.doesNotMatch(await response.text(), /href="\/(people|providers)"/);
  }
  assert.equal((await request('/api/admin/videos', user)).status, 200);
  assert.equal((await request('/api/catalog', user)).status, 200);
  for (const path of ['/people', '/providers']) assert.equal((await request(path, user)).headers.get('location'), '/');
  for (const path of ['/api/people', '/api/providers', '/api/providers/ait/models']) {
    assert.equal((await request(path, user, 'POST', {})).status, 403);
  }
  assert.equal((await request('/api/providers/ait', user, 'DELETE')).status, 403);
  const path = '/api/people/' + encodeURIComponent(member.username);
  assert.equal((await request(path, admin, 'PUT', { role: 'admin' })).status, 200);
  assert.equal((await request('/people', user)).status, 200);
  assert.equal((await request(path, admin, 'PUT', { role: 'user' })).status, 200);
  assert.equal((await request('/api/people', user)).status, 403);
  assert.equal((await request(path, admin, 'PUT', { role: 'user', password: 'new-test-pass' })).status, 200);
  assert.equal((await request('/api/catalog', user)).status, 401);
  const next = await login(member.username, 'new-test-pass');
  assert.equal((await request('/logout', next, 'POST')).headers.get('location'), '/login');
  assert.equal((await request('/api/catalog', next)).status, 401);
});
