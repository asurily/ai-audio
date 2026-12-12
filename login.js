const form = document.getElementById('loginForm');
form.onsubmit = async event => {
  event.preventDefault();
  const message = document.getElementById('loginError');
  message.textContent = '';
  const button = form.querySelector('button');
  button.disabled = true;
  try {
    const response = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(new FormData(form))) });
    if (!response.ok) throw new Error((await response.json()).error || '登录失败');
    location.replace('/');
  } catch (error) { message.textContent = error.message; }
  finally { button.disabled = false; }
};
