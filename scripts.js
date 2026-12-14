import { reviewScript } from './script-review.js';
import { accountStorageKey, modelOptions, videoProfile, findModel, maxVideoDuration, loadTemplates, resolveTemplateMentions } from './studio-shared.js';
const $ = (id) => document.getElementById(id);
let history = [];
let latest = null;
let busy = false;
let reviewing = false;
let editingRound = false;
const storageKey = accountStorageKey('scriptDiscussion');
const targetModel = () => $('videoModel').value === 'custom' ? $('customVideoModel').value.trim() : $('videoModel').value;
const errorMessage = (text = '') => { $('scriptError').textContent = text; $('scriptError').classList.toggle('hidden', !text); };
let catalog = [];
try {
  const response = await fetch('/api/catalog');
  if (!response.ok) throw new Error();
  catalog = (await response.json()).items;
} catch { errorMessage('服务商列表读取失败，请刷新重试。'); }
$('scriptModel').replaceChildren(...modelOptions(catalog, 'script'));
$('videoModel').replaceChildren(...modelOptions(catalog, 'video'));
function durationLimit(reset = false) {
  const max = maxVideoDuration(videoProfile(catalog, targetModel()));
  $('scriptDuration').max = max;
  if (reset || Number($('scriptDuration').value) > max) $('scriptDuration').value = max;
  $('durationHint').textContent = `最长 ${max} 秒`;
  $('customVideoModel').classList.toggle('hidden', $('videoModel').value !== 'custom');
}
function persist() {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify({ history, latest, editingRound, model: $('scriptModel').value, videoModel: targetModel(), duration: Number($('scriptDuration').value), draft: $('scriptInput').value }));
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
  $('continueHistory').classList.toggle('hidden', !editingRound);
  $('sendScript').textContent = busy ? (reviewing ? '正在复核脚本…' : '正在编排镜头…') : editingRound ? '✦ 重新生成这一轮 ↗' : history.length ? '✦ 继续讨论并更新脚本 ↗' : '✦ 生成分镜脚本 ↗';
  if (!latest) return;
  $('scriptTitle').textContent = latest.title;
  $('scriptStyle').textContent = latest.style;
  $('scriptSpecs').textContent = `${findModel(catalog, latest.videoModel, 'video')?.model.name || latest.videoModel} · ${latest.duration} 秒 · ${findModel(catalog, latest.scriptModel, 'script')?.model.name || latest.scriptModel}`;
  $('shotList').replaceChildren();
  latest.shots.forEach((shot, i) => {
    const card = document.createElement('article'); card.className = 'shot';
    card.id = `shot-${i + 1}`;
    const heading = document.createElement('h4'); heading.textContent = `镜头 ${String(i + 1).padStart(2, '0')}`;
    const time = document.createElement('span'); time.textContent = `${shot.start}–${shot.end} 秒 / ${shot.duration} 秒`; heading.append(time);
    const list = document.createElement('dl');
    for (const [label, value] of [['画面', shot.scene], ['运镜', shot.camera], [Array.isArray(shot.speech) ? '音效' : '声音', shot.audio], ...(Array.isArray(shot.speech) ? [['台词', shot.speech.length ? shot.speech.map((line) => `${line.speaker}：${line.text}`).join('\n') : '无新增台词（不重新起读）']] : []), ['转场', shot.transition]]) {
      const dt = document.createElement('dt'); dt.textContent = label;
      const dd = document.createElement('dd'); dd.textContent = value;
      list.append(dt, dd);
    }
    card.append(heading, list); $('shotList').append(card);
  });
  renderReview();
}
function allReviewIssues() { return [...reviewScript(latest).issues, ...(latest.aiReview?.issues || [])]; }
function renderReview() {
  const report = reviewScript(latest);
  const issues = allReviewIssues();
  $('reviewStatus').textContent = reviewing ? 'AI 正在复核当前脚本…' : `自动检查：${report.issues.length ? `${report.issues.length} 项待核对` : '未发现规则可识别的问题'}。${latest.aiReview ? ` AI 复核（${findModel(catalog, latest.aiReview.model, 'script')?.model.name || latest.aiReview.model}）：${latest.aiReview.summary}` : '尚未进行 AI 复核。'}`;
  $('reviewIssues').replaceChildren();
  for (const issue of issues) {
    const item = document.createElement('article'); item.className = `review-issue ${issue.severity}`;
    const title = document.createElement('strong'); title.textContent = `${issue.code === 'ai_review' ? 'AI 复核' : '自动检查'} · ${issue.message}`;
    const refs = document.createElement('div'); refs.className = 'review-refs';
    for (const number of issue.shots) {
      const link = document.createElement('a'); link.href = `#shot-${number}`; link.textContent = `镜头 ${number} ↗`; refs.append(link);
      document.getElementById(`shot-${number}`)?.classList.add('shot-flagged');
    }
    const evidence = document.createElement('p'); evidence.textContent = issue.evidence;
    const suggestion = document.createElement('p'); suggestion.textContent = `建议：${issue.suggestion}`;
    item.append(title, refs, evidence, suggestion); $('reviewIssues').append(item);
  }
  $('fixReview').classList.toggle('hidden', !issues.length);
  $('reviewScript').disabled = busy;
  $('fixReview').disabled = busy;
}
$('reviewScript').addEventListener('click', async () => {
  if (busy || !latest) return;
  const original = latest;
  const model = $('scriptModel').value;
  errorMessage(); reviewing = true; setBusy(true);
  try {
    const response = await fetch('/api/scripts/review', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model, duration: original.duration, script: { title: original.title, style: original.style, shots: original.shots } }), signal: AbortSignal.timeout(190000) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'AI 复核失败。');
    original.aiReview = { ...result, model }; persist();
  } catch (error) { errorMessage(`本次 AI 复核未完成，脚本保持不变。${error.message}`); }
  finally { reviewing = false; setBusy(false); }
});
$('fixReview').addEventListener('click', () => {
  if (busy || !latest) return;
  if (history.length >= 40) return errorMessage('讨论轮数已满，请复制脚本后开启新讨论进行修正。');
  if ($('scriptInput').value.trim()) return errorMessage('请先发送或清空当前修改要求，再按自检修正。');
  // Repair the exact displayed version, including when settings have since changed.
  $('videoModel').value = findModel(catalog, latest.videoModel, 'video')?.model.id || 'custom';
  $('customVideoModel').value = latest.videoModel;
  durationLimit(); $('scriptDuration').value = latest.duration;
  const issues = allReviewIssues().slice(0, 15).map(({ shots, message, suggestion }) => `镜头 ${shots.join('、')}：${message.slice(0, 150)} ${suggestion.slice(0, 150)}`).join('\n');
  $('scriptInput').value = `请按以下自检结果修正上一版完整脚本，保持 ${latest.duration} 秒总时长和主体、故事不变。将所有要读出的内容放进独立台词字段，环境音与音乐单独描述；消除非刻意的重复朗读，并核对各镜头语速。\n${issues}`;
  persist(); $('scriptForm').requestSubmit();
});
function setBusy(value) {
  busy = value;
  for (const id of ['sendScript', 'openHistory', 'continueHistory', 'newDiscussion', 'scriptModel', 'videoModel', 'customVideoModel', 'scriptDuration', 'scriptInput', 'useScript', 'copyScript', 'reviewScript', 'fixReview']) $(id).disabled = value;
  $('requestStatus').textContent = value ? (reviewing ? '正在复核脚本的台词与声音设计…' : '正在生成完整分镜，可能需要几分钟…') : '可继续提出修改要求，AI 会结合完整讨论更新脚本。';
  $('scriptOutput').setAttribute('aria-busy', String(value));
  render();
}
$('videoModel').addEventListener('change', () => { durationLimit(true); persist(); });
$('customVideoModel').addEventListener('input', () => { durationLimit(); persist(); });
for (const id of ['scriptModel', 'scriptDuration', 'scriptInput']) $(id).addEventListener('input', persist);
$('newDiscussion').addEventListener('click', () => { editingRound = false; history = []; latest = null; $('scriptInput').value = ''; errorMessage(); persist(); render(); $('scriptInput').focus(); });
$('scriptForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy) return;
  const draft = $('scriptInput').value.trim();
  if (!draft) return errorMessage('请先描述画面或输入本轮修改要求。');
  if (!targetModel()) return errorMessage('请输入目标视频模型 ID。');
  const previous = editingRound ? history.slice(0, -2) : history;
  if (previous.length >= 40) return errorMessage('已达到 20 轮讨论，请复制脚本后开启新讨论。');
  const restored = editingRound ? history.at(-2) : null;
  const content = restored && draft === (restored.display || restored.content) ? restored.content : resolveTemplateMentions(draft, loadTemplates());
  const user = { role: 'user', content, display: draft };
  const request = { model: $('scriptModel').value, videoModel: targetModel(), duration: Number($('scriptDuration').value), messages: [...previous, user] };
  errorMessage(); setBusy(true);
  try {
    const response = await fetch('/api/scripts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request), signal: AbortSignal.timeout(190000) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || '脚本生成失败，请重试。');
    latest = { ...result, scriptModel: request.model };
    history = [...previous, user, assistantMessage(result)];
    editingRound = false;
    if (result.historyWarning) errorMessage(result.historyWarning);
    $('scriptInput').value = ''; persist();
  } catch (error) {
    errorMessage(error.name === 'TimeoutError' ? '本轮生成超时，请重试。已保留输入和上一版脚本。' : error.message);
  } finally { setBusy(false); }
});
function assistantMessage({ reply, title, style, shots }) {
  return { role: 'assistant', content: JSON.stringify({ reply, title, style, shots }), display: reply };
}

