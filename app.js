import { minimaxReferenceLimits, minimaxResolutions, minimaxMinDuration, accountStorageKey, modelOptions, videoProfile, findModel, maxVideoDuration, loadTemplates, resolveTemplateMentions as expandTemplates } from './studio-shared.js';
const $ = (id) => document.getElementById(id);
const form = $('createForm');
const promptInput = $('prompt');
const modelSelect = $('model');
const customModel = $('customModel');
const resolutionSelect = $('resolution');
const resolutionField = $('resolutionField');
const indicator = $('previewIndicator');
const meta = $('resultMeta');
const message = $('message');
const player = $('videoPlayer');
let currentTaskId = null;
let currentDuration = 10;
let currentGenerateAudio = true;
let pollTimer = null;
let polling = false;
let editingTemplateName = null;
let templates = loadTemplates();

const examples = [
  '一支高质感城市生活方式广告片：清晨阳光穿过落地窗，年轻人端起咖啡走向阳台，远处城市天际线逐渐亮起。镜头缓慢推进，电影感光线，温暖而安静。',
  '雨后的东京街头，霓虹灯在湿润的路面上倒映。一个撑透明雨伞的人从画面前方走过，镜头平稳跟拍，蓝紫色电影氛围。',
  '一只橘猫坐在洒满阳光的窗台上，微风轻轻吹动白色窗帘。镜头从远处缓慢推近，柔和暖色调，细腻真实的毛发质感。',
];
let exampleIndex = 0;

function persistTemplates() {
  localStorage.setItem(accountStorageKey('subjectTemplates'), JSON.stringify(templates));
}

function insertTemplateMention(name, replaceStart = null) {
  const cursor = promptInput.selectionStart;
  const before = promptInput.value.slice(0, replaceStart ?? cursor);
  const after = promptInput.value.slice(cursor);
  const spacer = before && !/\s$/.test(before) ? ' ' : '';
  promptInput.value = `${before}${spacer}@${name} ${after}`;
  const nextCursor = before.length + spacer.length + name.length + 2;
  promptInput.setSelectionRange(nextCursor, nextCursor);
  promptInput.dispatchEvent(new Event('input'));
  promptInput.focus();
  $('mentionMenu').classList.add('hidden');
}

function renderTemplates() {
  const list = $('templateList');
  list.replaceChildren();
  if (!templates.length) {
    const empty = document.createElement('span');
    empty.className = 'template-empty';
    empty.textContent = '还没有保存模板';
    list.append(empty);
    return;
  }
  templates.forEach((template) => {
    const entry = document.createElement('span');
    entry.className = 'template-entry';
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'template-chip';
    chip.title = `引用 @${template.name}`;
    chip.innerHTML = '<b></b><i></i><span>引用</span>';
    chip.querySelector('b').textContent = `@${template.name}`;
    chip.addEventListener('click', () => insertTemplateMention(template.name));
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'template-edit';
    edit.textContent = '⋯';
    edit.title = `编辑 ${template.name}`;
    edit.addEventListener('click', () => openTemplateEditor(template));
    entry.append(chip, edit);
    list.append(entry);
  });
}

function openTemplateEditor(template = null) {
  editingTemplateName = template?.name ?? null;
  $('templateEditorTitle').textContent = template ? '编辑主体模板' : '新建主体模板';
  $('templateName').value = template?.name ?? '';
  $('templateDescription').value = template?.description ?? '';
  $('deleteTemplateButton').classList.toggle('hidden', !template);
  $('templateError').classList.add('hidden');
  $('templateEditor').classList.remove('hidden');
  $('templateName').focus();
}

function closeTemplateEditor() {
  editingTemplateName = null;
  $('templateEditor').classList.add('hidden');
  $('templateError').classList.add('hidden');
}

function showTemplateError(text) {
  $('templateError').textContent = text;
  $('templateError').classList.remove('hidden');
}

