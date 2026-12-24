// 各页面共用的部件

import { matchTrace, searchQuery, urlRuleValue, hostOf, ruleKey } from '../../lib/url.js';
import { isBigSite } from '../../lib/sites.js';
import { loadRules } from '../../lib/rules.js';
import { dialog, h, icon, send, toast } from '../../ui/dom.js';

export const pageHead = (title, lead, ...actions) => h('header', { class: 'page-head' },
  h('div', {}, h('h1', {}, title), lead && h('p', { class: 'lead' }, lead)),
  actions.length ? h('div', { class: 'head-actions' }, actions) : null);

export function searchBox(placeholder, onInput, value = '') {
  return h('label', { class: 'search' }, icon('search', 16),
    h('input', { type: 'search', placeholder, value, 'aria-label': placeholder, dataset: { search: '1' }, onInput: e => onInput(e.target.value.trim().toLowerCase()) }));
}

export const matches = (item, text) => !text || `${item.title} ${item.url}`.toLowerCase().includes(text);

// 在普通窗口打开；私密网址改走私密通道
export async function openUrl(url, { background = false } = {}) {
  if (/^(javascript|data):/i.test(url)) return toast('脚本类书签请从书签栏直接点击', 'error');
  return chrome.tabs.create({ url, active: !background });
}

// 没有设置过私密空间时，引导去设置。返回是否可以继续
export async function requireVault(ctx) {
  const status = await send('vault.status');
  if (status.exists) return true;
  const go = await dialog({
    title: '先设置私密空间', width: 400,
    body: h('div', { class: 'modal-msg' }, '隐藏的内容会加密保存，需要先设一个密码。'),
    actions: [{ label: '取消' }, { label: '去设置', kind: 'primary', value: true }]
  });
  if (go) ctx.go('private');
  return false;
}

/*
 * 选择要设为私密的范围。大型通用网站（YouTube、知乎……）默认只隐藏这几页，
 * 其他网站默认隐藏整个网站。
 */
export function scopePicker(items) {
  const hosts = new Map();
  for (const item of items) {
    const host = hostOf(item.url);
    if (!host || !/^https?:/.test(item.url)) continue;
    if (!hosts.has(host)) hosts.set(host, { host, whole: !isBigSite(item.url), urls: [] });
    hosts.get(host).urls.push(item.url);
  }
  const node = h('div', { class: 'pick-list' }, [...hosts.values()].map(entry => h('div', { class: 'row' },
    h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, entry.host), h('div', { class: 'row-sub' }, `${entry.urls.length} 个页面`)),
    h('select', { class: 'input', 'aria-label': `${entry.host} 的隐藏范围`, onChange: e => { entry.whole = e.target.value === 'host'; } },
      h('option', { value: 'host', selected: entry.whole }, '整个网站'),
      h('option', { value: 'url', selected: !entry.whole }, '只有这几页')))));
  return {
    node,
    rules: () => [...hosts.values()].flatMap(e => e.whole ? [{ type: 'host', value: e.host }] : e.urls.map(url => ({ type: 'url', value: urlRuleValue(url) })))
  };
}

export async function hideDialog(ctx, items, { title, run }) {
  if (!(await requireVault(ctx))) return undefined;
  const scope = scopePicker(items);
  return dialog({
    title, width: 480,
    body: h('div', { class: 'form' },
      h('div', { class: 'hint' }, '会移进加密的私密空间，并清除相关的历史记录。以后再访问也不会留下记录。请确认每个网站要隐藏多大范围：'), scope.node),
    actions: [{ label: '取消' }, { label: '隐藏', kind: 'primary', run: () => run(scope.rules()) }]
  });
}

// 藏好之后，告诉用户东西去了哪里
export const toastHidden = (ctx, text) => toast(text, 'success', { label: '去查看', run: () => ctx.go('private') });

export { matchTrace, searchQuery, ruleKey, loadRules };
