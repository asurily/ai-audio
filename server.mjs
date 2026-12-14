import { createScriptHistory } from './script-history.mjs';
import { createAccounts } from './auth.mjs';
import { configured, createProviderStore, happywanTask } from './providers.mjs';
import { minimaxModels, modelReferenceLimits, isHappywanMediaUrl, maxBodyLength, minimaxResolutions, minimaxMinDuration, maxVideoDuration, findModel, videoProfile, builtinProviders } from './studio-shared.js';
import { buildScriptMessages, parseScriptResponse, buildReviewMessages, parseReviewResponse } from './script-service.mjs';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { mkdir, readFile as readFileAsync, rename, writeFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = dirname(fileURLToPath(import.meta.url));
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));

const assets = new Map([
  ['/login', ['login.html', 'text/html; charset=utf-8']],
  ['/login.js', ['login.js', 'text/javascript; charset=utf-8']],
  ['/account.css', ['account.css', 'text/css; charset=utf-8']],
  ['/people', ['people.html', 'text/html; charset=utf-8']],
  ['/people.js', ['people.js', 'text/javascript; charset=utf-8']],
  ['/providers', ['providers.html', 'text/html; charset=utf-8']],
  ['/providers.js', ['providers.js', 'text/javascript; charset=utf-8']],
  ['/scripts', ['scripts.html', 'text/html; charset=utf-8']],
  ['/script-review.js', ['script-review.js', 'text/javascript; charset=utf-8']],
  ['/scripts.js', ['scripts.js', 'text/javascript; charset=utf-8']],
  ['/scripts.css', ['scripts.css', 'text/css; charset=utf-8']],
  ['/studio-shared.js', ['studio-shared.js', 'text/javascript; charset=utf-8']],
  ['/video-pricing.js', ['video-pricing.js', 'text/javascript; charset=utf-8']],
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/admin', ['admin.html', 'text/html; charset=utf-8']],
  ['/admin.html', ['admin.html', 'text/html; charset=utf-8']],
  ['/admin.css', ['admin.css', 'text/css; charset=utf-8']],
  ['/admin.js', ['admin.js', 'text/javascript; charset=utf-8']],
]);
const allowedRatios = new Set(['16:9', '9:16', '1:1', '4:3', '3:4']);
const allowedResolutions = new Set(['2K', '480P', '768P']);
const modelResolutions = {
  happywan: new Set(['480P', '720P', '1080P']),
  'Doubao-Seedance-2.5': new Set(['480p', '720p', '1080p']),
  'MiniMax-H3': new Set(['2K']),
  'MiniMax-H3-Max': new Set(['480P', '768P']),
};
const modelMinDuration = {
  happywan: 2,
  'Doubao-Seedance-2.5': 4,
  'Doubao-Seedance-2.0': 4,
  'Doubao-Seedance-2.0-fast': 4,
  'Doubao-Seedance-2.0-mini': 4,
  'MiniMax-H3': 4,
  'MiniMax-H3-Max': 5,
};
const assetRoles = new Set(['first_frame', 'last_frame', 'reference_image', 'reference_video', 'reference_audio']);
const assetContentTypes = {
  first_frame: 'image_url',
  last_frame: 'image_url',
  reference_image: 'image_url',
  reference_video: 'video_url',
  reference_audio: 'audio_url',
};
const dataUrlPatterns = {
  image_url: /^data:image\/(jpe?g|png|webp|heic|heif);base64,[a-z0-9+/=]+$/i,
  video_url: /^data:video\/[a-z0-9.+-]+;base64,[a-z0-9+/=]+$/i,
  audio_url: /^data:audio\/[a-z0-9.+-]+;base64,[a-z0-9+/=]+$/i,
};

function supportsReferences(model) {
  if (model === 'MiniMax-H3-Max') return false;
  if (model === 'happywan' || model === 'MiniMax-H3' || model === 'Doubao-Seedance-2.5') return true;
  return model.startsWith('MiniMax');
}