function resolveTemplateMentions(text) { return expandTemplates(text, templates); }

function updateMentionMenu() {
  const cursor = promptInput.selectionStart;
  const before = promptInput.value.slice(0, cursor);
  const match = before.match(/(?:^|\s)@([\p{L}\p{N}_-]*)$/u);
  const menu = $('mentionMenu');
  if (!match || !templates.length) return menu.classList.add('hidden');
  const query = match[1].toLowerCase();
  const matches = templates.filter((template) => template.name.toLowerCase().includes(query));
  if (!matches.length) return menu.classList.add('hidden');
  const start = cursor - match[1].length - 1;
  menu.replaceChildren();
  matches.forEach((template) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'mention-item';
    button.innerHTML = '<b></b><span></span>';
    button.querySelector('b').textContent = `@${template.name}`;
    button.querySelector('span').textContent = template.description;
    button.addEventListener('mousedown', (event) => {
      event.preventDefault();
      insertTemplateMention(template.name, start);
    });
    menu.append(button);
  });
  menu.classList.remove('hidden');
}

function showMessage(text) {
  message.textContent = text;
  message.classList.toggle('hidden', !text);
}

function setView(state, detail = '') {
  $('previewEmpty').classList.toggle('hidden', state !== 'empty');
  $('previewProgress').classList.toggle('hidden', state !== 'busy');
  player.classList.toggle('hidden', state !== 'done');
  $('downloadButton').classList.toggle('hidden', state !== 'done');
  $('retryButton').classList.toggle('hidden', state !== 'error');
  indicator.className = 'preview-indicator' + (state === 'busy' ? ' busy' : state === 'done' ? ' done' : state === 'error' ? ' failed' : '');
  indicator.textContent = state === 'busy' ? '生成中' : state === 'done' ? '已完成' : state === 'error' ? '生成失败' : '等待生成';
  meta.innerHTML = `<span><span class="meta-dot"></span>${state === 'busy' ? '正在生成你的作品' : state === 'done' ? '视频已准备就绪' : state === 'error' ? '请查看错误信息' : '等待你的第一段作品'}</span><span>${currentDuration === -1 ? '智能时长' : currentDuration + 's'} · ${currentGenerateAudio ? '有声' : '静音'} · HD</span>`;
  if (state === 'busy') {
    $('progressTitle').textContent = detail || '正在准备画面';
    $('progressSubtitle').textContent = '灵感正在变成影像，请稍候…';
  }
  if (state !== 'error') showMessage('');
  if (state === 'error') showMessage(detail || '生成未完成，请稍后重试。');
  $('generateButton').disabled = state === 'busy';
  $('generateLabel').textContent = state === 'busy' ? '正在生成…' : '立即生成视频';
}

async function api(path, options) {
  const response = await fetch(path, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `请求失败（${response.status}）`);
  return data;
}

function taskData(data) {
  return data?.data && typeof data.data === 'object' ? data.data : data;
}

function taskId(data) {
  const value = taskData(data)?.task_id ?? taskData(data)?.id ?? data?.task_id ?? data?.id;
  return typeof value === 'string' || typeof value === 'number' ? String(value) : null;
}

function taskStatus(data) {
  return String(taskData(data)?.status ?? data?.status ?? '').toLowerCase();
}

function errorText(data) {
  const value = taskData(data)?.error ?? data?.error;
  const detail = (typeof value === 'string' ? value : value?.message || value?.code) || taskData(data)?.message;
  const id = taskId(data) || currentTaskId;
  return detail
    ? `视频生成失败：${detail}${id ? `（任务 ID：${id}）` : ''}`
    : `生成服务未提供失败原因${id ? `（任务 ID：${id}）` : ''}。请保留任务 ID，以便查询服务端日志或联系服务提供方。`;
}

function stopPolling() {
  clearTimeout(pollTimer);
  pollTimer = null;
}

