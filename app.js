import {
  modelReferenceLimits, happywanImageSelection, maxBodyLength, minimaxResolutions, minimaxMinDuration,
  accountStorageKey, modelOptions, videoProfile, findModel, maxVideoDuration, loadTemplates, resolveTemplateMentions as expandTemplates,
} from './studio-shared.js';
import { estimateVideoCost } from './video-pricing.js';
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

function selectedVideoSettings() {
  const happywan = isHappywan();
  const mode = $('happywanMode').value;
  const ratio = happywan ? $('happywanRatio').value : hasFrameAssets() ? 'adaptive' : form.elements.ratio.value;
  const duration = happywan && (mode === 'edit' || $('smartDuration').checked) ? -1 : Number(form.elements.duration.value);
  return { ratio, duration, ...(resolutionField.classList.contains('hidden') ? {} : { resolution: resolutionSelect.value }) };
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const prompt = resolveTemplateMentions(promptInput.value.trim());
  const model = selectedModel();
  const happywan = isHappywan();
  const { ratio, duration, resolution } = selectedVideoSettings();
  const generateAudio = form.elements.generateAudio.checked;
  const subtitleEnabled = form.elements.subtitleEnabled.checked;
  const subtitleText = $('subtitleText').value.trim();
  const images = happywan ? selectedHappywanImages() : null;
  const assets = [...assetFiles].flatMap(([role, list]) => list.map(({ file, url }) => ({ role, file, url })));
  if (happywan) {
    if (images.error) {
      $('assetError').textContent = images.error;
      $('imageSources').focus();
      return;
    }
    for (const url of images.urls) assets.push({ role: 'reference_image', url });
    for (const url of mediaUrls('videoSources')) assets.push({ role: 'reference_video', url });
  }
  if (!prompt && !(happywan && assets.length)) return showMessage('请先描述你想生成的画面。');
  if (!model) return showMessage('请填写模型 ID。');
  if (assets.some((asset) => asset.role.startsWith('reference_')) && hasFrameAssets()) return showMessage('首尾帧图生视频与多模态参考生视频不能混用，请移除其中一类素材。');
  const request = {
    prompt, model, ratio, duration, generateAudio, subtitleEnabled, subtitleText,
    ...(happywan ? { taskType: images.taskType } : {}),
    ...(minimaxModel() === 'MiniMax-H3-Max' ? { promptExpansionMode: $('minimaxExpansion').value } : {}),
    ...(resolution ? { resolution } : {}),
  };
  if (assets.length) {
    // 先计入 Data URL 前缀和 Base64 的长度，避免读完一整批图片才发现请求过大。
    request.assets = assets.map(({ role, url, file }) => ({ role, url: file ? `data:${file.type};base64,` : url }));
    const encodedLength = assets.reduce((size, { file }) => size + (file ? 4 * Math.ceil(file.size / 3) : 0), 0);
    if (encodedLength + JSON.stringify(request).length > maxBodyLength) {
      const rawLimit = Math.floor(maxBodyLength * 3 / 4 / 1_000_000);
      return showMessage(`素材编码后超出工作台的请求大小限制。本地素材合计需小于约 ${rawLimit} MB，请压缩文件` + ($('imageSources') ? '或改用参考图片地址。' : '。'));
    }
  }
  stopPolling();
  player.removeAttribute('src');
  player.load();
  currentTaskId = null;
  currentDuration = duration;
  currentGenerateAudio = generateAudio;
  setView('busy', '正在准备生成素材');
  try {
    for (const [index, { file }] of assets.entries()) {
      if (file) request.assets[index].url = await readAssetFile(file);
    }
    $('progressTitle').textContent = '正在提交生成任务';
    const data = await api('/api/videos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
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
  updateVideoCost();
}
function updateDurationLimit() {
  const max = maxVideoDuration(videoProfile(providerStates, selectedModel()));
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
  happywan: { frames: true, references: true },
  'MiniMax-H3': { frames: true, references: true },
  'MiniMax-H3-Max': { frames: true, references: false },
  'Doubao-Seedance-2.5': { frames: false, references: true },
};
const assetSlotDefs = [
  { role: 'first_frame', kind: 'image', label: '首帧图片', multiple: false },
  { role: 'last_frame', kind: 'image', label: '尾帧图片', multiple: false },
  { role: 'reference_image', kind: 'image', label: '参考图片', multiple: true },
  { role: 'reference_video', kind: 'video', label: '参考视频', multiple: true },
  { role: 'reference_audio', kind: 'audio', label: '参考音频', multiple: true },
];
const assetFiles = new Map();
const defaultAssetHint = $('assetHint').textContent;
const happywanAssetHints = {
  auto: '参考图与首尾帧任选一种，添加参考图后自动按参考素材生成。',
  reference: '可组合使用参考图片、视频和音频。',
  edit: '请提供要编辑的视频，可另加参考图片和音频。',
  extend: '延长视频时仅可添加参考视频。',
};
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
    reader.onerror = () => reject(new Error(`读取 ${file.name} 失败，请重新选择文件。`));
    reader.readAsDataURL(file);
  });
}
function hasFrameAssets() {
  return ((assetFiles.get('first_frame')?.length || 0) + (assetFiles.get('last_frame')?.length || 0)) > 0;
}
function mediaUrls(id) {
  return ($(id)?.value || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
}

const currency = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' });
const videoDurations = new Map();
let costVideoSources = [];
let durationProbeTimer;

function readVideoDuration(source) {
  if (typeof source === 'string' && !/^https?:\/\//i.test(source)) return Promise.resolve(null);
  return new Promise(resolve => {
    const video = document.createElement('video');
    const local = typeof source !== 'string';
    const url = local ? URL.createObjectURL(source) : source;
    const finish = duration => {
      clearTimeout(timeout);
      video.onloadedmetadata = video.onerror = null;
      video.removeAttribute('src');
      video.load();
      if (local) URL.revokeObjectURL(url);
      resolve(Number.isFinite(duration) && duration > 0 ? duration : null);
    };
    const timeout = setTimeout(() => finish(null), 6000);
    video.preload = 'metadata';
    if (!local) video.crossOrigin = 'anonymous';
    video.onloadedmetadata = () => finish(video.duration);
    video.onerror = () => finish(null);
    video.src = url;
  });
}

function updateVideoCost() {
  const selection = selectedModel();
  const entry = findModel(providerStates, selection, 'video');
  const provider = entry?.provider || providerStates.find(provider => provider.id === 'ait');
  const settings = selectedVideoSettings();
  const sources = (assetFiles.get('reference_video') || []).map(item => item.file || item.url);
  const happywan = isHappywan();
  if (happywan) sources.push(...mediaUrls('videoSources'));
  const maxVideos = modelReferenceLimits(videoProfile(providerStates, selection), minimaxModel()).reference_video;
  const secondsField = $('referenceSeconds');
  if (sources.length !== costVideoSources.length || sources.some((source, i) => source !== costVideoSources[i])) {
    costVideoSources = sources;
    secondsField.value = '';
    const active = new Set(sources);
    for (const source of videoDurations.keys()) if (!active.has(source)) videoDurations.delete(source);
    clearTimeout(durationProbeTimer);
    durationProbeTimer = setTimeout(() => {
      if (sources.length > maxVideos) return;
      for (const source of active) {
        if (videoDurations.has(source)) continue;
        const probe = readVideoDuration(source);
        videoDurations.set(source, probe);
        probe.then(seconds => {
          if (videoDurations.get(source) !== probe) return;
          videoDurations.set(source, seconds);
          updateVideoCost();
        });
      }
    }, 400);
  }
  const durations = sources.map(source => videoDurations.get(source));
  const reading = sources.length <= maxVideos && durations.some(value => value === undefined || value instanceof Promise);
  const manualSeconds = Number(secondsField.value);
  const referenceVideoSeconds = manualSeconds > 0 && Number.isFinite(manualSeconds) ? manualSeconds
    : durations.every(Number.isFinite) ? durations.reduce((total, seconds) => total + seconds, 0) : undefined;
  const imageCount = ['first_frame', 'last_frame', 'reference_image'].reduce((count, role) => count + (assetFiles.get(role)?.length || 0), 0)
    + (happywan ? mediaUrls('imageSources').length : 0);
  const estimate = selection && estimateVideoCost({ ...settings, model: entry?.model.model || selection,
    providerId: provider?.id, protocol: provider?.protocol, hasReferenceVideo: sources.length > 0, referenceVideoSeconds, imageCount });
  const output = $('videoCost');
  const sourceLink = $('videoCostSource');
  $('referenceSecondsField').classList.toggle('hidden', !estimate || !(estimate.needsReferenceDuration || secondsField.value));
  $('videoCostLabel').textContent = estimate?.referenceOnly ? '生成成本 · 原厂参考价' : '预计生成成本';
  sourceLink.classList.toggle('hidden', !estimate);
  if (!estimate) {
    output.value = '—';
    $('videoCostDetail').textContent = selection ? '所选模型暂无公开计费规则' : '请选择视频模型';
    return;
  }
  sourceLink.href = estimate.source.url;
  sourceLink.textContent = `${estimate.source.name}定价 ↗`;
  if (estimate.reason) {
    output.value = '—';
    $('videoCostDetail').textContent = estimate.needsReferenceDuration && reading ? '正在读取参考视频时长，也可手动填写' : estimate.reason;
    return;
  }
  const min = currency.format(estimate.min);
  const max = currency.format(estimate.max);
  output.value = min === max ? min : `${min}–${max}`;
  const details = [estimate.resolution, settings.duration === -1 ? '智能时长 2–45 秒' : `输出 ${settings.duration} 秒`];
  if (estimate.inputSeconds) details.push(`参考视频 ${Number(estimate.inputSeconds.toFixed(2))} 秒`);
  if (estimate.billableImages) details.push(`${estimate.billableImages} 张图片计费`);
  details.push(estimate.referenceOnly ? '实际费用以所选服务商账单为准' : '公开按量价');
  $('videoCostDetail').textContent = details.join(' · ');
}

form.addEventListener('change', event => {
  if (['happywanRatio', 'happywanMode', 'smartDuration', 'resolution'].includes(event.target.id)
    || event.target.name === 'ratio') updateVideoCost();
});
form.addEventListener('input', event => {
  if (['videoSources', 'referenceSeconds'].includes(event.target.id)) updateVideoCost();
});

function selectedHappywanImages() {
  return happywanImageSelection($('happywanMode').value, assetFiles.get('reference_image')?.length || 0, mediaUrls('imageSources'));
}
function updateHappywanImages() {
  const sources = $('imageSources');
  if (!sources) return;
  const { count, max, error } = selectedHappywanImages();
  $('referenceImageCount').textContent = `${count} / ${max} 张`;
  const auto = $('happywanMode').value === 'auto';
  sources.closest('.asset-slot').classList.toggle('hidden', auto && hasFrameAssets());
  for (const frame of $('assetGrid').querySelectorAll('[data-role$="_frame"]')) {
    frame.classList.toggle('hidden', auto && count > 0);
  }
  $('assetError').textContent = error;
  sources.setAttribute('aria-invalid', String(!!error));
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
    if (item.previewUrl) {
      const img = document.createElement('img');
      img.loading = 'lazy';
      img.src = item.previewUrl;
      img.alt = item.name;
      chip.append(img);
    }
    chip.title = item.name;
    chip.append(Object.assign(document.createElement('i'), { textContent: slot.classList.contains('happywan-images') ? index + 1 : item.name }));
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '×';
    remove.title = '移除';
    remove.setAttribute('aria-label', `移除 ${item.name}`);
    remove.addEventListener('click', () => {
      if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
      (assetFiles.get(def.role) || []).splice(index, 1);
      $('assetError').textContent = '';
      renderAssetFiles(def, slot);
    });
    chip.append(remove);
    container.append(chip);
  });
  updateHappywanImages();
  updateRatioLock();
  updateVideoCost();
}
function createAssetSlot(def, limits) {
  const max = def.multiple ? limits[def.role] : 1;
  const slot = document.createElement('div');
  slot.className = 'asset-slot';
  slot.dataset.role = def.role;
  const happywanImages = isHappywan() && def.role === 'reference_image';
  const head = document.createElement('div');
  head.className = 'asset-slot-head';
  const unit = def.kind === 'image' ? '张' : '个';
  head.append(Object.assign(document.createElement('strong'), { textContent: def.multiple ? `${def.label}（最多 ${max} ${unit}）` : def.label }));
  if (happywanImages) {
    slot.classList.add('happywan-images');
    const count = document.createElement('span');
    count.id = 'referenceImageCount';
    count.setAttribute('aria-live', 'polite');
    head.append(count);
  }
  if (isHappywan() && def.kind === 'video') {
    const urls = document.createElement('textarea');
    urls.id = 'videoSources';
    urls.setAttribute('aria-label', '参考视频地址');
    urls.placeholder = `每行一个 MP4 或 MOV 公网链接或临时 OSS 地址，最多 ${max} 段，合计最多 45 秒`;
    urls.rows = 3;
    slot.append(head, urls);
    return slot;
  }
  const picker = document.createElement('label');
  picker.className = 'asset-pick';
  picker.textContent = happywanImages ? '＋ 选择参考图片（可多选）' : `＋ 选择${def.kind === 'image' ? '图片' : def.kind === 'video' ? '视频' : '音频'}`;
  const input = document.createElement('input');
  input.type = 'file';
  input.setAttribute('aria-label', def.label);
  input.accept = def.kind === 'image' ? '.jpg,.jpeg,.png,.webp,.heic,.heif,image/*' : `${def.kind}/*`;
  if (def.multiple) input.multiple = true;
  input.hidden = true;
  picker.append(input);
  const files = document.createElement('div');
  files.className = 'asset-files';
  input.addEventListener('change', () => {
    const picked = [...input.files];
    input.value = '';
    if (!picked.length) return;
    const list = assetFiles.get(def.role) || [];
    const count = happywanImages ? selectedHappywanImages().count : list.length;
    if (count + picked.length > max) {
      $('assetError').textContent = `${def.label}最多 ${max} ${unit}，已选 ${count} ${unit}。本次未添加，请重新选择。`;
      return;
    }
    for (const file of picked) {
      const error = validateAssetFile(def, file);
      if (error) {
        $('assetError').textContent = `${file.name}：${error}本次未添加。`;
        return;
      }
    }
    const added = picked.map(file => ({
      name: file.name, file, previewUrl: def.kind === 'image' ? URL.createObjectURL(file) : null,
    }));
    assetFiles.set(def.role, [...list, ...added]);
    $('assetError').textContent = '';
    renderAssetFiles(def, slot);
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
      assetFiles.set(def.role, [...list, { name: url, url }]);
      address.value = '';
      renderAssetFiles(def, slot);
    };
    slot.append(address, add);
  }
  slot.append(files);
  if (happywanImages) {
    const urls = document.createElement('textarea');
    urls.id = 'imageSources';
    urls.setAttribute('aria-label', '参考图片地址');
    urls.setAttribute('aria-describedby', 'assetError');
    urls.placeholder = '也可粘贴公网或临时 OSS 图片地址，每行一个，排在本地图片之后';
    urls.rows = 2;
    urls.addEventListener('input', updateHappywanImages);
    slot.append(urls);
  }
  return slot;
}
function selectedModel() {
  return modelSelect.value === 'custom' ? customModel.value.trim() : modelSelect.value;
}
function minimaxModel() {
  const entry = findModel(providerStates, selectedModel(), 'video');
  return entry?.provider.protocol === 'minimax-v2' ? entry.model.model : null;
}
function isHappywan() {
  return videoProfile(providerStates, selectedModel()) === 'happywan';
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
  const happywan = isHappywan();
  const mode = $('happywanMode').value;
  $('assetHint').textContent = happywan ? happywanAssetHints[mode] : defaultAssetHint;
  const key = minimaxModel() ? 'minimax-v2-' + model : happywan ? 'happywan-' + (mode === 'edit' ? 'reference' : mode) : model;
  if (key === assetCapabilityKey) return;
  assetCapabilityKey = key;
  const imageSlot = happywan && mode !== 'extend' ? $('imageSources')?.closest('.asset-slot') : null;
  for (const [role, files] of assetFiles) {
    if (imageSlot && role === 'reference_image') continue;
    for (const item of files) if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    assetFiles.delete(role);
  }
  updateRatioLock();
  const grid = $('assetGrid');
  grid.replaceChildren();
  $('assetError').textContent = '';
  if (!capability) {
    $('assetArea').classList.add('hidden');
    updateVideoCost();
    return;
  }
  $('assetArea').classList.remove('hidden');
  const limits = modelReferenceLimits(model, minimaxModel());
  assetSlotDefs
    .filter((def) => {
      if (!happywan) return def.role.startsWith('reference_') ? capability.references : capability.frames;
      if (mode === 'extend') return def.role === 'reference_video';
      return mode === 'auto' ? def.kind === 'image' : def.role.startsWith('reference_');
    })
    .forEach((def) => grid.append(imageSlot && def.role === 'reference_image' ? imageSlot : createAssetSlot(def, limits)));
  updateHappywanImages();
  updateVideoCost();
}
modelSelect.addEventListener('change', () => {
  customModel.classList.toggle('hidden', modelSelect.value !== 'custom');
  if (modelSelect.value === 'custom') customModel.focus();
  updateResolutionField(videoProfile(providerStates, selectedModel()));
  renderAssetArea(videoProfile(providerStates, selectedModel()));
  updateDurationLimit();
});
customModel.addEventListener('input', () => {
  updateResolutionField(videoProfile(providerStates, selectedModel()));
  renderAssetArea(videoProfile(providerStates, selectedModel()));
  updateDurationLimit();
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
  const model = selectedModel();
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
