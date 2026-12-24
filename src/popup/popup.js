// 弹窗：当前页面、常用操作、隐私开关

import { readBookmarks } from '../lib/bookmarks.js';
import { withoutPrivate } from '../lib/rules.js';
import { isBigSite } from '../lib/sites.js';
import { getSettings, getTags } from '../lib/store.js';
import { findDuplicateTabs, focusTab, readTabs } from '../lib/tabs.js';
import { hostOf, isRestrictedUrl, urlRuleValue } from '../lib/url.js';
import { applyTheme, busy, button, debounce, empty, favicon, h, icon, iconButton, menu, send, toast, toastUndo, toggle, unlockedItems } from '../ui/dom.js';

const app = document.getElementById('app');
const openManager = async hash => { await send('manager.open', { hash }); close(); };

await applyTheme();
const [[tab], tabs, tags, settings, ghost, vault] = await Promise.all([
  chrome.tabs.query({ active: true, currentWindow: true }), readTabs(), getTags(), getSettings(), send('ghost.get'), send('vault.status')
]);
const usable = !!tab && !isRestrictedUrl(tab.url);
const dupes = findDuplicateTabs(tabs).reduce((n, list) => n + list.length - 1, 0);

// ---------- 当前页面 ----------

const result = h('div', {});
function showResult({ category, reason }) {
  result.replaceChildren(h('div', { class: 'result' }, h('span', { class: 'status' }, h('span', { class: 'dot ok' }), '已归入'),
    h('select', { class: 'input', 'aria-label': '修改分类', onChange: async e => { await send('tab.setCategory', { tabId: tab.id, category: e.target.value }); toast(`已改为「${e.target.value}」`); } },
      [...new Set([category, ...tags])].map(t => h('option', { value: t, selected: t === category }, t))),
    iconButton('sparkles', '重新识别', e => busy(e.currentTarget, async () => showResult(await send('tab.classify', { tabId: tab.id, force: true }))))),
  reason ? h('p', { class: 'reason' }, reason) : '');
}

async function makePrivate(rules) {
  const { closed, wiped } = await send('vault.makePrivate', { rules });
  toast(closed ? `已隐藏，清除 ${wiped} 条历史` : '已设为私密');
  setTimeout(() => close(), 900);
}
function privateMenu(event) {
  if (!vault.exists) return openManager('#/private');
  const host = { label: `隐藏整个 ${hostOf(tab.url)}`, icon: 'globe', run: () => busy(null, () => makePrivate([{ type: 'host', value: hostOf(tab.url) }])) };
  const one = { label: '只隐藏这个页面', icon: 'eyeOff', run: () => busy(null, () => makePrivate([{ type: 'url', value: urlRuleValue(tab.url) }])) };
  return menu(event.currentTarget, isBigSite(tab.url) ? [one, host] : [host, one]);
}

const pageCard = h('section', { class: 'card box' },
  h('div', { class: 'now' }, favicon(tab?.url || ''), h('div', { class: 'row-main' },
    h('div', { class: 'row-title', title: tab?.title }, tab?.title || '当前页面'), h('div', { class: 'row-sub' }, usable ? hostOf(tab.url) : '浏览器内置页面，不能归类')),
  usable && !tab.incognito ? iconButton('eyeOff', '设为私密', privateMenu) : null),
  usable ? h('div', { class: 'duo' },
    button('归类', e => busy(e.currentTarget, async () => showResult(await send('tab.classify', { tabId: tab.id }))), { kind: 'primary', iconName: 'sparkles' }),
    button('智能收藏', e => busy(e.currentTarget, async () => {
      const done = await send('tab.bookmark', { tabId: tab.id });
      if (done.existed) toast(`早就收藏过了，在「${done.folder}」`);
      else toastUndo(`已收藏到「${done.folder}」`);
    }), { iconName: 'bookmark' })) : null, result);

// ---------- 常用操作 ----------

const tile = (glyph, label, run) => h('button', { type: 'button', class: 'card tile', onClick: e => busy(e.currentTarget, run) }, icon(glyph, 21), label);
const tiles = h('div', { class: 'tiles' },
  tile('layers', '整理标签页', async () => {
    const { count, groups } = await send('tabs.organize', { windowId: tab?.windowId, mode: 'category' });
    count ? toastUndo(`${count} 个标签页归入 ${groups} 组`) : toast('没有需要归组的标签页');
  }),
  tile('copy', dupes ? `合并 ${dupes} 个重复` : '没有重复', async () => {
    const closed = await send('tabs.dedupe');
    closed ? toastUndo(`已关闭 ${closed} 个重复标签页`) : toast('没有重复的标签页');
  }),
  tile('home', '管理中心', () => openManager('#/home')));

