// 界面基础：创建元素、提示、对话框、菜单、与后台通信

import { listJournal } from '../lib/journal.js';
import { get, getSettings } from '../lib/store.js';
import { hostOf } from '../lib/url.js';
import { icon } from './icons.js';

export { icon };

// 文字一律作为文本节点插入，不会被当成 HTML 执行
export function h(tag, props, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'style') Object.assign(node.style, value);
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key.startsWith('on')) node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key in node && key !== 'list' && key !== 'form') node[key] = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false));
  return node;
}

export async function send(type, payload = {}) {
  const reply = await chrome.runtime.sendMessage({ type, ...payload });
  if (!reply) throw new Error('后台没有响应，请重新加载扩展');
  if (!reply.ok) throw new Error(reply.error);
  return reply.result;
}

export async function applyTheme() {
  const { theme } = await getSettings();
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const apply = mode => { document.documentElement.dataset.theme = mode === 'auto' ? (dark.matches ? 'dark' : 'light') : mode; };
  apply(theme);
  dark.addEventListener('change', async () => apply((await getSettings()).theme));
  chrome.storage.local.onChanged.addListener(changes => { if (changes.settings) apply(changes.settings.newValue?.theme || 'auto'); });
}

// ---------- 小部件 ----------

export const button = (label, onClick, { kind = '', iconName, small, title, type = 'button' } = {}) =>
  h('button', { class: `btn ${kind && `btn-${kind}`} ${small ? 'btn-sm' : ''}`, type, title, onClick }, iconName && icon(iconName, small ? 14 : 16), label);

export const iconButton = (name, label, onClick, extra = '') =>
  h('button', { class: `icon-btn ${extra}`, type: 'button', title: label, 'aria-label': label, onClick: e => { e.stopPropagation(); onClick(e); } }, icon(name, 16));

export function segmented(options, value, onChange, label) {
  const seg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': label });
  const draw = current => seg.replaceChildren(...options.map(([key, text]) => h('button', {
    type: 'button', class: key === current ? 'active' : '', role: 'radio', 'aria-checked': String(key === current),
    onClick: () => { draw(key); onChange(key); }
  }, text)));
  draw(value);
  return seg;
}

export function toggle(checked, onChange, label) {
  const input = h('input', { type: 'checkbox', checked, 'aria-label': label });
  input.addEventListener('change', async () => {
    const want = input.checked;
    input.disabled = true;
    try {
      if ((await onChange(want)) === false) input.checked = !want;
    } catch (error) {
      input.checked = !want;
      toast(error.message, 'error');
    }
    input.disabled = false;
  });
  return h('label', { class: 'switch' }, input, h('span', { class: 'switch-track' }));
}

export function favicon(url, stored) {
  const letter = () => h('span', { class: 'fav fav-letter' }, (hostOf(url)[0] || '·').toUpperCase());
  const src = stored !== undefined ? stored : /^https?:/.test(url) ? chrome.runtime.getURL(`_favicon/?pageUrl=${encodeURIComponent(url)}&size=32`) : '';
  if (!src) return letter();
  const img = h('img', { class: 'fav', src, alt: '', loading: 'lazy' });
  img.addEventListener('error', () => img.replaceWith(letter()));
  return img;
}

export const empty = (name, text, action) => h('div', { class: 'empty' }, icon(name, 34), h('div', {}, text), action);

export const checkbox = (checked, onChange, label) => h('input', { type: 'checkbox', class: 'check', checked, 'aria-label': label, onClick: e => e.stopPropagation(), onChange: e => onChange(e.target.checked, e) });

export const spinner = text => h('div', { class: 'loading' }, h('div', { class: 'spinner' }), text && h('div', {}, text));

