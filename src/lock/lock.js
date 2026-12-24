// 上锁时访问私密网站看到的页面。不显示原网址，避免暴露

import { applyTheme, busy, button, h, icon, send } from '../ui/dom.js';

await applyTheme();
const secret = h('input', { class: 'input wide', type: 'password', placeholder: '密码', 'aria-label': '密码', autocomplete: 'current-password' });
const error = h('div', { class: 'err', role: 'alert' });
const submit = button('继续', null, { kind: 'primary', type: 'submit' });

let passed = false;
async function pass() {
  if (passed) return;
  passed = true;
  // 浏览器重启过的话，已经不知道原来要去哪里了
  if (!(await send('guard.continue'))) document.querySelector('.card-sub').textContent = '已解锁，请重新打开刚才的网页';
}

document.getElementById('app').append(h('section', { class: 'card gate' },
  h('div', { class: 'gate-ico' }, icon('shield', 26)), h('h2', {}, '需要验证'), h('p', { class: 'card-sub' }, '输入密码后继续访问'),
  h('form', { onSubmit: e => {
    e.preventDefault();
    error.textContent = '';
    busy(submit, async () => {
      try { await send('vault.unlock', { secret: secret.value }); await pass(); } catch (problem) { error.textContent = problem.message; secret.select(); }
    });
  } }, secret, error, submit)));
secret.focus();

// 在别处解锁后，这里自动放行
// 注意：监听函数不能是 async，否则 Chrome 会把它返回的 Promise 当成对消息的应答，抢在后台前面
chrome.runtime.onMessage.addListener(message => {
  if (message?.type === 'event.vault') send('vault.status').then(status => { if (status.unlocked) pass(); }, () => {});
});
