import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { credentials, sessions } from './auth.mjs';

function localAddress() {
  // Resolve relative to the linked CLI, never an arbitrary caller's working directory.
  let port;
  try {
    port = parseEnv(readFileSync(new URL('../.env', import.meta.url), 'utf8')).PORT;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (port && !/^\d+$/.test(port)) throw new Error('项目 PORT 无效，请指定 --url。');
  return 'http://localhost:' + (port || 3002);
}

export function client(address = process.env.YINGKE_URL || localAddress()) {
  const url = new URL(address);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
      !(url.protocol === 'https:' || (local && url.protocol === 'http:'))) {
    throw new Error('请使用 HTTPS 服务根地址，本机可用 http://localhost:3002。');
  }
  const session = sessions(url.origin);
  async function request(path, body, signal = AbortSignal.timeout(200_000)) {
    const cookie = await session.read();
    if (!cookie && path !== '/api/login') throw new Error('请先运行 yingke login 登录 ' + url.origin);
    const response = await fetch(url.origin + path, {
      method: body ? 'POST' : 'GET', signal, redirect: 'manual',
      headers: { ...(cookie && { cookie }), ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
    }).catch(error => {
      if (signal.aborted) throw signal.reason;
      throw new Error('无法连接 ' + url.origin + '，请检查服务和 YINGKE_URL。');
    });
    if (path === '/logout' && response.status === 303) return response;
    if (!response.ok) {
      const detail = await response.json().catch(() => null);
      const expired = response.status === 401 && path !== '/api/login';
      throw new Error(expired ? '会话已失效，请重新运行 yingke login。' : detail?.error || 'HTTP ' + response.status);
    }
    return response;
  }
  return {
    request,
    json: async (...args) => (await request(...args)).json(),
    async login(options) {
      const response = await request('/api/login', await credentials(options, url.origin));
      const account = await response.json();
      await session.save(response);
      return account;
    },
    async logout() {
      if (await session.read()) {
        try { await request('/logout', {}); }
        finally { await session.clear(); }
      }
      return { loggedOut: true };
    },
  };
}
