const $ = id => document.getElementById(id);
const form = $('personForm');
const fields = form.elements;
let selected;
function edit(person) {
  selected = person;
  form.reset();
  fields.username.readOnly = Boolean(person);
  fields.username.value = person?.username || '';
  fields.role.value = person?.role || 'user';
  fields.role.disabled = person?.username === 'admin';
  fields.password.required = !person;
  fields.password.placeholder = person ? '留空保留当前密码' : '至少 8 个字符';
  $('editorTitle').textContent = person ? '编辑账号' : '创建账号';
  $('formError').textContent = '';
  $('editor').showModal();
}
async function refresh() {
  const response = await fetch('/api/people');
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  $('rows').replaceChildren(...data.items.map(person => {
    const row = document.createElement('tr');
    row.insertCell().textContent = person.username;
    row.insertCell().textContent = person.role === 'admin' ? '管理员（admin）' : '普通用户（user）';
    const editButton = document.createElement('button');
    editButton.className = 'person-edit';
    editButton.textContent = '编辑';
    editButton.onclick = () => edit(person);
    row.insertCell().append(editButton);
    return row;
  }));
}
$('addPerson').onclick = () => edit(null);
$('cancel').onclick = () => $('editor').close();
form.onsubmit = async event => {
  event.preventDefault();
  $('savePerson').disabled = true;
  try {
    const body = { username: fields.username.value, password: fields.password.value, role: fields.role.value };
    const url = selected ? '/api/people/' + encodeURIComponent(selected.username) : '/api/people';
    const response = await fetch(url, { method: selected ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!response.ok) throw new Error((await response.json()).error || '保存失败');
    $('editor').close();
    if (body.username === document.documentElement.dataset.account && (body.password || body.role !== 'admin')) return location.replace('/');
    await refresh();
    $('notice').textContent = '账号已保存';
  } catch (error) { ($('editor').open ? $('formError') : $('notice')).textContent = error.message; }
  finally { $('savePerson').disabled = false; }
};
refresh().catch(error => { $('notice').textContent = error.message; });