$('continueHistory').onclick = () => {
  editingRound = false;
  $('scriptInput').value = '';
  persist(); render(); $('scriptInput').focus();
};

async function historyApi(suffix = '', options) {
  const response = await fetch('/api/scripts/history' + suffix, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '历史记录操作失败。');
  return data;
}

async function restoreRound(id) {
  if ($('scriptInput').value.trim() && !window.confirm('用这条历史记录替换当前输入内容？')) return;
  const { messages, script } = await historyApi('/' + id);
  latest = script;
  history = [...messages, assistantMessage(script)];
  editingRound = true;
  $('scriptModel').value = script.scriptModel;
  $('videoModel').value = findModel(catalog, script.videoModel, 'video')?.model.id || 'custom';
  $('customVideoModel').value = script.videoModel;
  durationLimit();
  $('scriptDuration').value = script.duration;
  $('scriptInput').value = messages.at(-1).display || messages.at(-1).content;
  updateProviderStatus();
  errorMessage($('scriptModel').value && $('videoModel').value ? '' : '原模型已不可用，请选择可用模型再生成。');
  persist(); render(); $('historyDialog').close();
  $('requestStatus').textContent = '已回填这轮输入和分镜。可修改后重新生成，或基于这版继续讨论。';
  $('scriptInput').focus();
}

