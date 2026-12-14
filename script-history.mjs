import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export function createScriptHistory(directory) {
  let pending = Promise.resolve();
  const pathFor = username => join(directory, Buffer.from(username).toString('hex') + '.json');
  async function read(username) {
    try { return JSON.parse(await readFile(pathFor(username), 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  }
  function mutate(username, change) {
    const operation = pending.then(async () => {
      const items = await read(username);
      change(items);
      const path = pathFor(username);
      await mkdir(directory, { recursive: true });
      await writeFile(path + '.tmp', JSON.stringify(items), { mode: 0o600 });
      await rename(path + '.tmp', path);
    });
    pending = operation.catch(() => {});
    return operation;
  }
  function missing() { throw Object.assign(new Error('这条脚本历史已不存在。'), { status: 404 }); }
  return {
    async save(username, body, script) {
      const id = randomUUID();
      const messages = body.messages.map(({ role, content, display }) => ({
        role, content, ...(typeof display === 'string' ? { display: display.slice(0, 20000) } : {}),
      }));
      await mutate(username, items => items.unshift({ id, createdAt: new Date().toISOString(), messages, script }));
      return id;
    },
    async list(username) {
      await pending;
      return (await read(username)).map(({ id, createdAt, messages, script }) => ({
        id, createdAt, title: script.title, duration: script.duration, round: (messages.length + 1) / 2,
        input: (messages.at(-1).display || messages.at(-1).content).slice(0, 110),
      }));
    },
    async get(username, id) {
      await pending;
      return (await read(username)).find(item => item.id === id) ?? missing();
    },
    remove(username, id) {
      return mutate(username, items => {
        const index = items.findIndex(item => item.id === id);
        if (index < 0) missing();
        items.splice(index, 1);
      });
    },
  };
}