export function timeAgo(time) {
  if (!time) return '';
  const minutes = Math.floor((Date.now() - time) / 60000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} 小时前`;
  if (minutes < 43200) return `${Math.floor(minutes / 1440)} 天前`;
  return new Date(time).toLocaleDateString('zh-CN');
}

export function debounce(task, ms) {
  let timer;
  return (...args) => { clearTimeout(timer); timer = setTimeout(() => task(...args), ms); };
}

export function download(name, text, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// 按钮执行期间显示忙碌，出错时统一提示
export async function busy(node, task) {
  if (node?.disabled) return undefined;
  if (node) { node.disabled = true; node.classList.add('is-busy'); }
  try {
    return await task();
  } catch (error) {
    if (error?.name !== 'AbortError') toast(error?.message || String(error), 'error');
    return undefined;
  } finally {
    if (node) { node.disabled = false; node.classList.remove('is-busy'); }
  }
}

// ---------- 浮层 ----------

let toastHost;
export function toast(text, kind = 'success', action) {
  if (!toastHost?.isConnected) {
    toastHost = h('div', { class: 'toast-host', 'aria-live': 'polite' });
    document.body.append(toastHost);
  }
  while (toastHost.children.length > 2) toastHost.firstChild.remove();
  const node = h('div', { class: `toast toast-${kind}`, role: 'status' }, h('span', {}, text),
    action && h('button', { type: 'button', onClick: () => { close(); action.run(); } }, action.label));
  toastHost.append(node);
  requestAnimationFrame(() => node.classList.add('show'));
  const close = () => { node.classList.remove('show'); setTimeout(() => node.remove(), 260); };
  setTimeout(close, action || kind === 'error' ? 7000 : 2600);
}

// 完成后给一个「撤销」，只撤销刚做完的这一步，哪怕之后又做了别的
export async function toastUndo(text, after) {
  const id = (await listJournal())[0]?.id;
  toast(text, 'success', id && {
  label: '撤销',
  run: async () => {
    try {
      const { failed } = await send('undo', { id });
      toast(failed ? `已撤销，有 ${failed} 步没能还原` : '已撤销');
      after?.();
    } catch (error) { toast(error.message, 'error'); }
  }
  });
}

/*
 * 对话框。body 可以是节点；actions: [{ label, kind, value, run }]
 * run 返回 false 表示不关闭。返回 Promise，值为所点按钮的 value 或 run 的结果。
 */
export function dialog({ title, body, actions = [], width = 440, onClose }) {
  return new Promise(resolve => {
    const before = document.activeElement;
    const errorLine = h('div', { class: 'dialog-error', role: 'alert' });
    const overlay = h('div', { class: 'modal-overlay' });
    const close = value => {
      overlay.remove();
      document.removeEventListener('keydown', onKey, true);
      onClose?.();
      before?.focus?.();
      resolve(value);
    };
    const buttons = actions.map(action => {
      const node = button(action.label, () => trigger(action, node), { kind: action.kind });
      return node;
    });
    async function trigger(action, node) {
      errorLine.textContent = '';
      if (!action.run) return close(action.value);
      node.disabled = true;
      node.classList.add('is-busy');
      try {
        const result = await action.run();
        if (result !== false) return close(result ?? action.value);
      } catch (error) {
        errorLine.textContent = error.message;
      }
      node.disabled = false;
      node.classList.remove('is-busy');
      return undefined;
    }
    const onKey = event => {
      if (overlay !== [...document.querySelectorAll('.modal-overlay')].pop()) return;
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(undefined); }
      if (event.key === 'Enter' && !event.isComposing && event.target.tagName !== 'TEXTAREA' && event.target.tagName !== 'BUTTON') {
        const main = actions.findIndex(a => a.kind === 'primary' || a.kind === 'danger-solid');
        if (main >= 0 && !buttons[main].disabled) { event.preventDefault(); trigger(actions[main], buttons[main]); }
      }
      if (event.key === 'Tab') {
        const stops = [...modal.querySelectorAll('button:not(:disabled), input:not(:disabled), select, textarea, a[href]')];
        const at = stops.indexOf(document.activeElement);
        if (event.shiftKey ? at <= 0 : at === stops.length - 1) { event.preventDefault(); stops[event.shiftKey ? stops.length - 1 : 0]?.focus(); }
      }
    };
    const modal = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, style: { width: `${width}px` } },
      h('div', { class: 'modal-header' }, title, h('button', { class: 'modal-x', type: 'button', 'aria-label': '关闭', onClick: () => close(undefined) }, icon('x', 14))),
      h('div', { class: 'modal-body' }, body, errorLine),
      buttons.length ? h('div', { class: 'modal-footer' }, buttons) : null);
    let downOnMask = false;
    overlay.addEventListener('mousedown', e => { downOnMask = e.target === overlay; });
    overlay.addEventListener('click', e => { if (e.target === overlay && downOnMask) close(undefined); });
    overlay.append(modal);
    document.body.append(overlay);
    document.addEventListener('keydown', onKey, true);
    (modal.querySelector('[autofocus], .modal-body input:not([type=checkbox]), .modal-body textarea') || buttons[buttons.length - 1])?.focus();
  });
}

export const confirmDialog = (title, message, { ok = '确定', danger = false } = {}) => dialog({
  title, width: 400, body: h('div', { class: 'modal-msg' }, message),
  actions: [{ label: '取消', value: false }, { label: ok, kind: danger ? 'danger-solid' : 'primary', value: true }]
}).then(Boolean);

export function promptDialog(title, { value = '', label = '', placeholder = '', ok = '确定' } = {}) {
  const input = h('input', { class: 'input wide', value, placeholder, 'aria-label': label || title });
  setTimeout(() => input.select());
  return dialog({
    title, width: 400, body: h('div', { class: 'form' }, label && h('div', { class: 'form-label' }, label), input),
    actions: [{ label: '取消' }, { label: ok, kind: 'primary', run: () => {
      if (!input.value.trim()) throw new Error('不能为空');
      return input.value.trim();
    } }]
  });
}

export function menu(anchor, items) {
  document.querySelector('.menu')?.remove();
  const node = h('div', { class: 'popover menu', role: 'menu' }, items.filter(Boolean).map(item => item === '-'
    ? h('div', { class: 'menu-sep' })
    : h('button', { type: 'button', role: 'menuitem', class: `menu-item ${item.danger ? 'danger' : ''}`, onClick: () => { close(); item.run(); } },
      h('span', { class: 'menu-icon' }, item.icon && icon(item.icon, 15)), h('span', { class: 'menu-label' }, item.label))));
  document.body.append(node);
  const box = anchor.getBoundingClientRect();
  node.style.left = `${Math.max(8, Math.min(box.right - node.offsetWidth, innerWidth - node.offsetWidth - 8))}px`;
  node.style.top = `${box.bottom + 6 + node.offsetHeight > innerHeight ? Math.max(8, box.top - node.offsetHeight - 6) : box.bottom + 6}px`;
  const close = () => { node.remove(); removeEventListener('mousedown', outside, true); removeEventListener('keydown', onKey, true); };
  const outside = e => { if (!node.contains(e.target)) close(); };
  const onKey = e => {
    const list = [...node.querySelectorAll('button')];
    if (e.key === 'Escape') { e.stopPropagation(); close(); anchor.focus?.(); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      list[(list.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length]?.focus();
    }
  };
  addEventListener('mousedown', outside, true);
  addEventListener('keydown', onKey, true);
  node.querySelector('button')?.focus();
}

// 解锁后，自己的搜索里也能找到私密内容；上锁时返回空
export async function unlockedItems() {
  if (!(await send('vault.status')).unlocked) return [];
  const { items, visits } = await send('vault.data');
  const seen = new Set();
  return [...items, ...visits].filter(i => !seen.has(i.url) && seen.add(i.url)).map(i => ({ title: i.title || i.url, url: i.url, icon: i.icon || '', kind: '私密' }));
}

export const hasAI = async () => {
  const { PROVIDERS, DEFAULT_PROVIDER } = await import('../lib/config.js');
  const provider = PROVIDERS[await get('ai_provider', DEFAULT_PROVIDER)] || PROVIDERS[DEFAULT_PROVIDER];
  return !!(await get(provider.keyField, ''));
};