function schedulePoll(delay = 60_000) {
  stopPolling();
  pollTimer = setTimeout(pollTask, delay);
}

async function pollTask() {
  if (!currentTaskId || polling) return;
  polling = true;
  try {
    const data = await api(`/api/videos/${encodeURIComponent(currentTaskId)}`);
    const status = taskStatus(data);
    if (Number.isFinite(data.duration) && data.duration > 0) currentDuration = data.duration;
    if (['completed', 'succeeded', 'success', 'done'].includes(status)) {
      stopPolling();
      sessionStorage.removeItem(accountStorageKey('videoTaskId'));
      sessionStorage.removeItem(accountStorageKey('videoTask'));
      const src = `/api/videos/${encodeURIComponent(currentTaskId)}/content`;
      player.src = src;
      $('downloadButton').href = `${src}?download=1`;
      $('downloadButton').download = `video-${currentTaskId}.mp4`;
      setView('done');
    } else if (['failed', 'error', 'canceled', 'cancelled'].includes(status)) {
      stopPolling();
      sessionStorage.removeItem(accountStorageKey('videoTaskId'));
      sessionStorage.removeItem(accountStorageKey('videoTask'));
      setView('error', errorText(data));
    } else {
      const label = status === 'queued' || status === 'pending' ? '任务已排队，等待开始' : 'AI 正在生成画面';
      setView('busy', label);
      schedulePoll();
    }
  } catch (error) {
    stopPolling();
    setView('error', `查询任务状态失败：${error.message}`);
  } finally {
    polling = false;
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const prompt = resolveTemplateMentions(promptInput.value.trim());
  const model = modelSelect.value === 'custom' ? customModel.value.trim() : modelSelect.value;
  const happywan = isHappywan();
  const mode = $('happywanMode').value;
  const ratio = happywan ? $('happywanRatio').value : hasFrameAssets() ? 'adaptive' : form.elements.ratio.value;
  const duration = happywan && (mode === 'edit' || $('smartDuration').checked) ? -1 : Number(form.elements.duration.value);
  const generateAudio = form.elements.generateAudio.checked;
  const subtitleEnabled = form.elements.subtitleEnabled.checked;
  const subtitleText = $('subtitleText').value.trim();
  const assets = [...assetFiles.entries()].flatMap(([role, list]) => list.map(({ dataUrl }) => ({ role, url: dataUrl })));
  if (happywan && $('videoSources')) {
    for (const url of $('videoSources').value.split(/\r?\n/).map(s => s.trim()).filter(Boolean)) assets.push({ role: 'reference_video', url });
  }
  if (!prompt && !(happywan && assets.length)) return showMessage('请先描述你想生成的画面。');
  if (!model) return showMessage('请填写模型 ID。');
  if (assets.some((asset) => asset.role.startsWith('reference_')) && hasFrameAssets()) return showMessage('首尾帧图生视频与多模态参考生视频不能混用，请移除其中一类素材。');
  stopPolling();
  player.removeAttribute('src');
  player.load();
  currentTaskId = null;
  currentDuration = duration;
  currentGenerateAudio = generateAudio;
  setView('busy', '正在提交生成任务');
  try {
    const data = await api('/api/videos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, model, ratio, duration, ...(happywan ? { taskType: mode } : {}), ...(minimaxModel() === 'MiniMax-H3-Max' ? { promptExpansionMode: $('minimaxExpansion').value } : {}), generateAudio, subtitleEnabled, subtitleText, ...(assets.length ? { assets } : {}), ...(resolutionField.classList.contains('hidden') ? {} : { resolution: resolutionSelect.value }) }),
    });
    const id = taskId(data);
    if (!id || !/^[A-Za-z0-9_-]+$/.test(id)) throw new Error('生成服务未返回有效的任务 ID。');
    currentTaskId = id;
    sessionStorage.setItem(accountStorageKey('videoTask'), JSON.stringify({ id, duration, generateAudio }));
    schedulePoll(1000);
  } catch (error) {
    setView('error', `提交失败：${error.message}`);
  }
});

