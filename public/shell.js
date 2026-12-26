// Shared controls on the access gate and in the signed-in workspace.
(() => {
  const $ = (id) => document.getElementById(id);
  const scheme = matchMedia('(prefers-color-scheme: dark)');
  let choice;
  try { choice = localStorage.getItem('magpie-theme'); } catch {}
  const apply = () => { document.documentElement.dataset.theme = choice || (scheme.matches ? 'dark' : 'light'); };
  apply();
  scheme.addEventListener('change', apply);
  $('theme').onclick = () => {
    choice = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    apply();
    try { localStorage.setItem('magpie-theme', choice); } catch {}
  };
  for (const button of document.querySelectorAll('[data-reveal]')) {
    const input = $(button.dataset.reveal);
    button.disabled = input.disabled;
    button.onclick = () => {
      const reveal = input.type === 'password';
      input.type = reveal ? 'text' : 'password';
      button.setAttribute('aria-label', reveal ? '隐藏密钥' : '显示密钥');
      button.querySelector('use').setAttribute('href', '/icons.svg#' + (reveal ? 'hide' : 'eye'));
      input.focus();
    };
  }
  const form = $('loginForm') || $('setupForm');
  if (!form) return;
  form.onsubmit = async (event) => {
    event.preventDefault();
    const key = $('key').value;
    const msg = $('msg');
    const button = form.querySelector('[type=submit]');
    if (button.disabled) return;
    if ($('key2') && key !== $('key2').value) {
      msg.textContent = '两次输入的密钥不一致';
      $('key2').select();
      return;
    }
    button.disabled = true;
    msg.textContent = '';
    form.setAttribute('aria-busy', 'true');
    try {
      const response = await fetch(form.action, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.message || '暂时无法登录，请重试');
      location.replace('/');
    } catch (error) {
      msg.textContent = error.message;
      $('key').select();
      button.disabled = false;
      form.removeAttribute('aria-busy');
    }
  };
})();