function historyRow(item) {
  const row = document.createElement('div'); row.className = 'history-row';
  const restore = document.createElement('button'); restore.className = 'history-restore';
  restore.title = '回填这一轮脚本';
  for (const [tag, text] of [['strong', item.title], ['span', item.input], ['small', new Date(item.createdAt).toLocaleString('zh-CN') + ' · 第 ' + item.round + ' 轮 · ' + item.duration + ' 秒']]) {
    const node = document.createElement(tag); node.textContent = text; restore.append(node);
  }
  restore.onclick = () => historyAction(() => restoreRound(item.id));
  const remove = document.createElement('button'); remove.className = 'quiet-button'; remove.textContent = '删除';
  remove.onclick = () => historyAction(async () => {
    if (!window.confirm('删除《' + item.title + '》的这次生成记录？')) return;
    await historyApi('/' + item.id, { method: 'DELETE' });
    row.remove();
    $('historyNotice').textContent = $('historyItems').childElementCount ? '已删除这条记录。' : '暂无脚本历史。';
  });
  row.append(restore, remove); return row;
}

let loadingHistory = false;
async function historyAction(action) {
  if (loadingHistory) return;
  loadingHistory = true;
  $('closeHistory').disabled = true;
  try { await action(); }
  catch (error) { $('historyNotice').textContent = error.message; }
  finally { loadingHistory = false; $('closeHistory').disabled = false; }
}
$('historyDialog').addEventListener('cancel', event => { if (loadingHistory) event.preventDefault(); });
$('closeHistory').onclick = () => $('historyDialog').close();
$('openHistory').onclick = () => historyAction(async () => {
  $('historyItems').replaceChildren();
  $('historyNotice').textContent = '正在读取…';
  $('historyDialog').showModal();
  const { items } = await historyApi();
  $('historyItems').replaceChildren(...items.map(historyRow));
  $('historyNotice').textContent = items.length ? '点击记录回填输入、生成设置和分镜。' : '暂无脚本历史。';
});