promptInput.addEventListener('input', () => {
  $('charCount').textContent = promptInput.value.length;
  updateMentionMenu();
});
promptInput.addEventListener('click', updateMentionMenu);
promptInput.addEventListener('blur', () => setTimeout(() => $('mentionMenu').classList.add('hidden'), 120));
$('newTemplateButton').addEventListener('click', () => openTemplateEditor());
$('closeTemplateButton').addEventListener('click', closeTemplateEditor);
$('cancelTemplateButton').addEventListener('click', closeTemplateEditor);
$('saveTemplateButton').addEventListener('click', () => {
  const name = $('templateName').value.trim();
  const description = $('templateDescription').value.trim();
  if (!/^[\p{L}\p{N}_-]{1,20}$/u.test(name)) return showTemplateError('模板名称只能包含中文、字母、数字、下划线或短横线。');
  if (!description) return showTemplateError('请填写固定形象描述。');
  const duplicate = templates.some((item) => item.name === name && item.name !== editingTemplateName);
  if (duplicate) return showTemplateError(`@${name} 已经存在。`);
  const previousName = editingTemplateName;
  if (previousName) {
    templates = templates.map((item) => item.name === previousName ? { name, description } : item);
    if (previousName !== name) promptInput.value = promptInput.value.replaceAll(`@${previousName}`, `@${name}`);
  } else {
    templates.push({ name, description });
  }
  try { persistTemplates(); }
  catch { return showTemplateError('模板保存失败，请检查浏览器存储设置。'); }
  renderTemplates();
  promptInput.dispatchEvent(new Event('input'));
  closeTemplateEditor();
});
$('deleteTemplateButton').addEventListener('click', () => {
  if (!editingTemplateName) return;
  templates = templates.filter((item) => item.name !== editingTemplateName);
  try { persistTemplates(); }
  catch { return showTemplateError('模板删除失败，请检查浏览器存储设置。'); }
  renderTemplates();
  closeTemplateEditor();
});
function updateDuration() {
  const value = Number($('duration').value);
  const min = Number($('duration').min);
  const max = Number($('duration').max);
  $('durationOutput').textContent = `${value} 秒`;
  $('duration').style.setProperty('--range-progress', `${((value - min) / (max - min)) * 100}%`);
  $('durationIncrease').disabled = value >= max;
  $('durationDecrease').disabled = value <= min;
}
function updateDurationLimit() {
  const max = maxVideoDuration(videoProfile(providerStates, modelSelect.value === 'custom' ? customModel.value.trim() : modelSelect.value));
  const directModel = minimaxModel();
  $('duration').min = directModel ? String(minimaxMinDuration(directModel)) : isHappywan() ? '2' : '5';
  $('duration').max = String(max);
  if (Number($('duration').value) > max) $('duration').value = String(max);
  $('maxDurationLabel').textContent = `最长 ${max} 秒`;
  $('durationMarks').replaceChildren(...Array.from({ length: (max - 5) / 5 + 1 }, (_, index) => {
    const mark = document.createElement('span');
    mark.textContent = `${5 + index * 5}s`;
    return mark;
  }));
  $('durationMarks').firstElementChild.textContent = $('duration').min + 's';
  updateDuration();
}
$('duration').addEventListener('input', updateDuration);
for (const [id, delta] of [['durationIncrease', 1], ['durationDecrease', -1]]) {
  $(id).addEventListener('click', () => {
    const duration = $('duration');
    duration.value = String(Math.max(Number(duration.min), Math.min(Number(duration.max), Number(duration.value) + delta)));
    duration.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
$('subtitleEnabled').addEventListener('change', () => {
  $('subtitleInputWrap').classList.toggle('hidden', !$('subtitleEnabled').checked);
  if ($('subtitleEnabled').checked) $('subtitleText').focus();
});
$('subtitleText').addEventListener('input', () => { $('subtitleCount').textContent = $('subtitleText').value.length; });
const resolutionPresets = {
  happywan: [['1080P', '1080P'], ['720P', '720P'], ['480P', '480P']],
  'Doubao-Seedance-2.5': [['720p', '720p'], ['480p', '480p'], ['1080p', '1080p']],
  'MiniMax-H3': [['2K', '2K']],
  'MiniMax-H3-Max': [['768P', '768P（推荐）'], ['480P', '480P']],
};
const assetCapabilities = {
  happywan: { frames: true, references: false },
  'MiniMax-H3': { frames: true, references: true },
  'MiniMax-H3-Max': { frames: true, references: false },
  'Doubao-Seedance-2.5': { frames: false, references: true },
};
const referenceLimitPresets = {
  happywan: { reference_image: 50, reference_video: 10, reference_audio: 10 },
  'MiniMax-H3': { reference_image: 5, reference_video: 1, reference_audio: 1 },
  'Doubao-Seedance-2.5': { reference_image: 30, reference_video: 10, reference_audio: 10 },
};
const defaultReferenceLimits = { reference_image: 5, reference_video: 1, reference_audio: 1 };
const assetSlotDefs = [
  { role: 'first_frame', kind: 'image', label: '首帧图片', multiple: false },
  { role: 'last_frame', kind: 'image', label: '尾帧图片', multiple: false },
  { role: 'reference_image', kind: 'image', label: '参考图片', multiple: true },
  { role: 'reference_video', kind: 'video', label: '参考视频', multiple: true },
  { role: 'reference_audio', kind: 'audio', label: '参考音频', multiple: true },
];
const assetFiles = new Map();
let assetCapabilityKey = '';
function updateResolutionField(model) {
  $('minimaxExpansionField').classList.toggle('hidden', minimaxModel() !== 'MiniMax-H3-Max');
  const supportsResolution = Object.hasOwn(resolutionPresets, model) || model.startsWith('MiniMax');
  resolutionField.classList.toggle('hidden', !supportsResolution);
  if (!supportsResolution) return;
  const options = minimaxModel() ? minimaxResolutions(model).map(value => [value, value]) : resolutionPresets[model] || [['2K', '2K'], ['768P', '768P'], ['480P', '480P']];
  resolutionSelect.replaceChildren(...options.map(([value, label]) => new Option(label, value)));
}
function modelAssetCapability(model) {
  if (minimaxModel()) return { frames: true, references: true };
  if (assetCapabilities[model]) return assetCapabilities[model];
  if (model.startsWith('MiniMax') && model !== 'MiniMax-H3-Max') return { frames: true, references: true };
  return null;
}
function modelReferenceLimits(model) {
  if (minimaxModel()) return minimaxReferenceLimits;
  return referenceLimitPresets[model] || defaultReferenceLimits;
}
function validateAssetFile(def, file) {
  if (isHappywan() && def.kind === 'audio' && (!/^(audio\/(mpeg|mp3|wav|x-wav))$/i.test(file.type) || file.size > 15 * 1024 * 1024)) return 'HappyWan 参考音频支持 15 MB 以内的 MP3 或 WAV。';
  if (minimaxModel() && def.kind === 'audio' && (!/^audio\/(mpeg|mp3|wav|x-wav)$/i.test(file.type) || file.size > 15 * 1024 * 1024)) return 'MiniMax 参考音频支持 15 MB 以内的 MP3 或 WAV。';
  if (minimaxModel() && def.kind === 'video' && (file.type !== 'video/mp4' || file.size > 50 * 1024 * 1024)) return '本地视频请选择 50 MB 以内的 MP4，MOV 请使用素材地址。';
  const limits = { image: 30 * 1024 * 1024, video: 100 * 1024 * 1024, audio: 30 * 1024 * 1024 };
  if (file.size > limits[def.kind]) return `${def.label}不能超过 ${def.kind === 'video' ? 100 : 30}MB。`;
  if (def.kind === 'image' && !/^image\/(jpe?g|png|webp|heic|heif)$/i.test(file.type)) return '图片仅支持 JPG、JPEG、PNG、WEBP、HEIC、HEIF 格式。';
  if (def.kind === 'video' && !file.type.startsWith('video/')) return '请选择视频文件。';
  if (def.kind === 'audio' && !file.type.startsWith('audio/')) return '请选择音频文件。';
  return '';
}
function readAssetFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('读取文件失败'));
    reader.readAsDataURL(file);
  });
}
function hasFrameAssets() {
  return ((assetFiles.get('first_frame')?.length || 0) + (assetFiles.get('last_frame')?.length || 0)) > 0;
}
function updateRatioLock() {
  const locked = hasFrameAssets();
  const direct = minimaxModel();
  const hasRefs = [...assetFiles].some(([role, files]) => role.startsWith('reference_') && files.length);
  const allowAdaptive = direct && direct !== 'MiniMax-H3-Lite' && hasRefs;
  $('wideRatio').classList.toggle('hidden', !direct);
  $('adaptiveRatio').classList.toggle('hidden', !allowAdaptive);
  if ((!direct && form.elements.ratio.value === '21:9') || (!allowAdaptive && form.elements.ratio.value === 'adaptive')) {
    form.elements.ratio.value = '16:9';
  }
  $('ratioNote').classList.toggle('hidden', !locked);
  form.querySelectorAll('input[name="ratio"]').forEach((input) => { input.disabled = locked; });
}
function renderAssetFiles(def, slot) {
  const container = slot.querySelector('.asset-files');
  container.replaceChildren();
  (assetFiles.get(def.role) || []).forEach((item, index) => {
    const chip = document.createElement('span');
    chip.className = 'asset-file';
    if (def.kind === 'image' && item.dataUrl.startsWith('data:image/')) {
      const img = document.createElement('img');
      img.src = item.dataUrl;
      img.alt = item.name;
      chip.append(img, Object.assign(document.createElement('i'), { textContent: item.name }));
    } else {
      chip.append(Object.assign(document.createElement('i'), { textContent: item.name }));
    }
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '×';
    remove.title = '移除';
    remove.setAttribute('aria-label', `移除 ${item.name}`);
    remove.addEventListener('click', () => {
      (assetFiles.get(def.role) || []).splice(index, 1);
      renderAssetFiles(def, slot);
      updateRatioLock();
    });
    chip.append(remove);
    container.append(chip);
  });
}
function createAssetSlot(def, limits = defaultReferenceLimits) {
  const max = def.multiple ? limits[def.role] : 1;
  const slot = document.createElement('div');
  slot.className = 'asset-slot';
  const head = document.createElement('div');
  head.className = 'asset-slot-head';
  const unit = def.kind === 'image' ? '张' : '个';
  head.append(Object.assign(document.createElement('strong'), { textContent: def.multiple ? `${def.label}（最多 ${max} ${unit}）` : def.label }));
  if (isHappywan() && def.kind === 'video') {
    const urls = document.createElement('textarea');
    urls.id = 'videoSources';
    urls.setAttribute('aria-label', '参考视频地址');
    urls.placeholder = '每行一个 MP4 或 MOV 公网链接或临时 OSS 地址，最多 10 段，合计最多 45 秒';
    urls.rows = 3;
    slot.append(head, urls);
    return slot;
  }
  const picker = document.createElement('label');
  picker.className = 'asset-pick';
  picker.textContent = `＋ 选择${def.kind === 'image' ? '图片' : def.kind === 'video' ? '视频' : '音频'}`;
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = def.kind === 'image' ? '.jpg,.jpeg,.png,.webp,.heic,.heif,image/*' : `${def.kind}/*`;
  if (def.multiple) input.multiple = true;
  input.hidden = true;
  picker.append(input);
  const files = document.createElement('div');
  files.className = 'asset-files';
  input.addEventListener('change', async () => {
    const picked = [...input.files];
    input.value = '';
    const list = assetFiles.get(def.role) || [];
    for (const file of picked) {
      const error = validateAssetFile(def, file);
      if (error) return showMessage(error);
      if (list.length >= max) return showMessage(`${def.label}最多 ${max} 个文件。`);
      try { list.push({ name: file.name, dataUrl: await readAssetFile(file) }); }
      catch { return showMessage(`读取 ${file.name} 失败。`); }
    }
    assetFiles.set(def.role, list);
    renderAssetFiles(def, slot);
    updateRatioLock();
  });
  slot.append(head, picker);
  if (minimaxModel()) {
    const address = document.createElement('input');
    address.type = 'text';
    address.className = 'custom-model';
    address.placeholder = '公网地址或 mm_file:// 文件 ID';
    address.setAttribute('aria-label', def.label + '地址');
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'quiet-button';
    add.textContent = '添加地址';
    add.onclick = () => {
      const url = address.value.trim();
      if (!/^(https?:\/\/[^\s/]+(?:\/[^\s]*)?|mm_file:\/\/[\w-]+)$/.test(url)) return showMessage('请填写有效的素材地址。');
      const list = assetFiles.get(def.role) || [];
      if (list.length >= max) return showMessage(`${def.label}最多 ${max} 个。`);
      assetFiles.set(def.role, [...list, { name: url, dataUrl: url }]);
      address.value = '';
      renderAssetFiles(def, slot);
      updateRatioLock();
    };
    slot.append(address, add);
  }
  slot.append(files);
  return slot;
}
function minimaxModel() {
  const entry = findModel(providerStates, modelSelect.value, 'video');
  return entry?.provider.protocol === 'minimax-v2' ? entry.model.model : null;
}
function isHappywan() {
  return findModel(providerStates, modelSelect.value, 'video')?.provider.protocol === 'dashscope';
}
function syncHappywanFields() {
  const active = isHappywan();
  const mode = $('happywanMode').value;
  const edit = mode === 'edit';
  $('happywanSettings').classList.toggle('hidden', !active);
  form.querySelector('.ratio-field').classList.toggle('hidden', active);
  $('happywanRatio').disabled = edit || mode === 'extend';
  if ($('happywanRatio').disabled) $('happywanRatio').value = 'adaptive';
  $('smartDuration').disabled = edit;
  if (edit) $('smartDuration').checked = true;
  form.querySelector('.duration-field').classList.toggle('hidden', active && $('smartDuration').checked);
  promptInput.maxLength = active ? 25000 : minimaxModel() ? 7000 : 10000;
  promptInput.required = !active;
  $('promptLimit').textContent = promptInput.maxLength;
}
$('smartDuration').addEventListener('change', syncHappywanFields);
$('happywanMode').addEventListener('change', () => renderAssetArea('happywan'));
function renderAssetArea(model) {
  syncHappywanFields();
  const capability = modelAssetCapability(model);
  const key = minimaxModel() ? 'minimax-v2-' + model : isHappywan() ? 'happywan-' + $('happywanMode').value : model;
  if (key === assetCapabilityKey) return;
  assetCapabilityKey = key;
  assetFiles.clear();
  updateRatioLock();
  const grid = $('assetGrid');
  grid.replaceChildren();
  if (!capability) return $('assetArea').classList.add('hidden');
  $('assetArea').classList.remove('hidden');
  const limits = modelReferenceLimits(model);
  assetSlotDefs
    .filter((def) => {
      if (!isHappywan()) return def.role.startsWith('reference_') ? capability.references : capability.frames;
      const mode = $('happywanMode').value;
      if (mode === 'extend') return def.role === 'reference_video';
      return mode === 'auto' ? !def.role.startsWith('reference_') : def.role.startsWith('reference_');
    })
    .forEach((def) => grid.append(createAssetSlot(def, limits)));
}
modelSelect.addEventListener('change', () => {
  customModel.classList.toggle('hidden', modelSelect.value !== 'custom');
  if (modelSelect.value === 'custom') customModel.focus();
  updateResolutionField(videoProfile(providerStates, modelSelect.value));
  renderAssetArea(videoProfile(providerStates, modelSelect.value));
  updateDurationLimit();
});
customModel.addEventListener('input', () => {
  updateDurationLimit();
  updateResolutionField(customModel.value.trim());
  renderAssetArea(customModel.value.trim());
});
$('inspireButton').addEventListener('click', () => {
  promptInput.value = examples[exampleIndex++ % examples.length];
  promptInput.dispatchEvent(new Event('input'));
  promptInput.focus();
});
$('retryButton').addEventListener('click', () => {
  if (!currentTaskId) return;
  setView('busy', '重新查询任务状态');
  pollTask();
});