function validAssetUrl(url, contentType, model) {
  if (typeof url !== 'string' || !url || url.length > maxBodyLength) return false;
  if (model === 'happywan') {
    if (isHappywanMediaUrl(url)) return true;
    if (contentType === 'video_url') return false;
    const format = contentType === 'audio_url' ? /^data:audio\/(?:mpeg|mp3|wav|x-wav);base64,/i : /^data:image\/(?:jpe?g|png|bmp|webp|heic|heif|tiff|gif);base64,/i;
    return format.test(url) && /^[a-z0-9+/=]+$/i.test(url.slice(url.indexOf(',') + 1)) && url.length < (contentType === 'audio_url' ? 15 : 30) * 1024 * 1024 * 4 / 3 + 100;
  }
  if (url.startsWith('https://')) return true;
  return dataUrlPatterns[contentType].test(url);
}

function normalizeAssets(raw, model, minimax) {
  if (raw == null) return [];
  if (!Array.isArray(raw)) throw Object.assign(new Error('素材列表格式不正确。'), { status: 400 });
  const assets = [];
  for (const item of raw) {
    const role = typeof item?.role === 'string' ? item.role.trim() : '';
    if (!assetRoles.has(role)) throw Object.assign(new Error(`不支持的角色 ${role || '(空)'}，可用值：${[...assetRoles].join('、')}。`), { status: 400 });
    const contentType = assetContentTypes[role];
    const remoteMedia = minimax && typeof item?.url === 'string' && /^(?:mm_file:\/\/[\w-]+|https?:\/\/[^\s/]+(?:\/[^\s]*)?)$/.test(item.url);
    if (!remoteMedia && !validAssetUrl(item?.url, contentType, model)) throw Object.assign(new Error(model === 'happywan' ? '请检查素材地址、格式和大小；参考视频需使用公网或临时 OSS 地址。' : '素材地址必须是 https 链接或合法的 base64 数据。'), { status: 400 });
    assets.push({ role, url: item.url });
  }
  const counts = assets.reduce((acc, asset) => ({ ...acc, [asset.role]: (acc[asset.role] || 0) + 1 }), {});
  if (counts.first_frame > 1 || counts.last_frame > 1) throw Object.assign(new Error('首帧与尾帧图片各最多上传 1 张。'), { status: 400 });
  const limits = modelReferenceLimits(model, minimax);
  for (const [role, max] of Object.entries(limits)) {
    if (counts[role] > max) {
      const noun = role === 'reference_image' ? '参考图片' : role === 'reference_video' ? '参考视频' : '参考音频';
      const unit = role === 'reference_image' ? '张' : '个';
      throw Object.assign(new Error(`${model} 的${noun}最多上传 ${max} ${unit}。`), { status: 400 });
    }
  }
  return assets;
}
const terminalStatuses = new Set(['completed', 'succeeded', 'success', 'done', 'failed', 'error', 'canceled', 'cancelled']);

function taskData(data) {
  return data?.data && typeof data.data === 'object' ? data.data : data;
}

function taskId(data) {
  const value = taskData(data)?.task_id ?? taskData(data)?.id ?? data?.task_id ?? data?.id;
  return typeof value === 'string' || typeof value === 'number' ? String(value) : null;
}

function taskStatus(data) {
  return String(taskData(data)?.status ?? data?.status ?? 'queued').toLowerCase();
}

function taskError(data) {
  const detail = taskData(data)?.error ?? data?.error;
  if (typeof detail === 'string') return detail;
  if (detail && typeof detail === 'object') return detail.message || detail.code || '';
  return '';
}

function isTerminal(status) {
  return terminalStatuses.has(String(status).toLowerCase());
}

export function createMemoryTaskStore() {
  const records = new Map();
  return {
    async list() { return [...records.values()]; },
    async upsert(task) {
      const previous = records.get(task.id) || {};
      const next = { ...previous, ...task, ...(previous.completedAt ? { completedAt: previous.completedAt } : {}) };
      records.set(task.id, next);
      return next;
    },
  };
}

export function createFileTaskStore(filePath) {
  let pending = Promise.resolve();
  async function readRecords() {
    try {
      const data = JSON.parse(await readFileAsync(filePath, 'utf8'));
      return Array.isArray(data) ? data : [];
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  }
  return {
    async list() {
      await pending;
      return readRecords();
    },
    async upsert(task) {
      pending = pending.then(async () => {
        const records = await readRecords();
        const index = records.findIndex((item) => item.id === task.id);
        const previous = index >= 0 ? records[index] : {};
        const next = { ...previous, ...task, ...(previous.completedAt ? { completedAt: previous.completedAt } : {}) };
        if (index >= 0) records[index] = next;
        else records.push(next);
        await mkdir(dirname(filePath), { recursive: true });
        const temporaryPath = `${filePath}.tmp`;
        await writeFile(temporaryPath, JSON.stringify(records, null, 2), 'utf8');
        await rename(temporaryPath, filePath);
        return next;
      });
      return pending;
    },
  };
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

async function readJson(req, limit = maxBodyLength) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > limit) throw Object.assign(new Error('请求内容过大，请减小素材体积。'), { status: 413 });
  }
  try { return JSON.parse(body); }
  catch { throw Object.assign(new Error('请求格式不正确'), { status: 400 }); }
}

