import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const derive = promisify(scrypt);
const initialAdmin = {
  username: 'admin', role: 'admin',
  salt: '757dad7774f027561f9ba75847096999',
  hash: '8d9eb4c562fe9cd2433d130a6b290835049518ac99f91db3b8af8f36c21c1dde5215478244b65bdc2774eff6fdc2d5be8738bff27120c5929b5b1574fc0a257f',
};
const lifetime = 12 * 3600;
const publicAccount = ({ username, role }) => ({ username, role });
function fail(message, status) { throw Object.assign(new Error(message), { status }); }

export function createAccounts(file) {
  const sessions = new Map();
  const attempts = new Map();
  let pending = Promise.resolve();
  async function read() {
    try { return JSON.parse(await readFile(file, 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return [initialAdmin]; throw error; }
  }
  function cookieToken(req) {
    return /(?:^|;\s*)studio_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
  }
  function cookie(req, token, age) {
    return `studio_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${req.socket.encrypted || req.headers.origin?.startsWith('https://') ? '; Secure' : ''}`;
  }
  return {
    async current(req) {
      await pending;
      const token = cookieToken(req);
      const session = sessions.get(token);
      if (!session) return null;
      if (session.until <= Date.now()) { sessions.delete(token); return null; }
      const account = (await read()).find(item => item.username === session.username);
      return account ? publicAccount(account) : null;
    },
    async login(req, res, body) {
      const ip = req.socket.remoteAddress;
      const now = Date.now();
      for (const [key, entry] of attempts) if (entry.until <= now) attempts.delete(key);
      for (const [key, entry] of sessions) if (entry.until <= now) sessions.delete(key);
      const attempt = attempts.get(ip) || { count: 0, until: now + 600_000 };
      if (attempt.count >= 15) fail('登录尝试过于频繁，请稍后重试。', 429);
      attempt.count++;
      attempts.set(ip, attempt);
      if (typeof body?.password !== 'string' || body.password.length > 256) fail('账号或密码错误。', 401);
      await pending;
      const account = (await read()).find(item => item.username === body.username);
      const expected = account || initialAdmin;
      const hash = await derive(body.password, expected.salt, 64);
      if (!timingSafeEqual(hash, Buffer.from(expected.hash, 'hex')) || !account) fail('账号或密码错误。', 401);
      attempts.delete(ip);
      sessions.delete(cookieToken(req));
      const token = randomBytes(32).toString('hex');
      sessions.set(token, { username: account.username, until: now + lifetime * 1000 });
      res.setHeader('Set-Cookie', cookie(req, token, lifetime));
      return publicAccount(account);
    },
    logout(req, res) {
      sessions.delete(cookieToken(req));
      res.setHeader('Set-Cookie', cookie(req, '', 0));
    },
    async list() { await pending; return (await read()).map(publicAccount); },
    save(username, body) {
      const operation = pending.then(async () => {
        const items = await read();
        const name = username ?? body?.username;
        if (typeof name !== 'string' || !/^[\p{L}\p{N}_.-]{1,40}$/u.test(name)) fail('账号需为 1–40 个字母、汉字、数字、点、横线或下划线。', 400);
        const existing = items.find(item => item.username === name);
        if (username && !existing) fail('账号不存在。', 404);
        if (!username && existing) fail('账号已存在。', 409);
        if (!['admin', 'user'].includes(body?.role)) fail('请选择有效角色。', 400);
        if (name === 'admin' && body.role !== 'admin') fail('内置管理员须保留 admin 角色。', 400);
        const next = { ...existing, username: name, role: body.role };
        if (!existing || body.password) {
          if (typeof body.password !== 'string' || body.password.length < 8 || body.password.length > 256) fail('密码长度须为 8–256 个字符。', 400);
          next.salt = randomBytes(16).toString('hex');
          next.hash = (await derive(body.password, next.salt, 64)).toString('hex');
        }
        if (existing) items[items.indexOf(existing)] = next;
        else items.push(next);
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file + '.tmp', JSON.stringify(items), { mode: 0o600 });
        await rename(file + '.tmp', file);
        if (existing && body.password) {
          for (const [key, session] of sessions) if (session.username === name) sessions.delete(key);
        }
        return publicAccount(next);
      });
      pending = operation.catch(() => {});
      return operation;
    },
  };
}
