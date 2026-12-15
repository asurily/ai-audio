import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { text } from 'node:stream/consumers';

export function sessions(origin) {
  const dir = join(homedir(), '.yingke');
  const file = join(dir, createHash('sha256').update(origin).digest('hex'));
  return {
    async read() {
      try { return await readFile(file, 'utf8'); }
      catch (error) {
        if (error.code === 'ENOENT') return '';
        throw error;
      }
    },
    async save(response) {
      const cookie = response.headers.get('set-cookie')?.split(';')[0];
      if (!/^studio_session=[a-f0-9]{64}$/.test(cookie)) throw new Error('服务未返回有效会话。');
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const tmp = file + '.' + randomUUID();
      await writeFile(tmp, cookie, { mode: 0o600, flag: 'wx' });
      await rename(tmp, file);
    },
    clear: () => unlink(file),
  };
}

export async function credentials(options, origin) {
  const input = process.stdin;
  if (options['password-stdin']) {
    if (!options.username || input.isTTY) throw new Error('请指定 --username 并通过管道传入密码。');
    return { username: options.username, password: (await text(input)).replace(/\r?\n$/, '') };
  }
  if (!input.isTTY) throw new Error('请在终端登录，或使用 --username 和 --password-stdin。');
  let hidden = false;
  const output = new Writable({
    write(chunk, encoding, done) {
      if (!hidden) process.stderr.write(chunk);
      done();
    },
  });
  const terminal = createInterface({ input, output, terminal: true, historySize: 0 });
  try {
    process.stderr.write(origin + '\n');
    const username = options.username || (await terminal.question('用户名：')).trim();
    hidden = true;
    process.stderr.write('密码：');
    return { username, password: await terminal.question('') };
  } finally {
    terminal.close();
    process.stderr.write('\n');
  }
}
