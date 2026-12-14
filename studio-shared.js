export const videoModels = ['Doubao-Seedance-2.5', 'Doubao-Seedance-2.0', 'Doubao-Seedance-2.0-fast', 'Doubao-Seedance-2.0-mini', 'MiniMax-H3', 'MiniMax-H3-Max', 'happywan'];
export const scriptModels = ['deepseek-v4.1-flash', 'qwen3.8-flash', 'doubao-seed-2.1-turbo'];
export function maxVideoDuration(model) { if (model === 'happywan') return 45; return model === 'Doubao-Seedance-2.5' ? 30 : 15; }
export function accountStorageKey(key) {
  const username = document.documentElement.dataset.account;
  return username === 'admin' ? key : username + ':' + key;
}
export function loadTemplates() {
  try {
    const value = JSON.parse(localStorage.getItem(accountStorageKey('subjectTemplates')) || '[]');
    return Array.isArray(value) ? value.filter((item) => item && typeof item.name === 'string' && typeof item.description === 'string') : [];
  } catch { return []; }
}
export function resolveTemplateMentions(text, templates) {
  let resolved = text;
  [...templates].sort((a, b) => b.name.length - a.name.length).forEach((template) => {
    const escaped = template.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    resolved = resolved.replace(new RegExp(`@${escaped}(?![\\p{L}\\p{N}_-])`, 'gu'), () =>
      `[固定主体模板 @${template.name}：在所有镜头中保持该主体的身份、脸部特征、发型、服装和配色一致。${template.description}]`);
  });
  return resolved;
}

export const maxBodyLength = 160_000_000;
const happywanReferenceLimits = { reference_image: 50, reference_video: 10, reference_audio: 10 };
const seedanceReferenceLimits = { reference_image: 30, reference_video: 10, reference_audio: 10 };
const defaultReferenceLimits = { reference_image: 5, reference_video: 1, reference_audio: 1 };
export function modelReferenceLimits(model, minimax) {
  if (minimax) return minimaxReferenceLimits;
  if (model === 'happywan') return happywanReferenceLimits;
  if (model === 'Doubao-Seedance-2.5') return seedanceReferenceLimits;
  return defaultReferenceLimits;
}
export function isHappywanMediaUrl(url) {
  return /^(?:https?:\/\/[^\s/]+\/|oss:\/\/dashscope-instant\/)[^\s]+$/.test(url);
}
export function happywanImageSelection(mode, localCount, urls) {
  const max = happywanReferenceLimits.reference_image;
  const count = localCount + urls.length;
  const invalid = urls.findIndex(url => !isHappywanMediaUrl(url));
  const error = count > max ? `本地图片和链接合计最多 ${max} 张，请移除 ${count - max} 张。`
    : invalid >= 0 ? `第 ${invalid + 1} 个图片地址无效，请使用公网链接或临时 OSS 地址。` : '';
  return { count, max, error, urls, taskType: mode === 'auto' && count > 0 ? 'reference' : mode };
}

export const minimaxModels = ['MiniMax-H3', 'MiniMax-H3-Highspeed', 'MiniMax-H3-Lite', 'MiniMax-H3-Max'];
export const minimaxReferenceLimits = { reference_image: 9, reference_video: 3, reference_audio: 3 };
export function minimaxResolutions(model) {
  return model === 'MiniMax-H3' ? ['2K', '768P'] : ['768P', '480P'];
}
export function minimaxMinDuration(model) { return model === 'MiniMax-H3-Max' ? 5 : 4; }

export const builtinProviders = [
  { id: 'ait', name: 'AIT', protocol: 'ait', models: [
    ...videoModels.filter(id => id !== 'happywan').map(id => ({ id, model: id, name: id, type: 'video' })),
    ...scriptModels.map(id => ({ id, model: id, name: id, type: 'script' })),
  ] },
  { id: 'qianwen', name: '千问 AI 平台', protocol: 'dashscope', models: [
    { id: 'qianwen-happywan', model: 'happywan', name: 'HappyWan 标准版', type: 'video' },
    { id: 'qianwen-happywan-prime', model: 'happywan-prime', name: 'HappyWan Prime 优速版', type: 'video' },
  ] },
  { id: 'minimax', name: 'MiniMax 开放平台', protocol: 'minimax-v2', models: minimaxModels.map(model => ({
    id: 'minimax-v2-' + model, model, name: model, type: 'video',
  })) },
  { id: 'deepseek', name: 'DeepSeek', protocol: 'openai-chat', models: [
    { id: 'deepseek-flash', model: 'deepseek-flash', name: 'DeepSeek Flash', type: 'script' },
    { id: 'deepseek-v4-pro', model: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro', type: 'script' },
  ] },
];

export function findModel(items, id, type) {
  if (type === 'video' && id === 'happywan') id = 'qianwen-happywan';
  for (const provider of items) {
    const model = provider.models.find(item => item.id === id && item.type === type);
    if (model) return { provider, model };
  }
}

export function videoProfile(items, id) {
  const entry = findModel(items, id, 'video');
  return entry?.provider.protocol === 'dashscope' ? 'happywan' : entry?.model.model || id;
}

export function modelOptions(items, type) {
  return items.map(provider => {
    const group = document.createElement('optgroup');
    group.label = provider.name;
    for (const model of provider.models.filter(item => item.type === type)) {
      group.append(new Option(model.name, model.id));
    }
    if (type === 'video' && provider.id === 'ait') group.append(new Option('填写其他模型 ID…', 'custom'));
    return group;
  }).filter(group => group.childElementCount);
}
