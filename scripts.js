import { videoModels, scriptModels, maxVideoDuration, loadTemplates, resolveTemplateMentions } from './studio-shared.js';
const $ = (id) => document.getElementById(id);
let history = [];
let latest = null;
let busy = false;
const storageKey = 'scriptDiscussion';
const targetModel = () => $('videoModel').value === 'custom' ? $('customVideoModel').value.trim() : $('videoModel').value;
const errorMessage = (text = '') => { $('scriptError').textContent = text; $('scriptError').classList.toggle('hidden', !text); };
$('scriptModel').replaceChildren(...scriptModels.map((model) => new Option(model, model)));
$('videoModel').replaceChildren(...videoModels.map((model) => new Option(model, model)), new Option('填写其他模型 ID…', 'custom'));
function durationLimit(reset = false) {
  const max = maxVideoDuration(targetModel());
  $('scriptDuration').max = max;
  if (reset || Number($('scriptDuration').value) > max) $('scriptDuration').value = max;
  $('durationHint').textContent = `最长 ${max} 秒`;
  $('customVideoModel').classList.toggle('hidden', $('videoModel').value !== 'custom');
}
function persist() {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify({ history, latest, model: $('scriptModel').value, videoModel: targetModel(), duration: Number($('scriptDuration').value), draft: $('scriptInput').value }));
  } catch { errorMessage('浏览器存储空间不足，讨论暂时无法保存。请复制脚本备份。'); }
}
function renderTemplates() {
  const list = $('scriptTemplates');
  list.replaceChildren();
  const templates = loadTemplates();
  if (!templates.length) { list.textContent = '暂无模板，可在视频生成页保存主体模板。'; list.classList.add('template-empty'); }
  else list.classList.remove('template-empty');
  templates.forEach((template) => {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'template-chip'; button.textContent = `@${template.name}`; button.title = template.description;
    button.addEventListener('click', () => {
      if (busy) return;
      const input = $('scriptInput');
      input.setRangeText(` @${template.name} `, input.selectionStart, input.selectionEnd, 'end');
      input.focus(); persist();
    });
    list.append(button);
  });
}
function render() {
  $('discussion').replaceChildren();
  history.forEach((item) => {
    const article = document.createElement('article'); article.className = item.role;
    const label = document.createElement('strong'); label.textContent = item.role === 'user' ? '你' : '编剧 · 本轮回复';
    const body = document.createElement('p'); body.textContent = item.display || item.content;
    article.append(label, body); $('discussion').append(article);
  });
  $('scriptEmpty').classList.toggle('hidden', Boolean(latest));
  $('scriptOutput').classList.toggle('hidden', !latest);
  $('scriptBadge').textContent = latest ? `${latest.duration} 秒 · ${latest.shots.length} 个镜头` : '等待灵感';
  $('sendScript').textContent = busy ? '正在编排镜头…' : history.length ? '✦ 继续讨论并更新脚本 ↗' : '✦ 生成分镜脚本 ↗';
  if (!latest) return;
  $('scriptTitle').textContent = latest.title;
  $('scriptStyle').textContent = latest.style;
  $('scriptSpecs').textContent = `${latest.videoModel} · ${latest.duration} 秒 · ${latest.scriptModel}`;
  $('shotList').replaceChildren();
  latest.shots.forEach((shot, i) => {
    const card = document.createElement('article'); card.className = 'shot';
    const heading = document.createElement('h4'); heading.textContent = `镜头 ${String(i + 1).padStart(2, '0')}`;
    const time = document.createElement('span'); time.textContent = `${shot.start}–${shot.end} 秒 / ${shot.duration} 秒`; heading.append(time);
    const list = document.createElement('dl');
    for (const [label, value] of [['画面', shot.scene], ['运镜', shot.camera], ['声音', shot.audio], ['转场', shot.transition]]) {
      const dt = document.createElement('dt'); dt.textContent = label;
      const dd = document.createElement('dd'); dd.textContent = value;
      list.append(dt, dd);
    }
    card.append(heading, list); $('shotList').append(card);
  });
}
function setBusy(value) {
  busy = value;
  for (const id of ['sendScript', 'newDiscussion', 'scriptModel', 'videoModel', 'customVideoModel', 'scriptDuration', 'scriptInput', 'useScript']) $(id).disabled = value;
  $('requestStatus').textContent = value ? '正在生成完整分镜，可能需要几分钟…' : '可继续提出修改要求，AI 会结合完整讨论更新脚本。';
  $('scriptOutput').setAttribute('aria-busy', String(value));
  render();
}
$('videoModel').addEventListener('change', () => { durationLimit(true); persist(); });
$('customVideoModel').addEventListener('input', () => { durationLimit(); persist(); });
for (const id of ['scriptModel', 'scriptDuration', 'scriptInput']) $(id).addEventListener('input', persist);
$('newDiscussion').addEventListener('click', () => { history = []; latest = null; $('scriptInput').value = ''; errorMessage(); persist(); render(); $('scriptInput').focus(); });
$('scriptForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy) return;
  const draft = $('scriptInput').value.trim();
  if (!draft) return errorMessage('请先描述画面或输入本轮修改要求。');
  if (!targetModel()) return errorMessage('请输入目标视频模型 ID。');
  if (history.length >= 40) return errorMessage('已达到 20 轮讨论，请复制脚本后开启新讨论。');
  const user = { role: 'user', content: resolveTemplateMentions(draft, loadTemplates()), display: draft };
  const request = { model: $('scriptModel').value, videoModel: targetModel(), duration: Number($('scriptDuration').value), messages: [...history, user].map(({ role, content }) => ({ role, content })) };
  errorMessage(); setBusy(true);
  try {
    const response = await fetch('/api/scripts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request), signal: AbortSignal.timeout(190000) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || '脚本生成失败，请重试。');
    latest = { ...result, scriptModel: request.model };
    history.push(user, { role: 'assistant', content: JSON.stringify({ reply: result.reply, title: result.title, style: result.style, shots: result.shots }), display: result.reply });
    $('scriptInput').value = ''; persist();
  } catch (error) {
    errorMessage(error.name === 'TimeoutError' ? '本轮生成超时，请重试。已保留输入和上一版脚本。' : error.message);
  } finally { setBusy(false); }
});
$('copyScript').addEventListener('click', async () => {
  if (!latest) return;
  try { await navigator.clipboard.writeText(latest.prompt); $('requestStatus').textContent = '已复制完整脚本。'; }
  catch { errorMessage('复制失败，请直接选中分镜内容复制。'); }
});
$('useScript').addEventListener('click', () => {
  if (!latest) return;
  try {
    sessionStorage.setItem('scriptVideoDraft', JSON.stringify({ prompt: latest.prompt, model: latest.videoModel, duration: latest.duration }));
    location.href = '/';
  } catch { errorMessage('无法保存视频草稿，请复制脚本后粘贴到视频生成页。'); }
});
try {
  const saved = JSON.parse(sessionStorage.getItem(storageKey) || 'null');
  if (saved) {
    if (Array.isArray(saved.history) && saved.history.every((item) => item && typeof item.content === 'string' && ['user', 'assistant'].includes(item.role))) history = saved.history;
    if (saved.latest && Array.isArray(saved.latest.shots) && typeof saved.latest.prompt === 'string') latest = saved.latest;
    if (scriptModels.includes(saved.model)) $('scriptModel').value = saved.model;
    if (typeof saved.videoModel === 'string') { $('videoModel').value = videoModels.includes(saved.videoModel) ? saved.videoModel : 'custom'; $('customVideoModel').value = saved.videoModel; }
    if (Number.isInteger(saved.duration)) $('scriptDuration').value = saved.duration;
    if (typeof saved.draft === 'string') $('scriptInput').value = saved.draft;
  }
} catch { errorMessage('上次讨论读取失败，可以开启新讨论。'); }
durationLimit(); renderTemplates(); render();
window.addEventListener('storage', (event) => { if (event.key === 'subjectTemplates') renderTemplates(); });
window.addEventListener('focus', renderTemplates);
fetch('/api/config').then((response) => response.json()).then(({ configured }) => {
  $('configDot').className = `status-dot ${configured ? 'ready' : 'error'}`;
  $('configText').textContent = configured ? '生成服务已配置' : '请先配置 API Key';
}).catch(() => { $('configText').textContent = '服务连接异常'; });
