// Existing generation tests exercise the application through a signed-in administrator.
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scryptSync } from 'node:crypto';
import { after } from 'node:test';
import { createAppServer as createServer } from '../server.mjs';
export { createMemoryTaskStore } from '../server.mjs';

const directory = mkdtempSync(join(tmpdir(), 'studio-tests-'));
after(() => rmSync(directory, { recursive: true, force: true }));
const accountFile = join(directory, 'accounts.json');
const credentials = { username: 'admin', password: 'test-password' };
const salt = 'test-only-salt';
writeFileSync(accountFile, JSON.stringify([{ username: 'admin', role: 'admin', salt, hash: scryptSync(credentials.password, salt, 64).toString('hex') }]));
const cookies = new Map();
export function createAppServer(options) {
  const server = createServer({ accountFile, providerFile: join(directory, 'providers.json'), ...options });
  server.on('listening', () => cookies.delete('http://127.0.0.1:' + server.address().port));
  return server;
}
export async function signedInFetch(url, options = {}) {
  const origin = new URL(url).origin;
  if (!cookies.has(origin)) {
    const response = await fetch(origin + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(credentials) });
    if (!response.ok) throw new Error('测试账号登录失败');
    cookies.set(origin, response.headers.get('set-cookie').split(';')[0]);
  }
  return fetch(url, { ...options, headers: { ...options.headers, Cookie: cookies.get(origin) } });
}