const lockLine = h('div', { class: 'line' });
function drawLock(status) {
  lockLine.replaceChildren(icon(status.unlocked ? 'unlock' : 'lock', 18),
    h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, '私密空间'), h('div', { class: 'row-sub' }, !status.exists ? '还没有设置' : status.unlocked ? '已解锁' : '已上锁')),
    ...(!status.exists ? [button('设置', () => openManager('#/private'), { small: true })]
      : status.unlocked ? [button('打开', () => openManager('#/private'), { small: true }), button('隐藏并上锁', e => busy(e.currentTarget, async () => { const { closed } = await send('boss'); toast(closed ? `已收起 ${closed} 个标签页` : '已上锁'); drawLock(await send('vault.status')); }), { small: true, kind: 'primary' })]
        : [button('解锁', () => openManager('#/private'), { small: true })]));
}
drawLock(vault);

const privacyCard = h('section', { class: 'card' },
  h('div', { class: 'line' }, icon('ghost', 18), h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, '不留痕迹'), h('div', { class: 'row-sub' }, '开启后浏览不写入历史')),
    toggle(ghost, async on => { await send('ghost.set', { on }); toast(on ? '已开启' : '已关闭'); }, '不留痕迹')),
  settings.stealth ? null : lockLine);

// ---------- 搜索 ----------

const home = h('div', { style: { display: 'contents' } }, pageCard, tiles, privacyCard);
const found = h('section', { class: 'card found', hidden: true });
let hits = [];
let at = 0;
let bookmarks = null;
const go = async item => {
  if (!item) return;
  if (item.kind === '标签页') await focusTab(item);
  else if (item.kind === '私密') await send('vault.open', { urls: [item.url] });
  else await chrome.tabs.create({ url: item.url });
  close();
};
const paint = () => {
  found.replaceChildren(...(hits.length ? hits.map((item, i) => h('div', { class: `row link ${i === at ? 'on' : ''}`, onClick: () => busy(null, () => go(item)) }, favicon(item.url, item.icon),
    h('div', { class: 'row-main' }, h('div', { class: 'row-title' }, item.title || item.url), h('div', { class: 'row-sub' }, hostOf(item.url))), h('span', { class: 'row-meta' }, item.kind))) : [empty('search', '没有找到')]));
  found.children[at]?.scrollIntoView({ block: 'nearest' });
};
const search = debounce(async text => {
  found.hidden = !text;
  home.style.display = text ? 'none' : 'contents';
  if (!text) return;
  bookmarks ||= (await readBookmarks()).items;
  const has = item => `${item.title} ${item.url}`.toLowerCase().includes(text.toLowerCase());
  const past = await withoutPrivate(await chrome.history.search({ text, startTime: 0, maxResults: 15 }));
  const seen = new Set();
  hits = [...(await unlockedItems()).filter(has), ...tabs.filter(has).map(t => ({ ...t, kind: '标签页' })), ...bookmarks.filter(has).map(b => ({ ...b, kind: '书签' })), ...past.map(p => ({ title: p.title, url: p.url, kind: '历史' }))]
    .filter(i => !seen.has(i.url) && seen.add(i.url)).slice(0, 20);
  at = 0;
  paint();
}, 100);
const input = h('input', { type: 'text', placeholder: '搜索标签页、书签和历史', 'aria-label': '搜索', autocomplete: 'off', spellcheck: false, onInput: e => search(e.target.value.trim()), onKeydown: e => {
  if (e.isComposing || found.hidden) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); at = (at + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % (hits.length || 1); paint(); }
  if (e.key === 'Enter') go(hits[at]);
} });

app.append(h('header', { class: 'top' }, h('img', { src: '../../icons/icon48.png', width: 26, height: 26, alt: '' }), h('b', {}, '归页'), iconButton('settings', '设置', () => openManager('#/settings'))),
  h('label', { class: 'find' }, icon('search', 16), input), home, found);
input.focus();
