import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

import { randomUUID } from 'node:crypto';
import { builtinProviders } from './studio-shared.js';

function fail(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}

function requiredText(value, label, max) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) fail('请输入有效的' + label + '。');
  return value.trim();
}

export function createProviderStore(path, defaults) {
  let pending = Promise.resolve();
  async function read() {
    try { return JSON.parse(await readFile(path, 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
  }
  function catalog(settings) {
    const ids = new Set([...builtinProviders.map(item => item.id), ...Object.keys(settings)]);
    // Older installations can still have credentials for historical tasks.
    ids.delete('aliyun');
    return [...ids].filter(id => !settings[id]?.deleted).map(id => ({
      ...builtinProviders.find(item => item.id === id), ...defaults[id], ...settings[id], id,
    }));
  }
  function mutate(change) {
    const save = pending.then(async () => {
      const settings = await read();
      const result = change(settings, catalog(settings));
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path + '.tmp', JSON.stringify(settings), { mode: 0o600 });
      await rename(path + '.tmp', path);
      return result;
    });
    pending = save.catch(() => {});
    return save;
  }
  async function list() {
    await pending;
    return catalog(await read());
  }
  return {
    list,
    async get(id) {
      if (id === 'aliyun') {
        await pending;
        return { ...defaults.aliyun, ...(await read()).aliyun };
      }
      return (await list()).find(item => item.id === id);
    },
    saveProvider(id, body) {
      return mutate((settings, items) => {
        const previous = items.find(item => item.id === id);
        if (id && !previous) fail('服务商不存在。', 404);
        const name = requiredText(body?.name ?? previous?.name, '服务商名称', 80);
        const protocol = body?.protocol ?? previous?.protocol;
        if (!['ait', 'dashscope', 'minimax-v2', 'openai-chat'].includes(protocol)) fail('请选择支持的接口协议。');
        if (protocol === 'openai-chat' && previous?.models.some(item => item.type === 'video')) fail('该服务商有视频模型，需要使用兼容视频接口的协议。');
        if (['dashscope', 'minimax-v2'].includes(protocol) && previous?.models.some(item => item.type === 'script')) fail('该服务商有脚本模型，需要使用兼容聊天接口的协议。');
        if (items.some(item => item.id !== id && item.name === name)) fail('服务商名称已存在。', 409);
        const address = requiredText(body?.baseUrl ?? previous?.baseUrl, '服务地址', 2048);
        let url;
        try { url = new URL(address); } catch { fail('服务地址格式无效。'); }
        if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) fail('请使用 HTTPS 服务地址，本机地址也可使用 HTTP。');
        if (url.username || url.password || url.search || url.hash) fail('服务地址不能包含账号、查询参数或片段。');
        if (body.apiKey && (typeof body.apiKey !== 'string' || !/^[!-~]{1,2048}$/.test(body.apiKey))) fail('API Key 格式不正确。');
        if (previous?.apiKey && previous.baseUrl && new URL(previous.baseUrl).origin !== url.origin && !body.apiKey) fail('更换服务域名时，请填写该服务的 API Key。');
        const key = id || randomUUID();
        settings[key] = { ...(id ? settings[id] : { models: [] }), name, protocol, baseUrl: url.href.replace(/\/+$/, ''), ...(body.apiKey ? { apiKey: body.apiKey } : {}) };
        return { id: key, configured: configured({ ...previous, ...settings[key] }) };
      });
    },
    removeProvider(id) {
      return mutate((settings, items) => {
        if (!items.some(provider => provider.id === id)) fail('服务商不存在。', 404);
        if (builtinProviders.some(provider => provider.id === id)) settings[id] = { deleted: true };
        else delete settings[id];
      });
    },
    saveModel(providerId, id, body) {
      return mutate((settings, items) => {
        const provider = items.find(item => item.id === providerId);
        if (!provider) fail('服务商不存在。', 404);
        const previous = provider.models.find(item => item.id === id);
        if (id && !previous) fail('模型不存在。', 404);
        const model = requiredText(body?.model, '上游模型 ID', 120);
        const name = requiredText(body?.name || model, '模型名称', 120);
        if (!['video', 'script'].includes(body.type) || (provider.protocol === 'openai-chat' && body.type !== 'script') || (['dashscope', 'minimax-v2'].includes(provider.protocol) && body.type !== 'video')) fail('模型用途与服务商协议不匹配。');
        if (previous && previous.type !== body.type) fail('已保存模型的用途不可更改。');
        if (provider.models.some(item => item.id !== id && item.model === model && item.type === body.type)) fail('此服务商已添加该模型。', 409);
        const entry = { id: id || 'model-' + randomUUID(), model, name, type: body.type };
        const models = id ? provider.models.map(item => item.id === id ? entry : item) : [...provider.models, entry];
        settings[providerId] = { ...settings[providerId], models };
        return entry;
      });
    },
  };
}

export function configured(provider) {
  return Boolean(provider?.baseUrl && provider.apiKey && provider.apiKey !== '替换为你的APIKEY');
}

export function happywanTask(data) {
  const output = data?.output;
  if (!output?.task_id || !output.task_status) throw Object.assign(new Error(data?.message || 'HappyWan 返回的任务信息不完整。'), { status: 502 });
  const expired = output.task_status === 'UNKNOWN';
  const detail = [output.code, output.message].filter(Boolean).join(' · ');
  const error = detail || (expired ? '任务不存在、状态未知或已超过 24 小时查询期限。' : '');
  const duration = data.usage?.output_video_duration;
  return {
    id: output.task_id,
    status: expired ? 'failed' : output.task_status.toLowerCase(),
    ...(error ? { error } : {}),
    ...(typeof data.request_id === 'string' ? { requestId: data.request_id } : {}),
    ...(Number.isFinite(duration) && duration > 0 ? { duration } : {}),
  };
}