let providerStates = [];
function showProviderStatus() {
  const model = modelSelect.value === 'custom' ? customModel.value.trim() : modelSelect.value;
  const provider = findModel(providerStates, model, 'video')?.provider || providerStates.find(item => item.id === 'ait');
  if (!provider) {
    $('configDot').className = 'status-dot error';
    $('configText').textContent = '暂无可用的视频模型';
    return;
  }
  const name = provider.name;
  $('configDot').className = `status-dot ${provider.configured ? 'ready' : 'error'}`;
  $('configText').textContent = `${name}${provider.configured ? '已配置' : '待配置'}`;
}
modelSelect.addEventListener('change', showProviderStatus);
customModel.addEventListener('input', showProviderStatus);

async function initialize() {
  modelSelect.replaceChildren(...modelOptions(providerStates, 'video'));
  renderTemplates();
  try {
    providerStates = (await api('/api/catalog')).items;
    modelSelect.replaceChildren(...modelOptions(providerStates, 'video'));
    showProviderStatus();
  } catch {
    $('configDot').className = 'status-dot error';
    $('configText').textContent = '服务连接异常';
  }
  updateDuration();
  updateDurationLimit();
  updateResolutionField(videoProfile(providerStates, modelSelect.value));
  renderAssetArea(videoProfile(providerStates, modelSelect.value));
  try {
    const draft = JSON.parse(sessionStorage.getItem(accountStorageKey('scriptVideoDraft')) || 'null');
    if (draft && typeof draft.prompt === 'string' && typeof draft.model === 'string') {
      modelSelect.value = findModel(providerStates, draft.model, 'video')?.model.id || 'custom';
      customModel.value = draft.model;
      modelSelect.dispatchEvent(new Event('change'));
      promptInput.value = draft.prompt;
      promptInput.dispatchEvent(new Event('input'));
      $('duration').value = String(Math.min(maxVideoDuration(videoProfile(providerStates, draft.model)), Number(draft.duration) || 15));
      updateDuration();
      sessionStorage.removeItem(accountStorageKey('scriptVideoDraft'));
    }
  } catch { showMessage('脚本草稿读取失败，请返回脚本页重新使用。'); }
  let savedId = sessionStorage.getItem(accountStorageKey('videoTaskId'));
  const savedTask = sessionStorage.getItem(accountStorageKey('videoTask'));
  if (savedTask) {
    try {
      const parsed = JSON.parse(savedTask);
      savedId = parsed.id;
      currentDuration = Number(parsed.duration) || 10;
      currentGenerateAudio = parsed.generateAudio !== false;
    } catch { sessionStorage.removeItem(accountStorageKey('videoTask')); }
  }
  if (savedId && /^[A-Za-z0-9_-]+$/.test(savedId)) {
    currentTaskId = savedId;
    setView('busy', '继续查询上次的任务');
    schedulePoll(500);
  }
}

initialize();
