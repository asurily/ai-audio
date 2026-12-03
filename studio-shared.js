export const videoModels = ['Doubao-Seedance-2.5', 'Doubao-Seedance-2.0', 'Doubao-Seedance-2.0-fast', 'Doubao-Seedance-2.0-mini', 'MiniMax-H3', 'MiniMax-H3-Max'];
export const scriptModels = ['deepseek-v4.1-flash', 'qwen3.8-flash', 'doubao-seed-2.1-turbo'];
export function maxVideoDuration(model) { return model === 'Doubao-Seedance-2.5' ? 30 : 15; }
export function loadTemplates() {
  try {
    const value = JSON.parse(localStorage.getItem('subjectTemplates') || '[]');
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