$('copyScript').addEventListener('click', async () => {
  if (!latest) return;
  try { await navigator.clipboard.writeText(latest.prompt); $('requestStatus').textContent = '已复制完整脚本。'; }
  catch { errorMessage('复制失败，请直接选中分镜内容复制。'); }
});
$('useScript').addEventListener('click', () => {
  if (!latest) return;
  try {
    sessionStorage.setItem(accountStorageKey('scriptVideoDraft'), JSON.stringify({ prompt: latest.prompt, model: latest.videoModel, duration: latest.duration }));
    location.href = '/';
  } catch { errorMessage('无法保存视频草稿，请复制脚本后粘贴到视频生成页。'); }
});
try {
  const saved = JSON.parse(sessionStorage.getItem(storageKey) || 'null');
  if (saved) {
    if (Array.isArray(saved.history) && saved.history.every((item) => item && typeof item.content === 'string' && ['user', 'assistant'].includes(item.role))) history = saved.history;
    if (saved.latest && Array.isArray(saved.latest.shots) && typeof saved.latest.prompt === 'string') latest = saved.latest;
    if (findModel(catalog, saved.model, 'script')) $('scriptModel').value = saved.model;
    if (typeof saved.videoModel === 'string') { $('videoModel').value = findModel(catalog, saved.videoModel, 'video')?.model.id || 'custom'; $('customVideoModel').value = saved.videoModel; }
    editingRound = Boolean(saved.editingRound && latest && history.length >= 2);
    if (Number.isInteger(saved.duration)) $('scriptDuration').value = saved.duration;
    if (typeof saved.draft === 'string') $('scriptInput').value = saved.draft;
  }
} catch { errorMessage('上次讨论读取失败，可以开启新讨论。'); }
durationLimit(); renderTemplates(); render();
window.addEventListener('storage', (event) => { if (event.key === accountStorageKey('subjectTemplates')) renderTemplates(); });
window.addEventListener('focus', renderTemplates);
function updateProviderStatus() {
  const provider = findModel(catalog, $('scriptModel').value, 'script')?.provider;
  $('configDot').className = `status-dot ${provider?.configured ? 'ready' : 'error'}`;
  $('configText').textContent = provider ? `${provider.name}${provider.configured ? '已配置' : '待配置'}` : '暂无可用的脚本模型';
}
$('scriptModel').addEventListener('change', updateProviderStatus);
updateProviderStatus();