export function createAppServer({ accountFile = join(root, '.data', 'accounts.json'), apiKey = process.env.VIDEO_API_KEY, baseUrl = process.env.VIDEO_API_BASE_URL || 'https://openapi-ait.ke.com', providerFile = join(root, '.data', 'providers.json'), fetchImpl = fetch, taskStore = createFileTaskStore(join(root, '.data', 'video-tasks.json')) } = {}) {
  const accounts = createAccounts(accountFile);
  const scriptHistory = createScriptHistory(join(dirname(accountFile), 'script-history'));
  const providers = createProviderStore(providerFile, {
    ait: { apiKey, baseUrl: baseUrl.replace(/\/+$/, '') },
    minimax: { apiKey: process.env.MINIMAX_API_KEY, baseUrl: 'https://api.minimax.cn' },
    deepseek: { apiKey: process.env.DEEPSEEK_API_KEY, baseUrl: 'https://api.deepseek.com' },
    qianwen: { apiKey: process.env.QIANWEN_API_KEY, baseUrl: 'https://maas.qianwenaiapi.com' },
    aliyun: { apiKey: process.env.DASHSCOPE_API_KEY, baseUrl: process.env.DASHSCOPE_BASE_URL },
  });
  async function callApi(path, options = {}, id = 'ait') {
    const provider = await providers.get(id);
    if (!provider) throw Object.assign(new Error('服务商已删除，无法继续调用该服务。'), { status: 410 });
    if (!configured(provider)) throw Object.assign(new Error(id === 'ait' ? '请在服务商管理中配置 AIT 密钥（VIDEO_API_KEY）。' : `请在服务商管理中配置${provider?.name || '所选服务商'}的密钥和地址。`), { status: 503 });
    let response;
    try {
      response = await fetchImpl(`${provider.baseUrl}${path}`, {
        ...options,
        headers: {
          Authorization: `Bearer ${provider.apiKey}`,
          ...(options.body ? { 'Content-Type': 'application/json' } : {}),
          ...(options.headers || {}),
        },
        signal: options.signal === false ? undefined : options.signal ?? AbortSignal.timeout(30_000),
      });
    } catch (error) {
      throw Object.assign(new Error(`连接生成服务失败：${error.message}`), { status: 502 });
    }
    if (!response.ok) {
      const raw = await response.text().catch(() => '');
      let detail = raw;
      try {
        const json = JSON.parse(raw);
        detail = id !== 'ait' && json.code ? [json.code, json.message, json.request_id].filter(Boolean).join(' · ') : json.error?.message || json.message || json.error || raw;
      } catch { /* Keep original response text. */ }
      throw Object.assign(new Error(typeof detail === 'string' ? detail.slice(0, 500) : JSON.stringify(detail).slice(0, 500) || `生成服务返回 ${response.status}`), { status: response.status });
    }
    return response;
  }

  async function recordStatus(id, data, details = {}) {
    const status = taskStatus(data);
    const error = taskError(data);
    const now = new Date().toISOString();
    return taskStore.upsert({
      id,
      ...details,
      status,
      ...(error ? { error } : {}),
      updatedAt: now,
      ...(isTerminal(status) ? { completedAt: now } : {}),
    });
  }

  function isDashscopeTask(record) {
    return (record?.protocol ?? (record?.provider === 'aliyun' ? 'dashscope' : 'ait')) === 'dashscope';
  }

  async function happywanResult(record) {
    const response = await callApi('/api/v1/tasks/' + encodeURIComponent(record.upstreamId), {}, record.provider);
    return response.json();
  }

  async function minimaxResult(record) {
    const response = await callApi('/v2/query/video_generation/' + encodeURIComponent(record.upstreamId), {}, record.provider);
    const result = await response.json();
    const task = result.task ?? result;
    if (!['queued', 'running', 'succeeded', 'failed', 'cancelled'].includes(task?.status)) {
      throw Object.assign(new Error('MiniMax 返回了无效的任务状态。'), { status: 502 });
    }
    return task;
  }

  async function fetchAndRecordStatus(id, record) {
    if (record?.protocol === 'minimax-v2') {
      const task = await minimaxResult(record);
      const data = { id, status: task.status, error: taskError(task) || task.message || '' };
      if (Number.isFinite(task.duration)) data.duration = task.duration;
      await recordStatus(id, data, data.duration ? { duration: data.duration } : {});
      return data;
    }
    if (isDashscopeTask(record)) {
      const data = { ...happywanTask(await happywanResult(record)), id };
      await recordStatus(id, data, {
        ...(data.duration ? { duration: data.duration } : {}),
        ...(data.requestId ? { requestId: data.requestId } : {}),
      });
      return data;
    }
    const response = await callApi(`/v1/videos/${encodeURIComponent(record?.upstreamId || id)}`, {}, record?.provider);
    const data = await response.json();
    await recordStatus(id, data);
    return data;
  }

  return createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      const path = url.pathname;
      if (!['GET', 'HEAD'].includes(req.method) && (req.headers['sec-fetch-site'] === 'cross-site' ||
        (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host))) {
        return sendJson(res, 403, { error: '请求来源无效。' });
      }
      const redirect = location => { res.writeHead(303, { Location: location, 'Cache-Control': 'no-store' }); res.end(); };
      if (path === '/api/login' && req.method === 'POST') {
        if (!req.headers['content-type']?.startsWith('application/json')) return sendJson(res, 415, { error: '请使用登录表单。' });
        return sendJson(res, 200, await accounts.login(req, res, await readJson(req, 4096)));
      }
      const account = await accounts.current(req);
      const publicPage = ['/login', '/login.js', '/account.css'].includes(path) && req.method === 'GET';
      if (!account && !publicPage) {
        if (path.startsWith('/api/')) return sendJson(res, 401, { error: '请先登录。' });
        return redirect('/login');
      }
      if (account && path === '/login') return redirect('/');
      if (path === '/logout' && req.method === 'POST') { accounts.logout(req, res); return redirect('/login'); }
      const management = ['/providers', '/providers.js', '/people', '/people.js'].includes(path) || /^\/api\/(providers|people)(\/|$)/.test(path);
      if (management && account?.role !== 'admin') {
        if (!path.startsWith('/api/')) return redirect('/');
        return sendJson(res, 403, { error: '此操作需要管理员权限。' });
      }
      if (path === '/api/people' && req.method === 'GET') return sendJson(res, 200, { items: await accounts.list() });
      if (path === '/api/people' && req.method === 'POST') return sendJson(res, 201, await accounts.save(null, await readJson(req, 4096)));
      const person = path.match(/^\/api\/people\/([^/]+)$/);
      if (person && req.method === 'PUT') return sendJson(res, 200, await accounts.save(decodeURIComponent(person[1]), await readJson(req, 4096)));
      if (req.method === 'GET' && ['/api/providers', '/api/catalog'].includes(url.pathname)) {
        const items = (await providers.list()).map(({ id, name, protocol, models, baseUrl, apiKey }) => ({
          id, ...(account.role === 'admin' ? { baseUrl: baseUrl || '' } : {}), configured: configured({ baseUrl, apiKey }),
          ...(url.pathname === '/api/catalog' ? { name, protocol, models } : {}),
        }));
        return sendJson(res, 200, { items });
      }
      const settings = url.pathname.match(/^\/api\/providers(?:\/([\w-]+)(?:\/(models)(?:\/([\w.-]+))?)?)?$/);
      if (settings && req.method === 'DELETE' && settings[1] && !settings[2]) {
        await providers.removeProvider(settings[1]);
        return sendJson(res, 200, { deleted: true });
      }
      if (settings && ['POST', 'PUT'].includes(req.method)) {
        if (!req.headers['content-type']?.startsWith('application/json')) return sendJson(res, 415, { error: '请使用 JSON 提交配置。' });
        const [, providerId, models, modelId] = settings;
        const editing = Boolean(models ? modelId : providerId);
        if (req.method !== (editing ? 'PUT' : 'POST')) return sendJson(res, 405, { error: '请求方式不正确。' });
        const body = await readJson(req);
        if (!body || typeof body !== 'object' || Array.isArray(body)) return sendJson(res, 400, { error: '配置格式不正确。' });
        if (models) return sendJson(res, editing ? 200 : 201, await providers.saveModel(providerId, modelId, body));
        const result = await providers.saveProvider(providerId, body);
        return sendJson(res, editing ? 200 : 201, editing ? { configured: result.configured } : result);
      }
      if (req.method === 'GET' && url.pathname === '/api/config') {
        return sendJson(res, 200, { configured: configured(await providers.get('ait')) });
      }

      if (req.method === 'GET' && url.pathname === '/api/admin/videos') {
        let records = await taskStore.list();
        if (url.searchParams.get('refresh') === '1') {
          const active = records.filter((item) => !isTerminal(item.status));
          await Promise.allSettled(active.map((item) => fetchAndRecordStatus(item.id, item)));
          records = await taskStore.list();
        }
        const items = records
          .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
          .map((item) => ({
            ...item,
            elapsedMs: item.completedAt && item.createdAt
              ? Math.max(0, new Date(item.completedAt).getTime() - new Date(item.createdAt).getTime())
              : null,
            downloadUrl: ['completed', 'succeeded', 'success', 'done'].includes(String(item.status).toLowerCase())
              ? `/api/videos/${encodeURIComponent(item.id)}/content?download=1`
              : null,
          }));
        return sendJson(res, 200, { items, total: items.length });
      }

      if (path === '/api/scripts/history' && req.method === 'GET') {
        return sendJson(res, 200, { items: await scriptHistory.list(account.username) });
      }
      const historyItem = path.match(/^\/api\/scripts\/history\/([a-f0-9-]{36})$/);
      if (historyItem && req.method === 'GET') return sendJson(res, 200, await scriptHistory.get(account.username, historyItem[1]));
      if (historyItem && req.method === 'DELETE') {
        await scriptHistory.remove(account.username, historyItem[1]);
        return sendJson(res, 200, { deleted: true });
      }

      if (req.method === 'POST' && url.pathname === '/api/scripts/review') {
        const body = await readJson(req);
        const catalog = await providers.list();
        const entry = findModel(catalog, body?.model, 'script');
        if (!entry) return sendJson(res, 400, { error: '请选择支持的脚本模型。' });
        if (!Number.isInteger(body.duration) || body.duration < 5 || body.duration > 45 || !body.script) return sendJson(res, 400, { error: '请提供有效的完整脚本和时长。' });
        let script;
        try { script = parseScriptResponse(JSON.stringify({ ...body.script, reply: '复核脚本' }), body.duration); }
        catch (error) { return sendJson(res, 400, { error: error.message }); }
        const response = await callApi(entry.provider.protocol === 'openai-chat' ? '/chat/completions' : '/v1/chat/completions', {
          method: 'POST', signal: AbortSignal.timeout(180_000),
          body: JSON.stringify({ model: entry.model.model, messages: buildReviewMessages(script), stream: false }),
        }, entry.provider.id);
        const data = await response.json();
        return sendJson(res, 200, parseReviewResponse(data?.choices?.[0]?.message?.content, script.shots.length));
      }

      if (req.method === 'POST' && url.pathname === '/api/scripts') {
        const body = await readJson(req);
        const catalog = await providers.list();
        const entry = findModel(catalog, body?.model, 'script');
        if (!entry) return sendJson(res, 400, { error: '请选择支持的脚本模型。' });
        const target = findModel(catalog, body.videoModel, 'video');
        const messages = buildScriptMessages({ ...body, videoModel: target?.model.model ?? body.videoModel }, maxVideoDuration(videoProfile(catalog, body.videoModel)));
        const response = await callApi(entry.provider.protocol === 'openai-chat' ? '/chat/completions' : '/v1/chat/completions', {
          method: 'POST', signal: AbortSignal.timeout(180_000),
          body: JSON.stringify({ model: entry.model.model, messages, stream: false }),
        }, entry.provider.id);
        const data = await response.json();
        const script = parseScriptResponse(data?.choices?.[0]?.message?.content, body.duration);
        const result = { ...script, videoModel: body.videoModel, duration: body.duration, scriptModel: body.model };
        try {
          await scriptHistory.save(account.username, body, result);
        } catch {
          return sendJson(res, 200, { ...result, historyWarning: '本轮脚本已生成，但历史记录保存失败，请复制脚本备份。' });
        }
        return sendJson(res, 200, result);
      }

      if (url.pathname.startsWith('/api/videos')) {
        if (req.method === 'POST' && !(await providers.list()).some(provider => provider.protocol !== 'openai-chat' && configured(provider))) {
          return sendJson(res, 503, { error: '尚未配置 VIDEO_API_KEY，请在服务商管理中配置密钥。' });
        }

        if (req.method === 'POST' && url.pathname === '/api/videos') {
          const body = await readJson(req);
          const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
          const selection = typeof body.model === 'string' ? body.model.trim() : '';
          const catalog = await providers.list();
          const entry = findModel(catalog, selection, 'video');
          if (!entry && (selection.startsWith('model-') || findModel(builtinProviders, selection, 'video') || findModel(builtinProviders, selection, 'script') || findModel(catalog, selection, 'script'))) return sendJson(res, 400, { error: '请选择有效的视频模型。' });
          const provider = entry?.provider ?? catalog.find(item => item.id === 'ait');
          if (!provider) return sendJson(res, 400, { error: '请选择当前服务商提供的视频模型。' });
          const model = videoProfile(catalog, selection);
          const upstreamModel = entry?.model.model || selection;
          const dashscope = provider.protocol === 'dashscope';
          const happywan = dashscope || (provider.protocol === 'ait' && model === 'happywan');
          if (!happywan && (!prompt || prompt.length > 10000)) return sendJson(res, 400, { error: '请输入 1–10000 字的画面描述。' });
          if (!model || model.length > 120) return sendJson(res, 400, { error: '请输入有效的模型 ID。' });
          const minimax = provider.protocol === 'minimax-v2';
          if (minimax && !minimaxModels.includes(model)) return sendJson(res, 400, { error: '请选择 MiniMax V2 支持的 H3 系列模型。' });
          const assets = normalizeAssets(body.assets, model, minimax);
          const hasFrames = assets.some((asset) => asset.role === 'first_frame' || asset.role === 'last_frame');
          const references = assets.filter((asset) => asset.role.startsWith('reference_'));
          const mode = body.taskType ?? (references.length ? 'reference' : 'auto');
          if (happywan) {
            if (prompt.length > 25000 || (!prompt && !assets.length)) return sendJson(res, 400, { error: '请提供提示词或素材，提示词最多 25000 字。' });
            if (!['auto', 'reference', 'edit', 'extend'].includes(mode)) return sendJson(res, 400, { error: '不支持的 HappyWan 任务类型。' });
            if (mode === 'auto' && references.length || mode !== 'auto' && (!references.length || hasFrames)) return sendJson(res, 400, { error: '素材与所选 HappyWan 任务类型不匹配。' });
            if (['edit', 'extend'].includes(mode) && (!references.some(a => a.role === 'reference_video') || body.ratio !== 'adaptive')) return sendJson(res, 400, { error: '编辑和延长需要参考视频，比例须为自适应。' });
            if (mode === 'extend' && references.some(a => a.role !== 'reference_video')) return sendJson(res, 400, { error: '延长模式只接受参考视频。' });
          }
          if (references.length) {
            if (!minimax && !supportsReferences(model)) return sendJson(res, 400, { error: `${model} 不支持多模态参考素材（参考图片 / 视频 / 音频）。` });
            if (hasFrames) return sendJson(res, 400, { error: '首尾帧图生视频与多模态参考生视频不能混用，请只保留其中一类素材。' });
            if (!minimax && model.startsWith('MiniMax') && references.every((asset) => asset.role === 'reference_audio')) return sendJson(res, 400, { error: '多模态参考不能只输入音频，至少需要一张参考图片或一个参考视频。' });
          }
          const minimaxRatio = minimax && (body.ratio === '21:9' || (body.ratio === 'adaptive' && references.length && model !== 'MiniMax-H3-Lite'));
          if (hasFrames && model.startsWith('MiniMax')) {
            if (body.ratio !== 'adaptive') return sendJson(res, 400, { error: '上传首帧 / 尾帧图片时，画面比例必须使用 adaptive（跟随图片）。' });
          } else if (!minimaxRatio && !allowedRatios.has(body.ratio) && !(happywan && ['adaptive', '21:9'].includes(body.ratio))) {
            return sendJson(res, 400, { error: '不支持所选画面比例。' });
          }
          let resolution = typeof body.resolution === 'string' ? body.resolution.trim() : '';
          if (minimax && !resolution) resolution = minimaxResolutions(model)[0];
          const acceptedResolutions = minimax ? new Set(minimaxResolutions(model)) : modelResolutions[model] || allowedResolutions;
          if (resolution && !acceptedResolutions.has(resolution)) return sendJson(res, 400, { error: `${model} 不支持分辨率 ${resolution}，可用值：${[...acceptedResolutions].join('、')}。` });
          const duration = Number(body.duration);
          const maxDuration = maxVideoDuration(model);
          const minDuration = minimax ? minimaxMinDuration(model) : modelMinDuration[model] || 1;
          if (happywan && mode === 'edit' && duration !== -1) return sendJson(res, 400, { error: '编辑模式须使用智能时长。' });
          if (!(happywan && duration === -1) && (!Number.isInteger(duration) || duration < minDuration || duration > maxDuration)) return sendJson(res, 400, { error: `${model} 的视频时长必须是 ${minDuration}–${maxDuration} 秒的整数。` });
          if (body.generateAudio != null && typeof body.generateAudio !== 'boolean') return sendJson(res, 400, { error: '音频选项格式不正确。' });
          const generateAudio = body.generateAudio !== false;
          if (body.subtitleText != null && typeof body.subtitleText !== 'string') return sendJson(res, 400, { error: '字幕内容格式不正确。' });
          const subtitleText = typeof body.subtitleText === 'string' ? body.subtitleText.trim() : '';
          if (subtitleText.length > 1000) return sendJson(res, 400, { error: '字幕内容不能超过 1000 字。' });
          const subtitleInstruction = body.subtitleEnabled
            ? subtitleText
              ? `\n\n字幕要求：在画面下方生成清晰、易读的中文字幕，准确显示以下文字，不要改写：${subtitleText}`
              : generateAudio
                ? '\n\n字幕要求：根据视频中的旁白自动生成同步的简体中文字幕，字幕位于画面下方，清晰易读。'
                : '\n\n字幕要求：根据画面内容生成简洁的简体中文字幕，字幕位于画面下方，清晰易读。'
            : '';
          let data;
          let upstreamId;
          if (happywan) {
            const response = await callApi(dashscope ? '/api/v1/services/aigc/video-generation/video-synthesis' : '/v1/videos', {
              method: 'POST',
              ...(dashscope ? { headers: { 'X-DashScope-Async': 'enable', ...(assets.some(a => a.url.startsWith('oss://')) ? { 'X-DashScope-OssResourceResolve': 'enable' } : {}) } } : {}),
              body: JSON.stringify({
                model: upstreamModel,
                input: { ...(prompt || subtitleInstruction ? { prompt: prompt + subtitleInstruction } : {}), ...(assets.length ? { media: assets.map(({ role, url }) => ({ type: role, url })) } : {}) },
                parameters: { reference_task_type: mode, ratio: body.ratio, resolution: resolution || '1080P', duration, audio: generateAudio },
              }),
              signal: AbortSignal.timeout(180_000),
            }, provider.id);
            const result = await response.json();
            data = dashscope ? happywanTask(result) : result;
            if (dashscope) upstreamId = data.id;
          } else {
            const payload = {
              model: upstreamModel,
              content: [
                { type: 'text', text: `${prompt}${subtitleInstruction}` },
                ...assets.map((asset) => {
                  const contentType = assetContentTypes[asset.role];
                  return { type: contentType, [contentType]: { url: asset.url }, role: asset.role };
                }),
              ],
              ratio: body.ratio,
              duration,
              generate_audio: generateAudio,
              ...(resolution ? { resolution } : {}),
              ...(minimax ? {}
                : model.startsWith('MiniMax') ? { aigc_watermark: false } : { watermark: false }),
            };
            if (minimax && [...payload.content[0].text].length > 7000) return sendJson(res, 400, { error: 'MiniMax 提示词含字幕与模板展开后最多 7000 字。' });
            if (minimax && body.promptExpansionMode != null) {
              if (model !== 'MiniMax-H3-Max' || !['disabled', 'balanced', 'quality'].includes(body.promptExpansionMode)) return sendJson(res, 400, { error: '无效的 MiniMax Max 提示词扩写选项。' });
              payload.extra = { prompt_expansion_mode: body.promptExpansionMode };
            }
            const encoded = JSON.stringify(payload);
            if (minimax && Buffer.byteLength(encoded) > 64 * 1024 * 1024) return sendJson(res, 413, { error: 'MiniMax 请求最多 64 MB，请使用素材链接。' });
            const response = await callApi(minimax ? '/v2/video_generation' : '/v1/videos', { method: 'POST', body: encoded, signal: AbortSignal.timeout(180_000) }, provider.id);
            data = await response.json();
          }
          if (provider.id !== 'ait') {
            upstreamId ??= taskId(data);
            if (!upstreamId) return sendJson(res, 502, { error: '服务商未返回任务 ID。' });
            data = { id: provider.id + '_' + Buffer.from(upstreamId).toString('base64url'), status: taskStatus(data), error: taskError(data) };
          }
          const id = taskId(data);
          if (id) {
            const now = new Date().toISOString();
            await recordStatus(id, data, {
              provider: provider.id, protocol: provider.protocol,
              ...(upstreamId ? { upstreamId } : {}),
              model: upstreamModel,
              duration,
              ratio: body.ratio,
              generateAudio,
              createdAt: now,
            });
          }
          return sendJson(res, 200, data);
        }

        const match = url.pathname.match(/^\/api\/videos\/([A-Za-z0-9_-]+)(\/content)?$/);
        if (match && req.method === 'GET') {
          const [, id, content] = match;
          const record = (await taskStore.list()).find((item) => item.id === id);
          if (!content) return sendJson(res, 200, await fetchAndRecordStatus(id, record));
          const headers = req.headers.range ? { Range: req.headers.range } : {};
          let response;
          if (isDashscopeTask(record) || record?.protocol === 'minimax-v2') {
            const videoUrl = record.protocol === 'minimax-v2'
              ? (await minimaxResult(record)).content?.url : (await happywanResult(record)).output?.video_url;
            if (!videoUrl?.startsWith('https://')) return sendJson(res, 404, { error: '视频尚不可用或已过期。' });
            response = await fetchImpl(videoUrl, { headers });
            if (!response.ok) return sendJson(res, response.status, { error: '视频下载失败，链接可能已过期。' });
          } else {
            response = await callApi(`/v1/videos/${encodeURIComponent(record?.upstreamId || id)}/content`, { signal: false, headers }, record?.provider);
          }
          res.writeHead(response.status, {
            'Content-Type': response.headers.get('content-type') || 'video/mp4',
            'Content-Disposition': url.searchParams.has('download') ? `attachment; filename="video-${id}.mp4"` : 'inline',
            'Cache-Control': 'private, max-age=3600',
            ...(response.headers.get('content-length') ? { 'Content-Length': response.headers.get('content-length') } : {}),
            ...(response.headers.get('content-range') ? { 'Content-Range': response.headers.get('content-range') } : {}),
            ...(response.headers.get('accept-ranges') ? { 'Accept-Ranges': response.headers.get('accept-ranges') } : {}),
          });
          if (response.body) Readable.fromWeb(response.body).pipe(res);
          else res.end();
          return;
        }
        return sendJson(res, 404, { error: '接口不存在。' });
      }

      if (req.method === 'GET' && assets.has(url.pathname)) {
        const [filename, type] = assets.get(url.pathname);
        let content = await readFileAsync(join(root, filename));
        if (type.startsWith('text/html') && account) {
          content = content.toString().replace(/<!-- admin -->([\s\S]*?)<!-- endadmin -->/g, (_, html) => account.role === 'admin' ? html : '')
            .replaceAll('{{username}}', account.username);
        }
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'private, no-store' });
        res.end(content);
        return;
      }
      sendJson(res, 404, { error: '页面不存在。' });
    } catch (error) {
      if (!res.headersSent) sendJson(res, error.status || 500, { error: error.message || '服务暂时不可用。' });
      else res.destroy(error);
    }
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.PORT || 3002);
  createAppServer().listen(port, () => console.log(`AI 视频工作台已启动：http://localhost:${port}`));
}
