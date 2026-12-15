import { readFile } from 'node:fs/promises';
import { models, select } from './models.mjs';

export async function readScript(file) {
  const script = JSON.parse(await readFile(file, 'utf8'));
  if (!script?.prompt || !script.videoModel || !Number.isInteger(script.duration) || !Array.isArray(script.shots)) {
    throw new Error('请提供 yingke script create 的完整 JSON 结果。');
  }
  return script;
}

export async function scriptCommand(api, action, options, file) {
  if (action === 'create' && !options.prompt?.trim()) throw new Error('请填写 --prompt。');
  const script = action === 'review' ? await readScript(file) : null;
  const { items } = await models(api);
  const model = select(items, 'script', options.model ?? script?.scriptModel);
  if (script) {
    return api.json('/api/scripts/review', { model, duration: script.duration, script });
  }
  return api.json('/api/scripts', {
    model, videoModel: select(items, 'video', options['video-model']),
    duration: Number(options.duration ?? 15),
    messages: [{ role: 'user', content: options.prompt }],
  });
}
