import { findModel } from '../../studio-shared.js';

export async function models(api) {
  const { items } = await api.json('/api/catalog');
  return { items: items.map(({ baseUrl, ...provider }) => provider) };
}

export function select(items, type, requested) {
  const id = requested ?? items.filter(p => p.configured)
    .flatMap(p => p.models).find(m => m.type === type)?.id;
  const entry = findModel(items, id, type);
  if (!entry?.provider.configured) {
    throw new Error('未找到已配置的 ' + type + ' 模型 ' + (id ?? '') + '，请运行 yingke models 查看可用 ID。');
  }
  return entry.model.id;
}
