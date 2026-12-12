const $ = id => document.getElementById(id);
const form = $('editForm');
const fields = form.elements;
let target;

function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function action(label, listener) {
  const button = element('button', label);
  button.type = 'button';
  button.addEventListener('click', listener);
  return button;
}

function renderProvider(provider) {
  const card = element('article', '', 'task-card provider');
  const head = element('div', '', 'card-head');
  const actions = element('div', '', 'provider-actions');
  const remove = action('删除', async () => {
    if (!window.confirm(`删除「${provider.name}」及其模型配置？历史任务记录会保留，依赖此服务商的查询和下载将无法继续。`)) return;
    remove.disabled = true;
    try {
      const response = await fetch('/api/providers/' + encodeURIComponent(provider.id), { method: 'DELETE' });
      if (!response.ok) throw new Error((await response.json()).error || '删除失败');
      await refresh(`已删除「${provider.name}」。`);
    } catch (error) { $('notice').textContent = error.message; }
    finally { remove.disabled = false; }
  });
  remove.className = 'remove-provider';
  actions.append(action('编辑服务商', () => edit('provider', provider)), remove);
  head.append(element('h2', provider.name), actions);
  const body = element('div', '', 'provider-body');
  body.append(element('span', provider.configured ? '已配置' : '待配置', 'provider-state'),
    element('p', provider.baseUrl || '尚未填写服务地址', 'endpoint'));
  const listHead = element('div', '', 'model-heading');
  listHead.append(element('h3', '模型（' + provider.models.length + '）'), action('＋ 新增模型', () => edit('model', provider)));
  body.append(listHead);
  for (const model of provider.models) {
    const row = element('div', '', 'model-row');
    const description = element('div', '');
    description.append(element('strong', model.name), element('small', (model.type === 'script' ? '脚本' : '视频') + ' · ' + model.model));
    row.append(description, action('编辑', () => edit('model', provider, model)));
    body.append(row);
  }
  if (!provider.models.length) body.append(element('p', '添加模型后即可在生成页选择。', 'field-hint'));
  card.append(head, body);
  return card;
}

async function refresh(message = '') {
  const response = await fetch('/api/catalog');
  if (!response.ok) throw new Error('服务商列表读取失败，请刷新重试。');
  const { items } = await response.json();
  $('providers').replaceChildren(...items.map(renderProvider));
  $('addProvider').disabled = false;
  $('notice').textContent = message;
}

function addressHint() {
  if (fields.protocol.value === 'minimax-v2') {
    $('addressHint').textContent = 'MiniMax 国内服务地址为 https://api.minimax.cn。';
    return;
  }
  if (fields.protocol.value === 'openai-chat') {
    $('addressHint').textContent = '填写聊天 API 的基础地址，系统会追加 /chat/completions。';
    return;
  }
  $('addressHint').textContent = fields.protocol.value === 'dashscope'
    ? '千问平台填写 https://maas.qianwenaiapi.com。'
    : '填写 API 根地址，系统会追加 /v1/videos 或 /v1/chat/completions。';
}

function edit(kind, provider, model) {
  target = { kind, provider, model };
  form.reset();
  const service = kind === 'provider';
  $('providerFields').hidden = !service;
  $('modelFields').hidden = service;
  fields.providerName.required = service;
  fields.baseUrl.required = service;
  fields.model.required = !service;
  $('editorTitle').textContent = service ? (provider ? '编辑服务商' : '新增服务商') : ((model ? '编辑模型' : '新增模型') + ' · ' + provider.name);
  fields.providerName.value = provider?.name || '';
  fields.baseUrl.value = provider?.baseUrl || '';
  fields.protocol.value = provider?.protocol || 'ait';
  fields.apiKey.placeholder = provider?.configured ? '留空保留现有密钥' : '输入服务商 API Key';
  fields.model.value = model?.model || '';
  fields.modelName.value = model?.name || '';
  fields.type.value = model?.type || (provider?.protocol === 'openai-chat' ? 'script' : 'video');
  fields.type.disabled = Boolean(model) || ['dashscope', 'minimax-v2', 'openai-chat'].includes(provider?.protocol);
  $('formError').textContent = '';
  addressHint();
  $('editor').showModal();
  (service ? fields.providerName : fields.model).focus();
}

$('addProvider').onclick = () => edit('provider');
fields.protocol.onchange = addressHint;
$('closeEditor').onclick = $('cancelEdit').onclick = () => $('editor').close();
form.onsubmit = async event => {
  event.preventDefault();
  const { kind, provider, model } = target;
  const service = kind === 'provider';
  const editing = service ? provider : model;
  let path = '/api/providers' + (provider ? '/' + provider.id : '');
  if (!service) path += '/models' + (model ? '/' + encodeURIComponent(model.id) : '');
  const body = service
    ? { name: fields.providerName.value, baseUrl: fields.baseUrl.value.trim(), protocol: fields.protocol.value, apiKey: fields.apiKey.value.trim() }
    : { model: fields.model.value, name: fields.modelName.value, type: fields.type.value };
  $('saveEdit').disabled = true;
  try {
    const response = await fetch(path, { method: editing ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || '保存失败');
    fields.apiKey.value = '';
    $('editor').close();
    await refresh('已保存' + (service ? '服务商配置。' : '模型。'));
  } catch (error) {
    ($('editor').open ? $('formError') : $('notice')).textContent = error.message;
  } finally { $('saveEdit').disabled = false; }
};
refresh().catch(error => { $('notice').textContent = error.message; });
