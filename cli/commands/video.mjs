import { readFile, stat, open, link, unlink } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { maxBodyLength, videoProfile } from '../../studio-shared.js';
import { taskId, taskStatus, taskError, isTerminal } from '../../task-response.mjs';
import { models, select } from './models.mjs';
import { readScript } from './script.mjs';

const formats = {
  image: { jpg: 'jpeg', jpeg: 'jpeg', png: 'png', webp: 'webp', heic: 'heic', heif: 'heif', gif: 'gif', bmp: 'bmp', tiff: 'tiff' },
  video: { mp4: 'mp4', mov: 'quicktime', webm: 'webm' },
  audio: { mp3: 'mpeg', wav: 'wav', m4a: 'mp4', aac: 'aac' },
};
const roles = {
  image: 'first_frame', 'last-image': 'last_frame',
  'reference-image': 'reference_image', 'reference-video': 'reference_video', 'reference-audio': 'reference_audio',
};

async function media(options) {
  let size = 0;
  const assets = [];
  for (const [key, role] of Object.entries(roles)) {
    for (const path of [options[key]].flat()) {
      if (path === undefined) continue;
      let url = path;
      if (!/^(https?|oss|mm_file):\/\//.test(path)) {
        const type = key.split('-').at(-1);
        const format = formats[type][extname(path).slice(1).toLowerCase()];
        if (!format) throw new Error('不支持的素材格式：' + path);
        const info = await stat(path);
        size += Math.ceil(info.size / 3) * 4;
        if (!info.isFile() || !info.size || size > maxBodyLength) throw new Error('素材为空、过大或不是普通文件：' + path);
        url = 'data:' + type + '/' + format + ';base64,' + await readFile(path, 'base64');
      }
      assets.push({ role, url });
    }
  }
  return assets;
}

function task(data, id = taskId(data)) {
  if (!id || !/^[\w-]+$/.test(id)) throw new Error('未收到有效任务 ID，请先用 yingke video list 核实，避免重复提交。');
  const status = taskStatus(data);
  const error = taskError(data);
  return { id, status, ...(error && { error }) };
}

async function create(api, options) {
  if (options.script && (options.prompt || options.duration)) throw new Error('--script 已包含提示词与时长。');
  const script = options.script ? await readScript(options.script) : null;
  const prompt = script?.prompt ?? options.prompt ?? '';
  const assets = await media(options);
  if (!prompt.trim() && !assets.length) throw new Error('请提供 --prompt、--script 或素材。');
  const { items } = await models(api);
  const model = select(items, 'video', options.model ?? script?.videoModel);
  const profile = videoProfile(items, model);
  const taskType = options['task-type'];
  if (taskType && profile !== 'happywan') throw new Error('--task-type 仅支持 HappyWan。');
  const adaptive = ['extend', 'edit'].includes(taskType) ||
    (profile.startsWith('MiniMax') && (options.image || options['last-image']));
  const body = {
    model, prompt, assets, taskType, resolution: options.resolution,
    duration: Number(script?.duration ?? options.duration ?? (taskType === 'edit' ? -1 : 5)),
    ratio: options.ratio ?? (adaptive ? 'adaptive' : '16:9'),
    generateAudio: !options['no-audio'], subtitleEnabled: options.subtitle !== undefined,
    subtitleText: options.subtitle,
  };
  return { ...task(await api.json('/api/videos', body)), model, duration: body.duration, ratio: body.ratio };
}

function seconds(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 86400) throw new Error('轮询间隔和超时须为 1–86400 秒的整数。');
  return n * 1000;
}

async function wait(api, id, path, options) {
  const interval = seconds(options.interval ?? 60);
  const signal = AbortSignal.timeout(seconds(options.timeout ?? 1800));
  try {
    while (true) {
      const result = task(await api.json(path, undefined, signal), id);
      if (isTerminal(result.status)) return result;
      await sleep(interval, undefined, { signal });
    }
  } catch (error) {
    if (signal.aborted) throw new Error('等待超时，任务未取消，可继续运行 yingke video wait ' + id);
    throw error;
  }
}

async function download(api, id, path, output) {
  const file = resolve(output ?? 'video-' + id + '.mp4');
  const temp = file + '.' + randomUUID() + '.part';
  const handle = await open(temp, 'wx', 0o600);
  try {
    const response = await api.request(path + '/content?download=1', undefined, AbortSignal.timeout(600_000));
    if (!/^(video\/|application\/octet-stream)/i.test(response.headers.get('content-type'))) {
      await response.body?.cancel();
      throw new Error('服务未返回视频文件。');
    }
    await pipeline(response.body, handle.createWriteStream());
    const { size } = await stat(temp);
    if (!size) throw new Error('视频文件为空。');
    await link(temp, file);
    return { id, file, bytes: size };
  } finally {
    await handle.close();
    await unlink(temp);
  }
}

export async function videoCommand(api, action, options, id) {
  if (action === 'create') return create(api, options);
  if (action === 'list') return api.json('/api/admin/videos' + (options.refresh ? '?refresh=1' : ''));
  if (!/^[\w-]+$/.test(id)) throw new Error('任务 ID 格式错误。');
  const path = '/api/videos/' + id;
  if (action === 'download') return download(api, id, path, options.output);
  if (action === 'wait') return wait(api, id, path, options);
  return task(await api.json(path), id);
}
